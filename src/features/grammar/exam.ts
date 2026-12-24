// 模拟考试的生命周期：开卷 → 各部分并行出题 → 作答（交卷前不判对错）→ 交卷判分、记日志、进错题本。
//   单项选择：和专项练习同一套单题流水线（engine.ts）；出题方式不是“AI 出题”时先从题库挑
//   短文：每篇一次请求；开启审题时整篇盲做一遍，有空没通过就整篇重出（最多 3 次）；
//         3 次都有分歧时用分歧最少的一篇，分歧的空两种答案都给分（disputed）
// 一次只有一套卷子；存在 IndexedDB 里（runs 表，键 exam），离开作答页或刷新都不会丢，回到“模拟考试”可以继续。
import { useSyncExternalStore } from 'react';
import { explainAiError, isFinalError, streamChat } from '../../lib/ai/client';
import { JsonObjectStream, splitThinking } from '../../lib/ai/questions';
import { passageSlots, planSlots } from '../../lib/ai/scheduler';
import { normalizePassage, restoresOriginal } from '../../lib/ai/item';
import { loadCorpus, markUsed, pickArticle, type Article } from '../../lib/read/corpus';
import type { TextSource } from '../../lib/read/model';
import { PASSAGE_SYSTEM, PASSAGE_VERIFY_SYSTEM, buildPassagePrompt, buildPassageRepairPrompt, buildPassageVerifyPrompt, parsePassageVerify, type PassageVerdict } from '../../lib/ai/prompt';
import { CLONE_THRESHOLD, passageCloneScore, passageWords, passageFlags } from '../../lib/ai/filters';
import { PAPERS, gradeExam, numberQuestions, passageSizes, type ExamResult, type PaperContent, type PaperId, type SectionSpec } from '../../lib/ai/exam';
import type { Item, Passage, RejectCode, Slot } from '../../lib/ai/model';
import { skillName } from '../../lib/ai/skills';
import { store } from '../../lib/db/store';
import type { AiSettings, Session } from '../../lib/db/types';
import { newId } from '../../app/session';
import { idbGet, runSaver } from '../../lib/listen/storage';
import { bank } from '../../lib/bank/store';
import { DEFAULT_SOURCE, bankId, ranked, setLabel, type FinalGrammarEntry, type SourcePref } from '../../lib/bank/model';
import { shuffle } from '../../lib/spanish/text';
import { finalGrammarItems } from '../../lib/ai/finalExam';
import { GEN_TEMPERATURE, VERIFY_TEMPERATURE, cloneCorpus, generateSlots, verifySettingsOf } from './engine';

export interface ExamSection {
  spec: SectionSpec;
  items: Item[];
  /** 每篇短文；还没出好是 null */
  passages: (Passage | null)[];
  status: 'generating' | 'done' | 'partial' | 'error';
  /** 正在审题的单选题数 */
  pending: number;
  note: string;
}

export interface ExamRun {
  id: string;
  paper: PaperId;
  title: string;
  sections: ExamSection[];
  status: 'generating' | 'ready' | 'partial' | 'error';
  error: string;
  /** 作答：题目键 → 答案 */
  answers: Record<string, string>;
  startedAt: number;
  rejected: Partial<Record<RejectCode, number>>;
  brainstorm: boolean;
  /** 从题库页挑的短文 */
  fromBank?: boolean;
  /** 期末卷：题库条目 id 和第几套 */
  entryId?: string;
  set?: number;
}

let exam: ExamRun | null = null;
let controller: AbortController | null = null;
let version = 0;
const listeners = new Set<() => void>();
const saver = runSaver('exam', () => exam);
const emit = () => {
  version++;
  listeners.forEach((l) => l());
  saver.touch();
};

export const useExam = () => {
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
  );
  return exam;
};
export const getExam = () => exam;

export const contentOf = (e: ExamRun): PaperContent => ({ paper: e.paper, sections: e.sections.map((s) => ({ spec: s.spec, items: s.items, passages: s.passages })) });

export const cancelExam = () => {
  controller?.abort();
  controller = null;
};

export const clearExam = () => {
  cancelExam();
  exam = null;
  emit();
};

export const setExamAnswer = (key: string, value: string) => {
  if (!exam) return;
  exam = { ...exam, answers: { ...exam.answers, [key]: value } };
  emit();
};

