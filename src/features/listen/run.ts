// 听力卷子的生命周期：开卷 → 各任务并行出题、审题、合成语音（好了的可以先做）→ 作答 → 交卷。
// 卷子和音频存在 IndexedDB（xiyu-listen），刷新后回到听力页可以继续；没出完的任务接着出。
import { useSyncExternalStore } from 'react';
import { explainAiError, isFinalError, streamChat } from '../../lib/ai/client';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { newId } from '../../app/session';
import { effectiveTts, synthesize, type TtsFormat } from '../../lib/tts/gemini';
import { TASKS, type Accent, type ListenLevel, type ListenMode, type TaskContent, type TaskSpec } from '../../lib/listen/model';
import { LISTEN_REJECT_LABEL, TaskInvalid, normalizeTask, taskObject, type ListenReject, type TaskPlan } from '../../lib/listen/parse';
import { LISTEN_SYSTEM, LISTEN_VERIFY_SYSTEM, buildListenPrompt, buildListenVerifyPrompt, parseListenVerify, type ListenVerdict } from '../../lib/listen/prompt';
import { planTask, ttsRequestFor, voiceCaster } from '../../lib/listen/plan';
import { gradeListen, qKey, type ListenAnswers, type ListenResult } from '../../lib/listen/grade';
import { idbGet, loadClip, pruneAudio, runSaver, saveClip } from '../../lib/listen/storage';
import { saveListenWrong, savedClipKeys } from '../mistakes/saved';
import { GEN_TEMPERATURE, VERIFY_TEMPERATURE, limiter, verifySettingsOf } from '../grammar/engine';
import { bank, playableOf } from '../../lib/bank/store';
import { DEFAULT_SOURCE, ranked, reviewOfQs, type ListenEntry, type SourcePref } from '../../lib/bank/model';

export type TaskStatus = 'queued' | 'writing' | 'checking' | 'voicing' | 'ready' | 'error';
export interface ClipState {
  status: 'pending' | 'busy' | 'done' | 'error';
  seconds?: number;
}
export interface TaskState {
  id: string;
  status: TaskStatus;
  plan: TaskPlan;
  content: TaskContent | null;
  /** 写稿进度 0–1（按输出长度估算） */
  progress: number;
  /** 段 id → 合成状态 */
  clips: Record<string, ClipState>;
  /** 段 id → { 说话人: 声线 } */
  voices: Record<string, Record<string, string>>;
  rejected: Partial<Record<ListenReject, number>>;
  resynth: number;
  /** 审题请求两次都出错，没经过审题 */
  unverified?: boolean;
  note: string;
  /** 题库里的条目（新出的存进去后、从题库挑的一开始就有） */
  bankId?: string;
}
export interface ListenRun {
  id: string;
  level: ListenLevel;
  mode: ListenMode;
  accent: Accent;
  tasks: TaskState[];
  answers: ListenAnswers;
  startedAt: number;
  /** 考试模式：已经放完的任务（不能再放） */
  finished: string[];
  /** 当前作答的任务下标 */
  current: number;
}

const specOf = (r: Pick<ListenRun, 'level'>, id: string): TaskSpec => TASKS[r.level].find((t) => t.id === id)!;
/** 自动识别出的语音接口格式记下来，下次直接用 */
const rememberTtsFormat = (f: TtsFormat) => {
  if (store.settings.tts.detected !== f) store.updateSettings({ tts: { detected: f } });
};

export const taskSpec = specOf;

// ------------------------------------------------------------------ 状态

let run: ListenRun | null = null;
/** 只读一次；同时来问的等同一次读完 */
let loading: Promise<void> | null = null;
let controller: AbortController | null = null;
let version = 0;
const listeners = new Set<() => void>();
const saver = runSaver('current', () => run);
const emit = () => {
  version++;
  listeners.forEach((l) => l());
  saver.touch();
};
export const useListen = () => {
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
  );
  return run;
};
export const getListen = () => run;

const patch = (p: Partial<ListenRun>) => {
  if (!run) return;
  run = { ...run, ...p };
  emit();
};
const patchTask = (runId: string, i: number, p: Partial<TaskState> | ((t: TaskState) => Partial<TaskState>)) => {
  if (!run || run.id !== runId) return;
  const tasks = run.tasks.map((t, k) => (k === i ? { ...t, ...(typeof p === 'function' ? p(t) : p) } : t));
  run = { ...run, tasks };
  emit();
};

