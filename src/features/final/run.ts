// 期末听力的一次作答：选套 → 补合成缺的录音（存回题库）→ 按部分作答 → 交卷。
// 进行中的卷子存在 xiyu-listen 的 runs（键 final），刷新后能接着做；录音都在题库里。
// 交卷后听译交给 AI 批改（没配 AI 就自评），批完写回成绩记录。
import { useSyncExternalStore } from 'react';
import { explainAiError, streamChat } from '../../lib/ai/client';
import { JsonObjectStream, splitThinking } from '../../lib/ai/questions';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { newId } from '../../app/session';
import { effectiveTts, pcmToWav, synthesize, type TtsFormat } from '../../lib/tts/gemini';
import { canPlayOgg } from '../../lib/audio/opus';
import { bank } from '../../lib/bank/store';
import type { FinalEntry } from '../../lib/bank/model';
import { idbDelete, idbGet, idbPut } from '../../lib/listen/storage';
import { clipsOf, finalTtsRequest, partSpec, type FinalMode, type FinalPart } from '../../lib/final/model';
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
let loaded = false;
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

export const useFinal = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => run,
  );

export const loadFinal = async () => {
  if (loaded) return run;
  loaded = true;
  const saved = await idbGet<FinalRun>('runs', KEY).catch(() => undefined);
  if (saved && !run) {
    run = saved;
    emit();
  }
  await bank.load();
  if (run) void prepare();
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
  loaded = true;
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
/** 合成进行中又有新任务（如重新合成某段）：这一轮结束后再来一轮 */
let again = false;

/** 一部分的录音是否都好了 */
export const partReady = (r: FinalRun, p: FinalPart) => {
  const e = entryOf(r);
  return !!e && clipsOf(e.content, p).every((id) => r.clips[id] === 'done');
};

const prepare = async () => {
  if (!run) return;
  if (preparing === run.id) {
    again = true;
    return;
  }
  const id = run.id;
  const e = entryOf(run);
  if (!e) return patch({ note: '题库里找不到这一套' });
  // 已经在题库里的（别的卷子刚合成的）直接算好
  const clips = { ...run.clips };
  for (const k of Object.keys(clips)) if (k in e.audio) clips[k] = 'done';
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
          const a = await synthesize(tts, finalTtsRequest(e.content, clip), {
            signal,
            onFormat: (f: TtsFormat) => store.updateSettings({ tts: { detected: f } }),
          });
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
  if (again && run?.id === id) {
    again = false;
    await prepare();
  }
};
export const retryPrepare = () => void prepare();

/** 某段录音放不出来：删掉重新合成 */
export const resynthClip = async (clipId: string) => {
  if (!run) return;
  const e = entryOf(run);
  if (!e) return;
  patch({ clips: { ...run.clips, [clipId]: 'pending' }, note: '' });
  await bank.dropClip(e.id, clipId);
  const k = `${e.id}/${clipId}`;
  const old = urls.get(k);
  urls.delete(k);
  void old?.then((c) => c && URL.revokeObjectURL(c.url));
  await prepare();
};

const oggToWav = async (ogg: Uint8Array): Promise<Uint8Array | undefined> => {
  const AC = typeof window !== 'undefined' ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;
  if (!AC) return undefined;
  const ctx = new AC();
  try {
    const buf = await ctx.decodeAudioData(ogg.slice().buffer);
    const ch = buf.getChannelData(0);
    const pcm = new Uint8Array(ch.length * 2);
    const v = new DataView(pcm.buffer);
    for (let i = 0; i < ch.length; i++) v.setInt16(i * 2, Math.max(-1, Math.min(1, ch[i])) * 0x7fff, true);
    return pcmToWav(pcm, buf.sampleRate);
  } catch {
    return undefined;
  } finally {
    void ctx.close().catch(() => {});
  }
};

// 录音地址：按题库条目 + 段缓存
const urls = new Map<string, Promise<{ url: string; seconds: number } | null>>();
export const finalClipUrl = (entryId: string, clipId: string) => {
  const k = `${entryId}/${clipId}`;
  if (!urls.has(k)) {
    urls.set(
      k,
      bank.getClip(entryId, clipId).then(async (c) => {
        let data: Uint8Array | undefined = c?.ogg || c?.wav;
        let type = c?.ogg ? 'audio/ogg' : 'audio/wav';
        // 别的浏览器存的 Ogg，这个浏览器放不了：本地解码成 WAV
        if (c?.ogg && !canPlayOgg()) {
          data = (await oggToWav(c.ogg)) ?? c.wav;
          type = 'audio/wav';
        }
        if (!c || !data) {
          urls.delete(k);
          return null;
        }
        return { url: URL.createObjectURL(new Blob([data as BlobPart], { type })), seconds: c.seconds };
      }),
    );
  }
  return urls.get(k)!;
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
