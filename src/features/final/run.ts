// 期末听力的一次作答：选套 → 补合成缺的录音（存回题库）→ 按部分作答 → 交卷。
// 进行中的卷子存在 xiyu-listen 的 runs（键 final），刷新后能接着做；录音都在题库里。
// 交卷后听译交给 AI 批改（没配 AI 就自评），批完写回成绩记录。
import { useSyncExternalStore } from 'react';
import { explainAiError, streamChat } from '../../lib/ai/client';
import { JsonObjectStream, splitThinking } from '../../lib/ai/questions';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { newId } from '../../app/session';
import { effectiveTts, synthesize, type TtsFormat } from '../../lib/tts/gemini';
import { TIME_SCALE } from '../listen/player';
import { bank } from '../../lib/bank/store';
import type { FinalEntry } from '../../lib/bank/model';
import { idbDelete, idbGet, idbPut } from '../../lib/listen/storage';
import { clipTooShort, clipsOf, finalTtsRequest, partSpec, type FinalMode, type FinalPart } from '../../lib/final/model';
import { gradeFinal, fmtScore, withTyScore, type FinalAnswers, type FinalResult } from '../../lib/final/grade';
import { TY_SYSTEM, buildTyPrompt, parseTy } from '../../lib/final/prompt';
import { VERIFY_TEMPERATURE, limiter } from '../grammar/engine';

export type ClipStatus = 'pending' | 'busy' | 'done' | 'error';

export interface FinalRun {
  id: string;
  entryId: string;
  set: number;
  mode: FinalMode;
  parts: FinalPart[];
  startedAt: number;
  /** 当前部分（parts 的下标） */
  part: number;
  answers: FinalAnswers;
  /** 考试：放完的部分不能再听 */
  played: FinalPart[];
  clips: Record<string, ClipStatus>;
  /** 合成失败的原因 */
  note: string;
}

const KEY = 'final';
let run: FinalRun | null = null;
/** 只读一次；同时来问的等同一次读完 */
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const save = () => {
  if (run) void idbPut('runs', KEY, run).catch(() => {});
};
const patch = (p: Partial<FinalRun>) => {
  if (!run) return;
  run = { ...run, ...p };
  emit();
  save();
};

export const getFinal = () => run;
export const useFinal = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => run,
  );

export const loadFinal = async () => {
  loading ??= (async () => {
    const saved = await idbGet<FinalRun>('runs', KEY).catch(() => undefined);
    if (saved && !run) {
      run = saved;
      emit();
    }
    await bank.load();
    if (run) void prepare();
  })().catch(() => {});
  await loading;
  return run;
};

export const entryOf = (r: Pick<FinalRun, 'entryId'>) => {
  const e = bank.get(r.entryId);
  return e?.kind === 'final' ? (e as FinalEntry) : null;
};

export const finalEntries = () => bank.list('final').sort((a, b) => a.set - b.set);

export const ttsConfigError = () => (effectiveTts(store.settings.tts, store.settings.ai).apiKey.trim() ? '' : store.settings.tts.via === 'own' ? '未填写语音 API Key' : '未配置语音接口');
const aiReady = () => {
  const ai = store.settings.ai;
  return !!(ai.baseUrl.trim() && ai.model.trim() && ai.apiKey.trim());
};

/** 这些部分还缺几段录音 */
export const missingClips = (e: FinalEntry, parts: FinalPart[]) => parts.flatMap((p) => clipsOf(e.content, p)).filter((id) => !(id in e.audio));

export const answeredOf = (r: FinalRun) => Object.keys(r.answers.mc).length + Object.values(r.answers.ty).filter((t) => t.trim()).length + (r.answers.dc.trim() ? 1 : 0);

export const startFinal = (o: { entryId: string; mode: FinalMode; parts: FinalPart[] }) => {
  const e = bank.get(o.entryId) as FinalEntry | undefined;
  if (!e || e.kind !== 'final') return;
  const parts = (['mc', 'ty', 'dc'] as FinalPart[]).filter((p) => o.parts.includes(p));
  const clips: Record<string, ClipStatus> = {};
  for (const p of parts) for (const id of clipsOf(e.content, p)) clips[id] = id in e.audio ? 'done' : 'pending';
  run = { id: newId(), entryId: e.id, set: e.set, mode: o.mode, parts, startedAt: Date.now(), part: 0, answers: { mc: {}, ty: {}, dc: '' }, played: [], clips, note: '' };
  loading ??= Promise.resolve();
  emit();
  save();
  void prepare();
};

export const discardFinal = async () => {
  controller?.abort();
  run = null;
  emit();
  await idbDelete('runs', KEY).catch(() => {});
};

// ------------------------------------------------------------------ 合成录音

let controller: AbortController | null = null;
let preparing: string | null = null;
/** 这一轮还没合成完，又有一段要重新合成：等这一轮结束再来一轮 */
let again: Promise<void> | null = null;

/** 一部分的录音是否都好了 */
export const partReady = (r: FinalRun, p: FinalPart) => {
  const e = entryOf(r);
  return !!e && clipsOf(e.content, p).every((id) => r.clips[id] === 'done');
};