/** 配置检查：出题接口 + 语音 Key */
export const listenConfigError = (): string => {
  const ai = store.settings.ai;
  if (!ai.baseUrl.trim() || !ai.model.trim() || !ai.apiKey.trim()) return '未配置 AI 接口';
  if (!effectiveTts(store.settings.tts, store.settings.ai).apiKey.trim()) return store.settings.tts.via === 'own' ? '未填写语音 API Key' : '未配置语音接口';
  return '';
};

// ------------------------------------------------------------------ 出题

const genGate = limiter(3);
const ttsGate = limiter(2);
const ROUNDS = 3;

const verifyOnce = async (spec: TaskSpec, c: TaskContent, signal: AbortSignal): Promise<ListenVerdict | 'error'> => {
  const g = store.settings.grammar as { verifyModel?: string };
  const settings = verifySettingsOf(store.settings.ai, g.verifyModel);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await streamChat({ settings, system: LISTEN_VERIFY_SYSTEM, messages: [{ role: 'user', content: buildListenVerifyPrompt(spec, c) }], signal, temperature: VERIFY_TEMPERATURE, maxTokens: 4000 });
      const v = parseListenVerify(text, c);
      if (v) return v;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      if (isFinalError(e)) break;
    }
  }
  return 'error';
};

/** 出一个任务：最多 3 轮“写稿 → 程序检查 → 审题”；3 轮都有分歧时用问题最少的一版，分歧题两个答案都给分 */
const writeTask = async (runId: string, i: number, signal: AbortSignal, avoidNames: () => string[]) => {
  const r = run!;
  const spec = specOf(r, r.tasks[i].id);
  let plan = r.tasks[i].plan;
  let best: { c: TaskContent; v: ListenVerdict } | null = null;
  const reject = (code: ListenReject, note: string) =>
    patchTask(runId, i, (t) => ({ rejected: { ...t.rejected, [code]: (t.rejected[code] || 0) + 1 }, note: `${LISTEN_REJECT_LABEL[code]}：${note}，重新生成中…` }));
  const verify = (store.settings.grammar as { verify?: boolean }).verify !== false;
  for (let round = 0; round < ROUNDS; round++) {
    patchTask(runId, i, { status: 'writing', progress: 0 });
    const expect = (spec.play === 'each' ? spec.words[1] * spec.segments : spec.words[1]) * 14 + spec.questions * 260;
    let text: string;
    try {
      text = await genGate(() =>
        streamChat({
          settings: store.settings.ai,
          system: LISTEN_SYSTEM,
          messages: [{ role: 'user', content: buildListenPrompt(spec, plan, { avoidNames: avoidNames() }) }],
          signal,
          temperature: GEN_TEMPERATURE,
          maxTokens: 12000,
          onProgress: (n) => patchTask(runId, i, { progress: Math.min(0.95, n / expect) }),
          onRetry: (n, wait, why) => patchTask(runId, i, { note: `第 ${n} 次请求${why}，${Math.round(wait / 1000)} 秒后重试…` }),
        }),
      );
    } catch (e) {
      // 前几轮出过能用的：用它，不整个作废
      if ((e as Error)?.name === 'AbortError' || !best) throw e;
      break;
    }
    let c: TaskContent;
    try {
      c = normalizeTask(taskObject(text), spec, plan, `${spec.id}-`);
    } catch (e) {
      if (!(e instanceof TaskInvalid)) throw e;
      reject(e.code, e.message);
      plan = planTask(spec, r.accent);
      continue;
    }
    if (!verify) return { c, unverified: false };
    patchTask(runId, i, { status: 'checking', progress: 1, note: '' });
    const v = await verifyOnce(spec, c, signal);
    if (v === 'error') return { c, unverified: true };
    const natural = v.natural != null && v.natural < 3;
    if (!v.problems.length && !natural) return { c, unverified: false };
    if (!best || v.problems.length < best.v.problems.length) best = { c, v };
    reject('verify', natural ? '录音稿不够地道' : `${v.problems.length} 题复核有分歧`);
    plan = planTask(spec, r.accent);
  }
  if (!best) throw new Error('多次生成均不合格');
  // 兜底：审题给出另一个答案的两个都给分，没给出的标“审题存疑”
  const qs = best.c.qs.map((q, k) => {
    const p = best!.v.problems.find((x) => x.q === k);
    if (!p) return q;
    return p.alt != null ? { ...q, alt: p.alt } : { ...q, unsure: true };
  });
  return { c: { ...best.c, qs }, unverified: false };
};

const cast = voiceCaster();