const overallStatus = (sections: ExamSection[]): ExamRun['status'] => {
  if (sections.some((s) => s.status === 'generating')) return 'generating';
  if (sections.every((s) => s.status === 'error')) return 'error';
  if (sections.some((s) => s.status !== 'done')) return 'partial';
  return 'ready';
};

/** 启动时调用一次：读回没做完的卷子。当时还在出题的部分，出好多少算多少 */
export const loadExam = async () => {
  const saved = await idbGet<ExamRun>('runs', 'exam');
  if (exam || !saved?.sections?.length || !saved.answers) return;
  const sections = saved.sections.map((s): ExamSection => {
    if (s.status !== 'generating') return s;
    const [n, all] = s.spec.kind === 'items' ? [s.items.length, s.spec.count] : [s.passages.filter(Boolean).length, s.passages.length];
    return { ...s, pending: 0, status: n >= all ? 'done' : n ? 'partial' : 'error', note: n >= all ? '' : '生成中断' };
  });
  if (sections.every((s) => s.status === 'error')) return;
  exam = { ...saved, sections, status: overallStatus(sections) };
};

/** 从模型输出里找出那篇短文的 JSON（可能带思考过程、代码块） */
const passageObject = (text: string): unknown => {
  const { answer } = splitThinking(text);
  const objs = new JsonObjectStream().push(answer.replace(/```(?:json)?/gi, ''));
  const hits = objs.filter((o) => !!o && typeof o === 'object' && 'text' in (o as object) && 'gaps' in (o as object));
  return hits.length ? hits[hits.length - 1] : null;
};

export const startExam = (paper: 4 | 8, settings: AiSettings, opts: { verify: boolean; verifyModel?: string; source?: 'ai' | 'corpus'; bank?: SourcePref }): ExamRun => {
  cancelExam();
  const spec = PAPERS[paper];
  const level = spec.level;
  const history = { fingerprints: store.recentFingerprints() };
  const verifySettings = verifySettingsOf(settings, opts.verifyModel);
  const myId = newId();
  const ctrl = new AbortController();
  controller = ctrl;
  const alive = () => !!exam && exam.id === myId && !ctrl.signal.aborted;
  const src = opts.bank ?? DEFAULT_SOURCE;
  /** 本卷已经从题库拿了的（不同部分不重复） */
  const takenItems = new Set<string>();
  const takenPassages = new Set<string>();

  exam = {
    id: myId,
    paper,
    title: `${spec.name}模拟`,
    sections: spec.sections.map((s) => ({ spec: s, items: [], passages: passageSizes(s).map(() => null), status: 'generating', pending: 0, note: '' })),
    status: 'generating',
    error: '',
    answers: {},
    startedAt: Date.now(),
    rejected: {},
    brainstorm: (store.settings.grammar as { brainstorm?: boolean })?.brainstorm === true,
  };
  emit();

  const patchSection = (si: number, p: Partial<ExamSection> | ((s: ExamSection) => Partial<ExamSection>)) => {
    if (!alive()) return;
    const sections = exam!.sections.map((s, i) => (i === si ? { ...s, ...(typeof p === 'function' ? p(s) : p) } : s));
    exam = { ...exam!, sections, status: overallStatus(sections) };
    if (exam.status === 'error') exam.error = sections.find((s) => s.note)?.note || 'AI 没有返回可用的题目';
    emit();
  };
  const reject = (code: RejectCode) => {
    if (!alive()) return;
    const r = { ...exam!.rejected };
    r[code] = (r[code] || 0) + 1;
    exam = { ...exam!, rejected: r };
    emit();
  };

  // ---------------- 单项选择 ----------------
  const runItems = async (si: number, sec: SectionSpec) => {
    const fromBank: Item[] =
      src.mode === 'ai'
        ? []
        : bank.pickGrammar({ level, exam: true, n: sec.count, exclude: takenItems }, src.scope).map((it) => (it.gaps[0]?.options ? { ...it, gaps: it.gaps.map((g) => (g.options ? { ...g, options: shuffle([...g.options]) } : g)) } : it));
    fromBank.forEach((it) => takenItems.add(it.id));
    const need = src.mode === 'bank' ? 0 : sec.count - fromBank.length;
    const open: Slot[] = need > 0 ? planSlots({ kind: 'exam', level, count: need }, history) : [];
    patchSection(si, { items: fromBank });
    if (!open.length) return patchSection(si, fromBank.length >= sec.count ? { status: 'done' } : { status: fromBank.length ? 'partial' : 'error', note: `题库只有 ${fromBank.length} 题` });
    const corpus = cloneCorpus();
    fromBank.forEach((it) => corpus.addItem(it));
    let unverified = '';
    const noteOf = (s: string) => [s, unverified && `未复核：${unverified}`].filter(Boolean).join('；');
    try {
      await generateSlots(
        {
          slots: open,
          level,
          settings,
          verifySettings,
          verify: opts.verify,
          signal: ctrl.signal,
          variants: false,
          seen: new Set(fromBank.map((it) => it.id.toLowerCase())),
          avoid: fromBank.map((it) => it.text),
          corpus,
          brainstorm: exam?.brainstorm,
        },
        {
          alive,
          onStream: (add, pending) => patchSection(si, (s) => ({ items: [...s.items, ...add].slice(0, sec.count), pending: s.pending + pending })),
          onVerified: (item) => patchSection(si, (s) => ({ items: item ? [...s.items, item].slice(0, sec.count) : s.items, pending: Math.max(0, s.pending - 1) })),
          onReject: reject,
          onNote: (note) => patchSection(si, { note }),
          onVerifierDown: (why) => (unverified = why),
        },
      );
      const got = exam && alive() ? exam.sections[si].items.length : 0;
      patchSection(si, {
        status: got >= sec.count ? 'done' : got ? 'partial' : 'error',
        pending: 0,
        note: noteOf(got >= sec.count ? '' : got ? `只生成了 ${got} 题` : 'AI 没有返回可用的题目'),
      });
    } catch (e) {
      if (!alive()) return;
      const got = exam!.sections[si].items.length;
      patchSection(si, { status: got ? 'partial' : 'error', pending: 0, note: got ? noteOf(`只生成了 ${got} 题`) : explainAiError(e) });
    }
  };

  // ---------------- 短文 ----------------
  // 每篇最多 4 轮：出题 → 程序检查 + 抄袭比对 → 审题。没通过的空不多（≤ 1/4）就返修这几句再审，多了就整篇重出。
  // 4 轮后仍有分歧：用问题最少的一篇，审题给出另一种答案的空两种都给分，其余标“审题存疑”。
  const openings: string[] = [];
  const corpus = cloneCorpus();
  /** 真实文章挖空：本卷已用的文章（同卷不重复） */
  const taken = new Set<string>();
  const pickOriginal = async (sec: SectionSpec): Promise<{ article: Article; text: string } | null> => {
    const c = await loadCorpus().catch(() => null);
    if (!c?.articles.length) return null;
    const [lo, hi] = (sec.words || '200–300').split(/[–-]/).map(Number);
    const got = pickArticle(level === 8 ? 'C1' : 'B2', [lo, hi], taken);
    if (got) taken.add(got.article.id);
    return got;
  };
  const runPassage = async (si: number, sec: SectionSpec, pi: number, size: number) => {
    const put = (final: Passage) =>
      patchSection(si, (s) => {
        const passages = s.passages.map((x, k) => (k === pi ? final : x));
        return { passages, status: passages.every(Boolean) ? 'done' : s.status, note: passages.every(Boolean) ? '' : s.note };
      });
    if (src.mode !== 'ai') {
      const hit = ranked(bank.passagePool({ paper, section: sec.id, size, corpus: opts.source === 'corpus' }, src.scope).filter((e) => !takenPassages.has(e.id)))[0];
      if (hit) {
        takenPassages.add(hit.id);
        corpus.add(hit.passage.text, hit.passage.gaps.flatMap((g) => [g.answer, ...g.alts, ...(g.options || [])]));
        openings.push(hit.passage.text.slice(0, 60));
        return put(hit.passage);
      }
      if (src.mode === 'bank') return patchSection(si, { note: '题库里没有合适的短文' });
    }
    let best: { p: Passage; failed: number[]; alt: Record<number, string>; notes: Record<number, string> } | null = null;
    const orig = opts.source === 'corpus' ? await pickOriginal(sec) : null;
    if (!alive()) return;
    if (opts.source === 'corpus' && !orig) patchSection(si, { note: '语料库中没有合适的文章，已改用 AI 生成' });
    let lastErr: unknown = null;
    let plan = passageSlots(sec.pool || {}, level, size, sec.format, history);
    /** 正在返修的那篇，以及要改的空 */
    let repair: { p: Passage; problems: Record<number, string> } | null = null;
    for (let round = 0; round < 4 && alive(); round++) {
      let text: string;
      try {
        const content = repair
          ? buildPassageRepairPrompt(repair.p, sec.name, repair.problems)
          : buildPassagePrompt({ section: sec.name, format: sec.format, level, slots: plan.slots, words: sec.words || '200–300', scene: plan.scene, anchor: plan.anchor, avoid: openings.slice(-4), original: orig?.text });
        text = await streamChat({
          settings,
          system: PASSAGE_SYSTEM,
          messages: [{ role: 'user', content }],
          signal: ctrl.signal,
          temperature: repair ? VERIFY_TEMPERATURE * 3 : GEN_TEMPERATURE,
          maxTokens: 8000,
          onRetry: (_n, wait, why) => patchSection(si, { note: `${why}，${Math.round(wait / 1000)} 秒后重试` }),
        });
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return;
        lastErr = e;
        break;
      }
      const fresh = () => {
        repair = null;
        plan = passageSlots(sec.pool || {}, level, size, sec.format, history);
      };
      const p = normalizePassage(passageObject(text), plan.slots, sec.format, level);
      if (!p) {
        reject('invalid');
        fresh();
        continue;
      }
      if (orig && !restoresOriginal(p, orig.text)) {
        reject('altered');
        fresh();
        continue;
      }
      // 篇幅：写得太短（塞满空的一小段）或失控写太长
      if (!orig) {
        const [lo, hi] = (sec.words || '200–300').split(/[–-]/).map(Number);
        const n = passageWords(p.text);
        if (n < lo * 0.7 || n > hi * 1.5) {
          reject('length');
          if (!repair) fresh();
          continue;
        }
      }
      if (!orig && passageCloneScore(p, corpus) >= CLONE_THRESHOLD) {
        reject('clone');
        fresh();
        continue;
      }
      const flags = passageFlags(p);
      let notes: Record<number, string> = { ...flags };
      let alt: Record<number, string> = {};
      let verified: boolean | undefined;
      if (opts.verify) {
        const v = await verifyPassage(p, sec.name);
        if (v === 'aborted') return;
        if (v === 'error') {
          // 审题请求重试后仍出错：没有程序问题就照用，标记未审
          verified = false;
        } else {
          verified = true;
          if (!v.parsed) {
            reject('unparsable');
            fresh();
            continue;
          }
          notes = { ...v.notes, ...flags };
          alt = v.alt;
          if (!orig && v.natural != null && v.natural < 4 && !Object.keys(notes).length) {
            reject('unnatural');
            fresh();
            continue;
          }
        }
      }
      const failed = Object.keys(notes).map(Number).sort((x, y) => x - y);
      if (!failed.length) {
        best = { p: verified === undefined ? p : { ...p, verified }, failed: [], alt: {}, notes: {} };
        break;
      }
      reject(Object.values(flags).length ? (Object.values(flags).some((f) => f.includes('-ra')) ? 'twoRight' : 'length') : Object.keys(alt).length ? 'mismatch' : 'ambiguous');
      if (!best || failed.length < best.failed.length) best = { p: { ...p, verified: verified ?? false }, failed, alt, notes };
      // 真实文章不能返修（会改原文），只能换位置重挖。返修总是在目前最好的那篇上改，这一轮改坏了不接着改
      if (!orig && best.failed.length <= Math.max(2, Math.ceil(size / 4))) repair = { p: best.p, problems: best.notes };
      else fresh();
    }
    if (!alive()) return;
    if (!best) {
      // 这一篇没出来：先记下原因，整部分的状态等所有短文结束后再定
      patchSection(si, { note: lastErr ? explainAiError(lastErr) : '1 篇短文生成失败' });
      return;
    }
    const b = best;
    const final: Passage = b.failed.length ? { ...b.p, gaps: b.p.gaps.map((g, i) => (!b.failed.includes(i) ? g : b.alt[i] ? { ...g, disputed: b.alt[i] } : { ...g, unsure: true })) } : b.p;
    if (orig) {
      const a = orig.article;
      const src: TextSource = {};
      for (const k of ['title', 'author', 'source', 'url', 'date', 'license'] as const) if (a[k]) src[k] = a[k];
      if (a.rewritten) src.rewritten = true;
      final.src = src;
      void markUsed(a.id);
    }
    corpus.add(final.text, final.gaps.flatMap((g) => [g.answer, ...g.alts, ...(g.options || [])]));
    openings.push(final.text.slice(0, 60));
    bank.addPassage(final, { paper, section: sec.id, model: settings.model, verifier: opts.verify ? verifySettings.model : undefined });
    put(final);
  };

  /** 篇章审题：请求出错时重试一次；仍出错返回 'error'（由调用方决定是否放行） */
  const verifyPassage = async (p: Passage, section: string): Promise<PassageVerdict | 'error' | 'aborted'> => {
    for (let k = 0; k < 2; k++) {
      try {
        const vt = await streamChat({
          settings: verifySettings,
          system: PASSAGE_VERIFY_SYSTEM,
          messages: [{ role: 'user', content: buildPassageVerifyPrompt(p, section) }],
          signal: ctrl.signal,
          temperature: VERIFY_TEMPERATURE,
          maxTokens: 6000,
        });
        return parsePassageVerify(vt, p);
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return 'aborted';
        if (isFinalError(e)) break;
      }
    }
    return 'error';
  };

  const tasks: Promise<void>[] = [];
  spec.sections.forEach((sec, si) => {
    if (sec.kind === 'items') tasks.push(runItems(si, sec));
    else passageSizes(sec).forEach((size, pi) => tasks.push(runPassage(si, sec, pi, size)));
  });
  void Promise.all(tasks).then(() => {
    if (!alive()) return;
    // 有短文始终没出来的部分：标成 partial / error
    const sections = exam!.sections.map((s): ExamSection => {
      if (s.status !== 'generating') return s;
      const n = s.passages.filter(Boolean).length;
      return { ...s, status: n === s.passages.length ? 'done' : n ? 'partial' : 'error' };
    });
    exam = { ...exam!, sections, status: overallStatus(sections) };
    if (controller === ctrl) controller = null;
    emit();
  });
  return exam;
};

/** 题库里的期末语法（按套号） */
export const finalGrammarEntries = () => bank.list('fgram').sort((a, b) => a.set - b.set);

/** 期末卷：题目从题库来（导入的期末语法），开卷即可作答；条目不在了返回 null */
export const startFinal = (entryId: string): ExamRun | null => {
  const e = bank.get(entryId) as FinalGrammarEntry | undefined;
  if (e?.kind !== 'fgram') return null;
  cancelExam();
  const items = finalGrammarItems(e.content);
  exam = {
    id: newId(),
    paper: 'final',
    entryId: e.id,
    set: e.set,
    title: `${e.set >= 1900 ? e.course || '真题' : '期末模拟'} · ${setLabel(e.set)}`,
    sections: PAPERS.final.sections.flatMap((sec) => {
      const list = sec.id === 'prep' ? items.prep : items.mix;
      return list.length ? [{ spec: { ...sec, count: list.length }, items: list, passages: [], status: 'done' as const, pending: 0, note: '' }] : [];
    }),
    status: 'ready',
    error: '',
    answers: {},
    startedAt: Date.now(),
    rejected: {},
    brainstorm: false,
  };
  emit();
  return exam;
};

/** 同一种卷子再开一套：期末卷重开同一套，其余重新出题 */
export const restartExam = (run: { paper: PaperId; entryId?: string }, settings: AiSettings, opts: Parameters<typeof startExam>[2]) =>
  run.paper === 'final' ? startFinal(run.entryId || '') : startExam(run.paper, settings, opts);

/** 题库页挑的短文：只出这几篇所在的部分，不调 AI */
export const startExamFromPassages = (paper: PaperId, list: { section: string; passage: Passage }[]): ExamRun | null => {
  cancelExam();
  const spec = PAPERS[paper];
  const sections: ExamSection[] = [];
  for (const sec of spec.sections) {
    if (sec.kind !== 'passage') continue;
    // 同一部分的几篇：长的在前（passageSizes 把多出来的空分给前面的篇）
    const ps = list.filter((x) => x.section === sec.id).map((x) => x.passage).sort((a, b) => b.gaps.length - a.gaps.length);
    if (!ps.length) continue;
    const sub: SectionSpec = { ...sec, passages: ps.length, count: ps.reduce((n, p) => n + p.gaps.length, 0) };
    const sizes = passageSizes(sub);
    if (ps.some((p, i) => p.gaps.length !== sizes[i])) continue;
    sections.push({ spec: sub, items: [], passages: ps, status: 'done', pending: 0, note: '' });
  }
  if (!sections.length) return null;
  exam = {
    id: newId(),
    paper,
    title: `${spec.name} · 题库短文`,
    sections,
    status: 'ready',
    error: '',
    answers: {},
    startedAt: Date.now(),
    rejected: {},
    brainstorm: false,
    fromBank: true,
  };
  emit();
  return exam;
};

/** 交卷：判分、作答过的题记日志（答错的进错题本）、存一条成绩记录。返回记录 id。 */
export const submitExam = (): { id: string; result: ExamResult } | null => {
  if (!exam) return null;
  cancelExam();
  const content = contentOf(exam);
  const result = gradeExam(content, exam.answers);
  if (exam.entryId) Object.assign(result, { entryId: exam.entryId, set: exam.set });
  const { ready } = numberQuestions(content);
  const byKey = new Map(ready.map((q) => [q.key, q]));
  const now = Date.now();
  const perPassage = new Map<Passage, { right: number; total: number }>();
  for (const q of result.qs) {
    const rq = byKey.get(q.key);
    const item = rq?.item;
    if (!item) continue;
    // 留空的题：记进考点统计（算没答对），不进错题本；题目留在成绩里，好在成绩页报告问题
    store.recordAi(item, q.verdict, q.user, false, !q.user);
    if (!q.user) q.item = item;
    const ok = q.verdict === 'right' ? 1 : 0;
    if (rq.passage) {
      const acc = perPassage.get(rq.passage) ?? perPassage.set(rq.passage, { right: 0, total: 0 }).get(rq.passage)!;
      acc.right += ok;
      acc.total++;
    } else bank.record(bankId.grammar(item.id), { t: now, right: ok, total: 1, input: q.user, run: exam.id });
  }
  for (const [p, acc] of perPassage) bank.record(bankId.passage(p.id), { t: now, ...acc, run: exam.id });
  if (exam.entryId) bank.record(exam.entryId, { t: now, right: result.right, total: result.total, run: exam.id });
  for (const sec of content.sections) for (const p of sec.passages) if (p) store.rememberAiText(p.text);
  const spec = PAPERS[exam.paper];
  const rec: Session = {
    id: exam.id,
    t: Date.now(),
    kind: 'ai',
    title: exam.title,
    subtitle: result.unit === '分' ? `${result.score} / ${result.max} 分` : `${result.right} / ${result.total} 题`,
    total: result.total,
    right: result.right,
    accent: result.qs.filter((q) => q.verdict === 'accent').length,
    durationMs: Date.now() - exam.startedAt,
    bestStreak: 0,
    items: result.qs.map((q) => ({ prompt: q.prompt, answer: q.answer, user: q.user, verdict: q.verdict, tag: skillName(q.skill), note: q.why })),
    compareKey: exam.fromBank ? 'exam:bank' : exam.entryId ? `exam:final:${exam.entryId}` : `exam:${spec.id}`,
    exam: exam.fromBank ? { ...result, bank: true } : result,
    brainstorm: exam.brainstorm,
  };
  if (Object.values(exam.rejected).some((n) => (n || 0) > 0)) rec.rejected = { ...exam.rejected };
  store.addSession(rec);
  return { id: rec.id, result };
};

/** 往次模拟成绩（新的在前） */
export const examHistory = (paper: PaperId) => store.sessions.filter((s) => s.exam?.paper === paper && !s.exam.bank).sort((a, b) => b.t - a.t);