const prepare = async (): Promise<void> => {
  if (!run) return;
  const id = run.id;
  if (preparing === id) return (again ??= round!.then(() => ((again = null), run?.id === id ? prepare() : undefined)));
  const job = synthAll(id);
  round = job.catch(() => {});
  return job;
};
/** 正在跑的这一轮 */
let round: Promise<void> | null = null;

const synthAll = async (id: string) => {
  if (!run) return;
  const e = entryOf(run);
  if (!e) return patch({ note: '题库里找不到这一套' });
  // 已经在题库里的（别的卷子刚合成的）直接算好；题库里没有了的（删掉重合成）重新排队
  const clips = { ...run.clips };
  for (const k of Object.keys(clips)) clips[k] = k in e.audio ? 'done' : clips[k] === 'done' ? 'pending' : clips[k];
  const todo = Object.keys(clips).filter((k) => clips[k] !== 'done');
  patch({ clips: Object.fromEntries(Object.entries(clips).map(([k, v]) => [k, v === 'busy' || v === 'error' ? 'pending' : v])), note: '' });
  if (!todo.length) return;
  const err = ttsConfigError();
  if (err) return patch({ note: err });
  preparing = id;
  controller = new AbortController();
  const signal = controller.signal;
  const tts = effectiveTts(store.settings.tts, store.settings.ai);
  const limit = limiter(2);
  let failed = '';
  // 按部分顺序合成：先做的部分先好
  await Promise.all(
    todo.map((clip) =>
      limit(async () => {
        if (run?.id !== id || failed || signal.aborted) return;
        patch({ clips: { ...run!.clips, [clip]: 'busy' } });
        try {
          const req = finalTtsRequest(e.content, clip);
          const a = await synthesize(tts, req, {
            signal,
            onFormat: (f: TtsFormat) => store.updateSettings({ tts: { detected: f } }),
          });
          // 端到端测试的模拟录音长度是固定的，不查
          if (TIME_SCALE === 1 && clipTooShort(req, a.seconds)) throw new Error(`录音过短（${a.seconds.toFixed(1)} 秒）`);
          await bank.putClip(e.id, clip, { wav: a.wav, seconds: a.seconds });
          if (run?.id === id) patch({ clips: { ...run.clips, [clip]: 'done' } });
        } catch (x) {
          if ((x as Error)?.name === 'AbortError') return;
          failed = (x as Error)?.message || '语音合成失败';
          if (run?.id === id) patch({ clips: { ...run.clips, [clip]: 'error' } });
        }
      }),
    ),
  );
  if (preparing === id) preparing = null;
  if (failed && run?.id === id) patch({ note: failed });
};
export const retryPrepare = () => void prepare();

const forgetUrls = (entryId: string, clipIds?: string[]) => {
  for (const k of [...urls.keys()]) {
    const [eid, cid] = [k.slice(0, k.lastIndexOf('/')), k.slice(k.lastIndexOf('/') + 1)];
    if (eid !== entryId || (clipIds && !clipIds.includes(cid))) continue;
    dropUrl(k);
  }
};

/** 考试中某段录音放不出来：删掉这段，重新合成 */
export const resynthClip = async (clipId: string) => {
  if (!run) return false;
  const e = entryOf(run);
  if (!e) return false;
  await bank.dropClips(e.id, [clipId]);
  forgetUrls(e.id, [clipId]);
  if (run) patch({ clips: { ...run.clips, [clipId]: 'pending' }, note: '' });
  await prepare();
  return !!run && run.clips[clipId] === 'done';
};

/** 开始页：删掉一套的全部录音，下次开始时重新合成 */
export const resynthSet = async (entryId: string) => {
  await bank.dropClips(entryId);
  forgetUrls(entryId);
};

// 录音地址：按题库条目 + 段缓存。length 是条目上记的秒数，变了说明录音换过
const urls = new Map<string, { length?: number; url: Promise<{ url: string; seconds: number } | null> }>();
const dropUrl = (k: string) => {
  void urls.get(k)?.url.then((u) => u && URL.revokeObjectURL(u.url));
  urls.delete(k);
};
export const finalClipUrl = (entryId: string, clipId: string) => {
  const k = `${entryId}/${clipId}`;
  const e = bank.get(entryId);
  const length = e?.kind === 'final' ? e.audio[clipId] : undefined;
  const hit = urls.get(k);
  if (hit && hit.length === length) return hit.url;
  dropUrl(k);
  const url = bank.getPlayableClip(entryId, clipId).then((p) => {
    if (!p) {
      urls.delete(k);
      return null;
    }
    return { url: URL.createObjectURL(new Blob([p.data as BlobPart], { type: p.type })), seconds: p.seconds };
  });
  urls.set(k, { length, url });
  return url;
};

// ------------------------------------------------------------------ 作答