/** 合成一个任务里还没好的段 */
const voiceTask = async (runId: string, i: number, signal: AbortSignal) => {
  const t = run!.tasks[i];
  const spec = specOf(run!, t.id);
  const c = t.content!;
  let voices = t.voices;
  if (!Object.keys(voices).length) {
    const per = cast(c.segments);
    voices = Object.fromEntries(c.segments.map((s, k) => [s.id, per[k]]));
    patchTask(runId, i, { voices });
    if (t.bankId) bank.setVoices(t.bankId, voices);
  }
  patchTask(runId, i, { status: 'voicing', note: '' });
  const todo = c.segments.filter((s) => run?.tasks[i]?.clips[s.id]?.status !== 'done');
  let failed = 0;
  await Promise.all(
    todo.map((seg) =>
      ttsGate(async () => {
        if (signal.aborted || !run || run.id !== runId) return;
        patchTask(runId, i, (x) => ({ clips: { ...x.clips, [seg.id]: { status: 'busy' } } }));
        try {
          const a = await synthesize(effectiveTts(store.settings.tts, store.settings.ai), ttsRequestFor(spec, seg, voices[seg.id]), {
            onFormat: rememberTtsFormat,
            signal,
            onRetry: () => patchTask(runId, i, (x) => ({ resynth: x.resynth + 1 })),
          });
          await saveClip(runId, seg.id, { wav: a.wav, seconds: a.seconds });
          const bid = run?.id === runId ? run.tasks[i]?.bankId : undefined;
          if (bid) void bank.putClip(bid, seg.id, { wav: a.wav, seconds: a.seconds });
          patchTask(runId, i, (x) => ({ clips: { ...x.clips, [seg.id]: { status: 'done', seconds: a.seconds } } }));
        } catch (e) {
          if ((e as Error)?.name === 'AbortError') throw e;
          failed++;
          patchTask(runId, i, (x) => ({ clips: { ...x.clips, [seg.id]: { status: 'error' } }, note: `语音合成失败：${(e as Error).message}` }));
        }
      }),
    ),
  );
  if (!run || run.id !== runId) return;
  patchTask(runId, i, failed ? { status: 'error' } : { status: 'ready', note: '' });
};

/** 新出的一部分存进题库（录音合成好一段存一段） */
const archiveTask = (r: ListenRun, i: number, c: TaskContent, unverified: boolean) => {
  const t = r.tasks[i];
  const verifyOn = (store.settings.grammar as { verify?: boolean }).verify !== false;
  const g = store.settings.grammar as { verifyModel?: string };
  const model = store.settings.ai.model;
  const verifier = verifyOn ? verifySettingsOf(store.settings.ai, g.verifyModel).model : undefined;
  const e = bank.addListen({
    id: `l:${newId()}`,
    model,
    ...(verifier && verifier !== model ? { verifier } : {}),
    tts: store.settings.tts.model,
    source: 'ai',
    review: reviewOfQs(c.qs, unverified, verifyOn),
    level: r.level,
    task: t.id,
    accent: c.segments.every((s) => s.variety === 'es-ES') ? 'es' : 'mix',
    content: c,
    runs: [r.id],
  });
  return e.id;
};

/** 从题库取的一部分：把存着的录音放回这套卷子的录音里，缺的再合成 */
const restoreClips = async (runId: string, i: number) => {
  const t = run?.tasks[i];
  if (!t?.bankId || !t.content) return;
  for (const seg of t.content.segments) {
    if (run?.id !== runId || run.tasks[i].clips[seg.id]?.status === 'done') continue;
    const c = await bank.getClip(t.bankId, seg.id).catch(() => undefined);
    if (!c) continue;
    await saveClip(runId, seg.id, c);
    patchTask(runId, i, (x) => ({ clips: { ...x.clips, [seg.id]: { status: 'done', seconds: c.seconds } } }));
  }
};

