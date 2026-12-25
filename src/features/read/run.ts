// 阅读卷子的生命周期：开卷 → 各任务并行出题（优先用语料库里的真实文章）→ 审题 + 盲做 → 作答 → 交卷。
// 卷子存在 IndexedDB（和听力共用 xiyu-listen 的 runs 表，键 read-current），刷新后能继续。
import { useSyncExternalStore } from 'react';
import { explainAiError, isFinalError, streamChat } from '../../lib/ai/client';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { newId } from '../../app/session';
import { PAPERS, type ReadContent, type ReadMode, type ReadPaper, type ReadTaskSpec, type TextSource } from '../../lib/read/model';
import { READ_REJECT_LABEL, ReadInvalid, normalizeRead, readObject, type ReadReject } from '../../lib/read/parse';
import { READ_BLIND_SYSTEM, READ_SYSTEM, READ_VERIFY_SYSTEM, blindThreshold, buildReadBlindPrompt, buildReadPrompt, buildReadVerifyPrompt, parseReadBlind, parseReadVerify } from '../../lib/read/prompt';
import { loadCorpus, markUsed, pickArticle, type Article } from '../../lib/read/corpus';
import { gradeRead, rKey, type ReadAnswers } from '../../lib/read/grade';
import { idbGet, runSaver } from '../../lib/listen/storage';
import { saveReadWrong } from '../mistakes/saved';
import { GEN_TEMPERATURE, VERIFY_TEMPERATURE, limiter, verifySettingsOf } from '../grammar/engine';
import { bank } from '../../lib/bank/store';
import { DEFAULT_SOURCE, ranked, reviewOfQs, type ReadEntry, type SourcePref } from '../../lib/bank/model';

export type RStatus = 'queued' | 'writing' | 'checking' | 'ready' | 'error';
export interface RTask {
  id: string;
  status: RStatus;
  content: ReadContent | null;
  progress: number;
  rejected: Partial<Record<ReadReject, number>>;
  note: string;
  unverified?: boolean;
  /** 用到的真实文章（出处） */
  article?: TextSource & { id: string };
  /** 题库里的条目 */
  bankId?: string;
}
export interface ReadRun {
  id: string;
  paper: ReadPaper;
  mode: ReadMode;
  tasks: RTask[];
  answers: ReadAnswers;
  startedAt: number;
  current: number;
}

const KEY = 'read-current';
export const rSpec = (r: Pick<ReadRun, 'paper'>, id: string): ReadTaskSpec => PAPERS[r.paper].tasks.find((t) => t.id === id)!;

let run: ReadRun | null = null;
/** 只读一次；同时来问的等同一次读完 */
let loading: Promise<void> | null = null;
let controller: AbortController | null = null;
let version = 0;
const listeners = new Set<() => void>();
const saver = runSaver(KEY, () => run);
const emit = () => {
  version++;
  listeners.forEach((l) => l());
  saver.touch();
};
export const getRead = () => run;
export const useRead = () => {
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
  );
  return run;
};
const patch = (p: Partial<ReadRun>) => {
  if (!run) return;
  run = { ...run, ...p };
  emit();
};
const patchTask = (runId: string, i: number, p: Partial<RTask> | ((t: RTask) => Partial<RTask>)) => {
  if (!run || run.id !== runId) return;
  run = { ...run, tasks: run.tasks.map((t, k) => (k === i ? { ...t, ...(typeof p === 'function' ? p(t) : p) } : t)) };
  emit();
};

export const readConfigError = () => {
  const ai = store.settings.ai;
  return !ai.baseUrl.trim() || !ai.model.trim() || !ai.apiKey.trim() ? '未配置 AI 接口' : '';
};

const gate = limiter(3);
const ROUNDS = 3;

const ask = (system: string, content: string, signal: AbortSignal, temperature: number, verify = false, onProgress?: (chars: number) => void) => {
  const g = store.settings.grammar as { verifyModel?: string };
  return gate(() =>
    streamChat({
      settings: verify ? verifySettingsOf(store.settings.ai, g.verifyModel) : store.settings.ai,
      system,
      messages: [{ role: 'user', content }],
      signal,
      temperature,
      maxTokens: 12000,
      onProgress,
    }),
  );
};