export const setMc = (qi: number, v: number | null) => {
  if (!run) return;
  const mc = { ...run.answers.mc };
  if (v == null) delete mc[qi];
  else mc[qi] = v;
  patch({ answers: { ...run.answers, mc } });
};
export const setTy = (n: number, text: string) => run && patch({ answers: { ...run.answers, ty: { ...run.answers.ty, [n]: text } } });
export const setDc = (text: string) => run && patch({ answers: { ...run.answers, dc: text } });
export const markPlayed = (p: FinalPart) => run && !run.played.includes(p) && patch({ played: [...run.played, p] });
export const gotoPart = (i: number) => run && patch({ part: Math.max(0, Math.min(run.parts.length - 1, i)) });

export const finalSessions = () => store.sessions.filter((s) => s.kind === 'final' && s.final);

const titleOf = (r: FinalResult) => `期末第 ${r.set} 套 · 听力${r.parts.length < 3 ? ` · ${r.parts.map((p) => partSpec(p).name).join(' + ')}` : ''}`;
const subtitleOf = (r: FinalResult) => `${fmtScore(r.score)} / ${r.max} 分`;

/** 交卷：判分、存成绩、听译交给 AI（配了的话） */
export const submitFinal = async (): Promise<string | null> => {
  if (!run) return null;
  const r = run;
  const e = entryOf(r);
  if (!e) return null;
  controller?.abort();
  const result = gradeFinal({ entryId: e.id, set: e.set, mode: r.mode, parts: r.parts, content: e.content, answers: r.answers });
  const rec: Session = {
    id: r.id,
    t: Date.now(),
    kind: 'final',
    title: titleOf(result),
    subtitle: subtitleOf(result),
    total: result.max,
    right: result.score,
    accent: 0,
    durationMs: Date.now() - r.startedAt,
    bestStreak: 0,
    items: (result.mc?.qs || []).map((q) => ({ prompt: q.stem, answer: q.choices[q.answer] || '', user: q.user == null ? '' : q.choices[q.user] || '', verdict: q.right ? 'right' : 'wrong', tag: 'I' })),
    compareKey: `final:${e.id}:${r.parts.join(',')}`,
    final: result,
  };
  store.addSession(rec);
  bank.record(e.id, { t: Date.now(), right: result.score, total: result.max, run: r.id });
  run = null;
  emit();
  await idbDelete('runs', KEY).catch(() => {});
  if (aiReady()) void gradeTy(rec.id);
  return rec.id;
};

// ------------------------------------------------------------------ 听译批改

const grading = new Set<string>();
const gradeErr = new Map<string, string>();
const gsubs = new Set<() => void>();
let gver = 0;
const gemit = () => {
  gver++;
  gsubs.forEach((f) => f());
};
export const useTyGrading = () =>
  useSyncExternalStore(
    (f) => (gsubs.add(f), () => gsubs.delete(f)),
    () => gver,
  );
export const isGrading = (sid: string, n: number) => grading.has(`${sid}:${n}`);
export const gradeError = (sid: string, n: number) => gradeErr.get(`${sid}:${n}`) || '';
export const canAiGrade = aiReady;

const lastObject = (text: string): Record<string, unknown> | null => {
  const objs = new JsonObjectStream().push(splitThinking(text).answer.replace(/```(?:json)?/gi, ''));
  const hit = objs.filter((o) => o && typeof o === 'object' && 'score' in (o as object));
  return (hit[hit.length - 1] as Record<string, unknown>) || null;
};

const setResult = (sid: string, f: (r: FinalResult) => FinalResult) => {
  const s = store.sessions.find((x) => x.id === sid);
  if (!s?.final) return;
  const next = f(s.final);
  store.patchSession(sid, { final: next, right: next.score, subtitle: subtitleOf(next) });
};

/** 批改还没分数的听译（n 不给 = 全部） */
export const gradeTy = async (sid: string, only?: number) => {
  const s = store.sessions.find((x) => x.id === sid);
  const e = s?.final ? (bank.get(s.final.entryId) as FinalEntry | undefined) : undefined;
  if (!s?.final?.ty || !e || e.kind !== 'final') return;
  const todo = s.final.ty.filter((t) => (only == null ? t.score == null : t.n === only) && t.user);
  await Promise.all(
    todo.map(async (t) => {
      const k = `${sid}:${t.n}`;
      const spec = e.content.ty.find((x) => x.n === t.n);
      if (!spec || grading.has(k)) return;
      grading.add(k);
      gradeErr.delete(k);
      gemit();
      try {
        let got: ReturnType<typeof parseTy> = null;
        for (let attempt = 0; attempt < 2 && !got; attempt++) {
          const text = await streamChat({ settings: store.settings.ai, system: TY_SYSTEM, messages: [{ role: 'user', content: buildTyPrompt(spec, t.user) }], temperature: VERIFY_TEMPERATURE, maxTokens: 1200 });
          got = parseTy(lastObject(text));
        }
        if (!got) throw new Error('批改失败：无法解析结果');
        setResult(sid, (r) => withTyScore(r, t.n, got!.score, 'ai', got!.comment));
      } catch (x) {
        gradeErr.set(k, explainAiError(x));
      } finally {
        grading.delete(k);
        gemit();
      }
    }),
  );
};

export const selfGradeTy = (sid: string, n: number, score: number) => setResult(sid, (r) => withTyScore(r, n, score, 'self'));