const runTask = async (runId: string, i: number, signal: AbortSignal) => {
  try {
    if (!run!.tasks[i].content) {
      const names = () => run?.tasks.flatMap((t) => t.content?.segments.flatMap((s) => s.speakers.map((p) => p.name)) || []) || [];
      const { c, unverified } = await writeTask(runId, i, signal, names);
      if (run?.id !== runId) return;
      const bankId = archiveTask(run, i, c, unverified);
      patchTask(runId, i, { content: c, unverified, bankId, progress: 1, clips: Object.fromEntries(c.segments.map((s) => [s.id, { status: 'pending' }])) });
    } else await restoreClips(runId, i);
    const t = run?.id === runId ? run.tasks[i] : null;
    if (t && Object.values(t.clips).every((c) => c.status === 'done')) return patchTask(runId, i, { status: 'ready', note: '' });
    await voiceTask(runId, i, signal);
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
  const id = run.id;
  run.tasks.forEach((t, i) => {
    if (t.status === 'ready' || t.status === 'error') return;
    void runTask(id, i, ctrl.signal);
  });
};

// ------------------------------------------------------------------ 对外

/** 按出题方式，每个部分从题库挑一条（没有就是 AI 现出；“从题库挑”时没有的部分不出） */
export const planListen = (o: { level: ListenLevel; accent: Accent; only?: string[]; source?: SourcePref }) => {
  const src = o.source ?? DEFAULT_SOURCE;
  const accent = o.level === 'A2' ? 'es' : o.accent;
  const specs = TASKS[o.level].filter((t) => !o.only?.length || o.only.includes(t.id));
  const picks = new Map<string, ListenEntry>();
  if (src.mode !== 'ai') {
    for (const spec of specs) {
      const hit = ranked(bank.listenPool({ level: o.level, task: spec.id, accent }, src.scope))[0];
      if (hit) picks.set(spec.id, hit);
    }
  }
  const used = src.mode === 'bank' ? specs.filter((s) => picks.has(s.id)) : specs;
  /** 要不要调 AI / 语音接口：有部分要现出，或者题库里的录音不全 */
  const needAi = used.some((s) => !picks.has(s.id));
  const needTts = needAi || used.some((s) => {
    const e = picks.get(s.id)!;
    return e.content.segments.some((g) => !(g.id in e.audio));
  });
  return { specs: used, picks, accent, needAi, needTts, all: specs };
};

export const startListen = (opts: { level: ListenLevel; mode: ListenMode; accent: Accent; only?: string[]; source?: SourcePref; entries?: ListenEntry[] }): ListenRun => {
  controller?.abort();
  const plan = opts.entries ? null : planListen(opts);
  const accent = plan ? plan.accent : opts.level === 'A2' ? 'es' : opts.accent;
  const specs = plan ? plan.specs : TASKS[opts.level].filter((t) => opts.entries!.some((e) => e.task === t.id));
  const picks = plan ? plan.picks : new Map(opts.entries!.map((e) => [e.task, e]));
  run = {
    id: newId(),
    level: opts.level,
    mode: opts.mode,
    accent,
    tasks: specs.map((spec) => {
      const e = picks.get(spec.id);
      const base: TaskState = { id: spec.id, status: 'queued', plan: planTask(spec, accent), content: null, progress: 0, clips: {}, voices: {}, rejected: {}, resynth: 0, note: '' };
      if (!e) return base;
      return { ...base, content: e.content, voices: e.voices || {}, bankId: e.id, progress: 1, clips: Object.fromEntries(e.content.segments.map((g) => [g.id, { status: 'pending' as const }])) };
    }),
    answers: {},
    startedAt: Date.now(),
    finished: [],
    current: 0,
  };
  emit();
  resume();
  return run;
};

/** 打开听力页时调用一次：读回做到一半的卷子，没出完的接着出 */
export const loadListen = async () => {
  loading ??= (async () => {
    const saved = await idbGet<ListenRun>('runs', 'current');
    if (saved && !run) {
      run = saved;
      emit();
      resume();
    }
  })().catch(() => {});
  await loading;
  return run;
};

export const retryTask = (i: number) => {
  if (!run) return;
  const t = run.tasks[i];
  const failedAudio = t.content && Object.values(t.clips).some((c) => c.status === 'error');
  patchTask(run.id, i, failedAudio ? { status: 'voicing', note: '' } : { status: 'queued', content: null, clips: {}, voices: {}, progress: 0, note: '', bankId: undefined, plan: planTask(specOf(run, t.id), run.accent) });
  if (!controller || controller.signal.aborted) controller = new AbortController();
  void runTask(run.id, i, controller.signal);
};

/** 考试中某段录音放不出来：只重新合成这一段，题目照常显示 */
export const resynthSeg = async (i: number, segId: string): Promise<string> => {
  const id = run?.id;
  const t = run?.tasks[i];
  const seg = t?.content?.segments.find((s) => s.id === segId);
  if (!run || !id || !t || !seg) return '找不到这段录音';
  try {
    const a = await synthesize(effectiveTts(store.settings.tts, store.settings.ai), ttsRequestFor(specOf(run, t.id), seg, t.voices[segId]), { onFormat: rememberTtsFormat });
    await saveClip(id, segId, { wav: a.wav, seconds: a.seconds });
    if (t.bankId) void bank.putClip(t.bankId, segId, { wav: a.wav, seconds: a.seconds });
    const k = `${id}/${segId}`;
    void urls.get(k)?.then((u) => u && URL.revokeObjectURL(u.url));
    urls.delete(k);
    patchTask(id, i, (x) => ({ clips: { ...x.clips, [segId]: { status: 'done', seconds: a.seconds } } }));
    return '';
  } catch (e) {
    return (e as Error).message || '语音合成失败';
  }
};

export const setListenAnswer = (key: string, value: number | null) => {
  if (!run) return;
  const answers = { ...run.answers };
  if (value == null) delete answers[key];
  else answers[key] = value;
  patch({ answers });
};
export const setCurrentTask = (i: number) => run && patch({ current: i });
export const markFinished = (taskId: string) => run && !run.finished.includes(taskId) && patch({ finished: [...run.finished, taskId] });

export const discardListen = async () => {
  controller?.abort();
  controller = null;
  const id = run?.id;
  run = null;
  emit();
  if (id) await pruneAudio(listenSessions().slice(0, KEEP_AUDIO).map((s) => s.id), savedClipKeys());
};

/** 保留最近几套的音频（复盘重听） */
const KEEP_AUDIO = 5;
export const listenSessions = (level?: ListenLevel) => store.sessions.filter((s) => s.listen && (!level || s.listen.level === level)).sort((a, b) => b.t - a.t);

export const answeredCount = (r: ListenRun) => Object.keys(r.answers).length;

/** 交卷：判分、存成绩。返回记录 id。 */
export const submitListen = async (): Promise<string | null> => {
  if (!run) return null;
  controller?.abort();
  const r = run;
  const result: ListenResult = gradeListen({
    level: r.level,
    mode: r.mode,
    accent: r.accent,
    tasks: r.tasks.map((t) => ({ id: t.id, content: t.status === 'ready' ? t.content : null })),
    answers: r.answers,
    gen: {
      rejected: r.tasks.reduce((n, t) => n + Object.values(t.rejected).reduce((a, b) => a + (b || 0), 0), 0),
      resynth: r.tasks.reduce((n, t) => n + t.resynth, 0),
      clips: r.tasks.reduce((n, t) => n + Object.values(t.clips).filter((c) => c.status === 'done').length, 0),
    },
  });
  const only = r.tasks.length < TASKS[r.level].length;
  const rec: Session = {
    id: r.id,
    t: Date.now(),
    kind: 'listen',
    title: `DELE ${r.level} 听力${only ? ` · ${r.tasks.map((t) => specOf(r, t.id).no).join(' ')}` : ''}`,
    subtitle: `${result.right} / ${result.total} 题`,
    total: result.total,
    right: result.right,
    accent: 0,
    durationMs: Date.now() - r.startedAt,
    bestStreak: 0,
    items: result.qs.map((q) => ({ prompt: q.stem || `第 ${q.no} 题`, answer: q.choices[q.answer] || '', user: q.user == null ? '' : q.choices[q.user] || '', verdict: q.right ? 'right' : 'wrong', tag: specOf(r, q.taskId).no })),
    compareKey: `listen:${r.level}${only ? `:${r.tasks.map((t) => t.id).join(',')}` : ''}`,
    listen: result,
  };
  const now = Date.now();
  r.tasks.forEach((t) => {
    const tr = result.tasks.find((x) => x.id === t.id);
    if (!t.bankId || !tr) return;
    tr.bankId = t.bankId;
    bank.record(t.bankId, { t: now, right: tr.right, total: tr.total, run: r.id });
    bank.addRun(t.bankId, r.id);
  });
  store.addSession(rec);
  saveListenWrong(rec);
  run = null;
  emit();
  await saver.save();
  await pruneAudio(listenSessions().slice(0, KEEP_AUDIO).map((s) => s.id), savedClipKeys());
  return rec.id;
};

// ------------------------------------------------------------------ 音频

const urls = new Map<string, Promise<{ url: string; seconds: number } | null>>();
/** 某段音频的播放地址（缓存）；音频已被清理时返回 null */
export const clipUrl = (runId: string, segId: string) => {
  const k = `${runId}/${segId}`;
  if (!urls.has(k)) {
    urls.set(
      k,
      loadClip(runId, segId)
        .then((c) => c || bank.clipForRun(runId, segId))
        .then((c) => (c ? playableOf(c) : null))
        .then((p) => (p ? { url: URL.createObjectURL(new Blob([p.data as BlobPart], { type: p.type })), seconds: p.seconds } : null)),
    );
  }
  return urls.get(k)!;
};

export { qKey };