const srcOf = (a: Article): TextSource & { id: string } => {
  const s: TextSource & { id: string } = { id: a.id };
  for (const k of ['title', 'author', 'source', 'url', 'date', 'license'] as const) if (a[k]) s[k] = a[k];
  if (a.rewritten) s.rewritten = true;
  return s;
};

const writeTask = async (runId: string, i: number, signal: AbortSignal) => {
  const r = run!;
  const spec = rSpec(r, r.tasks[i].id);
  // 真实文章：本卷别的任务用过的不再用
  let picked: { article: Article; text: string } | null = null;
  if (spec.source === 'corpus') {
    await loadCorpus();
    const taken = new Set(r.tasks.map((t) => t.article?.id).filter((x): x is string => !!x));
    picked = pickArticle(spec.band, spec.words, taken);
    if (picked) patchTask(runId, i, { article: srcOf(picked.article) });
  }
  const given = picked ? { text: picked.text, title: picked.article.rewritten ? '' : picked.article.title, src: srcOf(picked.article) } : null;
  const verifyOn = (store.settings.grammar as { verify?: boolean }).verify !== false;
  let best: { c: ReadContent; problems: { q: number; alt?: number }[] } | null = null;
  const reject = (code: ReadReject, note: string) =>
    patchTask(runId, i, (t) => ({ rejected: { ...t.rejected, [code]: (t.rejected[code] || 0) + 1 }, note: `${READ_REJECT_LABEL[code]}：${note}，重新生成中…` }));
  const expect = spec.words[1] * spec.texts * (picked ? 2 : 9) + spec.questions * 320;

  for (let round = 0; round < ROUNDS; round++) {
    patchTask(runId, i, { status: 'writing', progress: 0 });
    let text: string;
    try {
      text = await ask(READ_SYSTEM, buildReadPrompt({ spec, article: given ? { text: given.text, title: given.title } : undefined, topics: [...spec.topics].sort(() => Math.random() - 0.5).slice(0, spec.texts > 3 ? 3 : 1) }), signal, GEN_TEMPERATURE, false, (n) =>
        patchTask(runId, i, { progress: Math.min(0.95, n / expect) }),
      );
    } catch (e) {
      // 前几轮出过能用的：用它，不整个作废
      if ((e as Error)?.name === 'AbortError' || !best) throw e;
      break;
    }
    let c: ReadContent;
    try {
      c = normalizeRead(readObject(text), spec, given, `${spec.id}-`);
    } catch (e) {
      if (!(e instanceof ReadInvalid)) throw e;
      reject(e.code, e.message);
      continue;
    }
    if (given?.src) c = { ...c, texts: c.texts.map((t) => ({ ...t, src: given.src })), articleId: picked!.article.id };
    if (!verifyOn) return { c, unverified: false };
    patchTask(runId, i, { status: 'checking', progress: 1, note: '' });
    // 不看文章盲做：普通选择题 ≥ 4 道时才有统计意义
    const blindIdx = spec.kind === 'passage' ? c.qs.map((q, k) => (q.type === 'referencia' ? -1 : k)).filter((k) => k >= 0) : [];
    if (blindIdx.length >= 4) {
      try {
        const got = parseReadBlind(await ask(READ_BLIND_SYSTEM, buildReadBlindPrompt(spec, c, blindIdx), signal, VERIFY_TEMPERATURE, true), c, blindIdx);
        if (got != null && got >= blindThreshold(blindIdx.length)) {
          reject('blind', `不看文章答对 ${got}/${blindIdx.length}`);
          continue;
        }
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw e;
      }
    }
    let v: ReturnType<typeof parseReadVerify> = null;
    for (let k = 0; k < 2 && !v; k++) {
      try {
        v = parseReadVerify(await ask(READ_VERIFY_SYSTEM, buildReadVerifyPrompt(spec, c), signal, VERIFY_TEMPERATURE, true), c);
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw e;
        if (isFinalError(e)) break;
      }
    }
    if (!v) return { c, unverified: true };
    const natural = c.origin === 'ai' && v.natural != null && v.natural < 3;
    if (!v.problems.length && !natural) return { c, unverified: false };
    if (!best || v.problems.length < best.problems.length) best = { c, problems: v.problems };
    reject('verify', natural ? '文章不够地道' : `${v.problems.length} 题复核有分歧`);
  }
  if (!best) throw new Error('多次生成均不合格');
  const qs = best.c.qs.map((q, k) => {
    const p = best!.problems.find((x) => x.q === k);
    return !p ? q : p.alt != null ? { ...q, alt: p.alt } : { ...q, unsure: true };
  });
  return { c: { ...best.c, qs }, unverified: false };
};

/** 新出的一部分存进题库 */
const archiveTask = (r: ReadRun, i: number, c: ReadContent, unverified: boolean) => {
  const verifyOn = (store.settings.grammar as { verify?: boolean }).verify !== false;
  const g = store.settings.grammar as { verifyModel?: string };
  const model = store.settings.ai.model;
  const verifier = verifyOn ? verifySettingsOf(store.settings.ai, g.verifyModel).model : undefined;
  return bank.addRead({
    id: `r:${newId()}`,
    model,
    ...(verifier && verifier !== model ? { verifier } : {}),
    source: c.origin === 'corpus' ? 'article' : 'ai',
    review: reviewOfQs(c.qs, unverified, verifyOn),
    paper: r.paper,
    task: r.tasks[i].id,
    content: c,
  }).id;
};

const runTask = async (runId: string, i: number, signal: AbortSignal) => {
  try {
    const { c, unverified } = await writeTask(runId, i, signal);
    if (run?.id !== runId) return;
    const bankId = archiveTask(run, i, c, unverified);
    patchTask(runId, i, { content: c, unverified, bankId, status: 'ready', progress: 1, note: '' });
    if (c.articleId) void markUsed(c.articleId);
  } catch (e) {
    if ((e as Error)?.name === 'AbortError' || signal.aborted) return;
    patchTask(runId, i, { status: 'error', note: explainAiError(e) });
  }
};

const resume = () => {
  if (!run) return;
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;
  run.tasks.forEach((t, i) => {
    if (t.status !== 'ready' && t.status !== 'error') void runTask(run!.id, i, ctrl.signal);
  });
};

/** 按出题方式，每个部分从题库挑一条（没有就 AI 现出；“从题库挑”时没有的部分不出） */
export const planRead = (o: { paper: ReadPaper; only?: string[]; source?: SourcePref }) => {
  const src = o.source ?? DEFAULT_SOURCE;
  const specs = PAPERS[o.paper].tasks.filter((t) => !o.only?.length || o.only.includes(t.id));
  const picks = new Map<string, ReadEntry>();
  if (src.mode !== 'ai') {
    const usedArticles = new Set<string>();
    for (const spec of specs) {
      const hit = ranked(bank.readPool({ paper: o.paper, task: spec.id }, src.scope).filter((e) => !e.content.articleId || !usedArticles.has(e.content.articleId)))[0];
      if (!hit) continue;
      picks.set(spec.id, hit);
      if (hit.content.articleId) usedArticles.add(hit.content.articleId);
    }
  }
  const used = src.mode === 'bank' ? specs.filter((s) => picks.has(s.id)) : specs;
  return { specs: used, picks, needAi: used.some((s) => !picks.has(s.id)), all: specs };
};

const articleOf = (c: ReadContent): RTask['article'] => {
  const src = c.texts.find((t) => t.src)?.src;
  return src && c.articleId ? { ...src, id: c.articleId } : undefined;
};

export const startRead = (opts: { paper: ReadPaper; mode: ReadMode; only?: string[]; source?: SourcePref; entries?: ReadEntry[] }) => {
  controller?.abort();
  const plan = opts.entries ? null : planRead(opts);
  const specs = plan ? plan.specs : PAPERS[opts.paper].tasks.filter((t) => opts.entries!.some((e) => e.task === t.id));
  const picks = plan ? plan.picks : new Map(opts.entries!.map((e) => [e.task, e]));
  run = {
    id: newId(),
    paper: opts.paper,
    mode: opts.mode,
    tasks: specs.map((s): RTask => {
      const e = picks.get(s.id);
      if (e) return { id: s.id, status: 'ready', content: e.content, progress: 1, rejected: {}, note: '', bankId: e.id, article: articleOf(e.content) };
      return { id: s.id, status: 'queued', content: null, progress: 0, rejected: {}, note: '' };
    }),
    answers: {},
    startedAt: Date.now(),
    current: 0,
  };
  emit();
  resume();
  return run;
};

export const loadRead = async () => {
  loading ??= (async () => {
    const saved = await idbGet<ReadRun>('runs', KEY);
    if (saved && !run) {
      run = saved;
      emit();
      resume();
    }
  })().catch(() => {});
  await loading;
  return run;
};

export const retryReadTask = (i: number) => {
  if (!run) return;
  patchTask(run.id, i, { status: 'queued', content: null, progress: 0, note: '', article: undefined, bankId: undefined });
  if (!controller || controller.signal.aborted) controller = new AbortController();
  void runTask(run.id, i, controller.signal);
};

export const setReadAnswer = (key: string, value: number | null) => {
  if (!run) return;
  const answers = { ...run.answers };
  if (value == null) delete answers[key];
  else answers[key] = value;
  patch({ answers });
};
export const setReadTask = (i: number) => run && patch({ current: i });
export const discardRead = () => {
  controller?.abort();
  run = null;
  emit();
};
export const readAnswered = (r: ReadRun) => Object.keys(r.answers).length;
export const readSessions = (paper?: ReadPaper) => store.sessions.filter((s) => s.read && (!paper || s.read.paper === paper)).sort((a, b) => b.t - a.t);

export const submitRead = async (): Promise<string | null> => {
  if (!run) return null;
  controller?.abort();
  const r = run;
  const result = gradeRead({
    paper: r.paper,
    mode: r.mode,
    tasks: r.tasks.map((t) => ({ id: t.id, content: t.status === 'ready' ? t.content : null })),
    answers: r.answers,
    rejected: r.tasks.reduce((n, t) => n + Object.values(t.rejected).reduce((a, b) => a + (b || 0), 0), 0),
  });
  const p = PAPERS[r.paper];
  const only = r.tasks.length < p.tasks.length;
  const rec: Session = {
    id: r.id,
    t: Date.now(),
    kind: 'read',
    title: `${p.name}${/[A-Za-z0-9]$/.test(p.name) ? ' ' : ''}阅读${only ? ` · ${r.tasks.map((t) => rSpec(r, t.id).no).join(' ')}` : ''}`,
    subtitle: result.unit === '分' ? `${result.got} / ${result.max} 分` : `${result.right} / ${result.total} 题`,
    total: result.total,
    right: result.right,
    accent: 0,
    durationMs: Date.now() - r.startedAt,
    bestStreak: 0,
    items: result.qs.map((q) => ({ prompt: q.stem || `第 ${q.no} 题`, answer: q.choices[q.answer] || '', user: q.user == null ? '' : q.choices[q.user] || '', verdict: q.right ? 'right' : 'wrong', tag: rSpec(r, q.taskId).no })),
    compareKey: `read:${r.paper}${only ? `:${r.tasks.map((t) => t.id).join(',')}` : ''}`,
    read: result,
  };
  const now = Date.now();
  r.tasks.forEach((t) => {
    const tr = result.tasks.find((x) => x.id === t.id);
    if (!t.bankId || !tr) return;
    tr.bankId = t.bankId;
    bank.record(t.bankId, { t: now, right: tr.right, total: tr.total, run: r.id });
  });
  store.addSession(rec);
  saveReadWrong(rec);
  run = null;
  emit();
  await saver.save();
  return rec.id;
};

export { rKey };
