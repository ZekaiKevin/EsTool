// 期末听力的播放流程：一串“步骤”（放录音 / 等几秒），按部分拼出来。
//   听力理解：每段 读题 → 第 1 遍 → 停顿 → 第 2 遍 → 作答
//   听译：每句 第 1 遍 → 停顿 → 第 2 遍 → 书写
//   听写：通读 → 逐段（朗读 → 书写）→ 再通读
import { useCallback, useEffect, useRef, useState } from 'react';
import { TIME_SCALE, playOne, setRate, stopAudio, unlockAudio, type PlayError } from '../listen/player';
import { DC_FULL, clipsOf, dcClip, tyClip, type FinalContent, type FinalMode, type FinalPart } from '../../lib/final/model';
import { finalClipUrl } from './run';

export type SeqPhase = 'idle' | 'read' | 'play1' | 'pause' | 'play2' | 'answer' | 'play' | 'write' | 'done';
export interface Step {
  unit: number;
  phase: Exclude<SeqPhase, 'idle' | 'done'>;
  clips?: string[];
  secs?: number;
}
export const PHASE_LABEL: Record<SeqPhase, string> = { idle: '准备', read: '读题', play1: '第 1 遍', pause: '停顿', play2: '第 2 遍', answer: '作答', play: '朗读', write: '书写', done: '已放完' };

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** 逐段听写每段留的书写时间（秒） */
export const writeSecs = (w: string) => Math.max(5, Math.round(3 + words(w) * 1.3));

export const stepsOf = (c: FinalContent, part: FinalPart, mode: FinalMode): Step[] => {
  const out: Step[] = [];
  if (part === 'mc') {
    c.mc.segments.forEach((s, u) => {
      out.push({ unit: u, phase: 'read', secs: mode === 'exam' ? 30 : 15 }, { unit: u, phase: 'play1', clips: [s.id] }, { unit: u, phase: 'pause', secs: 10 }, { unit: u, phase: 'play2', clips: [s.id] }, { unit: u, phase: 'answer', secs: 15 });
    });
  } else if (part === 'ty') {
    c.ty.forEach((t, u) => {
      out.push({ unit: u, phase: 'play1', clips: [tyClip(t.n)] }, { unit: u, phase: 'pause', secs: 5 }, { unit: u, phase: 'play2', clips: [tyClip(t.n)] }, { unit: u, phase: 'write', secs: 40 });
    });
  } else {
    out.push({ unit: 0, phase: 'play', clips: [DC_FULL] }, { unit: 0, phase: 'pause', secs: 5 });
    c.dc.chunks.forEach((ch, k) => out.push({ unit: k + 1, phase: 'play', clips: [dcClip(k)] }, { unit: k + 1, phase: 'write', secs: writeSecs(ch.words) }));
    out.push({ unit: c.dc.chunks.length + 1, phase: 'play', clips: [DC_FULL] }, { unit: c.dc.chunks.length + 1, phase: 'write', secs: 30 });
  }
  return out;
};
export const unitsOf = (c: FinalContent, part: FinalPart) => (part === 'mc' ? c.mc.segments.length : part === 'ty' ? c.ty.length : c.dc.chunks.length + 2);
export { clipsOf };

interface St {
  i: number;
  phase: SeqPhase;
  t0: number;
  dur: number;
  paused: boolean;
}

export const useSequence = (o: { entryId: string; steps: Step[]; seconds: Record<string, number>; onDone: () => void; onClipError?: (clipId: string, why: PlayError) => void }) => {
  const [st, setSt] = useState<St>({ i: 0, phase: 'idle', t0: 0, dur: 0, paused: false });
  const [slow, setSlow] = useState(false);
  const [, setTick] = useState(0);
  const token = useRef(0);
  const slowRef = useRef(slow);
  slowRef.current = slow;
  const optsRef = useRef(o);
  optsRef.current = o;

  const go = useCallback((i: number) => {
    const my = ++token.current;
    const alive = () => token.current === my;
    const { steps, seconds, entryId } = optsRef.current;
    const step = steps[i];
    if (!step) {
      stopAudio();
      setSt({ i: Math.max(0, steps.length - 1), phase: 'done', t0: performance.now(), dur: 0, paused: false });
      optsRef.current.onDone();
      return;
    }
    const rate = () => (slowRef.current ? 0.85 : 1);
    if (step.clips) {
      const dur = step.clips.reduce((n, id) => n + (seconds[id] || 0), 0) / rate();
      setSt({ i, phase: step.phase, t0: performance.now(), dur, paused: false });
      void (async () => {
        for (const id of step.clips!) {
          if (!alive()) return;
          const c = await finalClipUrl(entryId, id);
          if (!alive()) return;
          const why = c ? await playOne(c.url, rate, alive) : 'missing';
          if (!alive()) return;
          if (why) {
            // 录音缺了或放不出来：停在这一步，等重新合成后从这里继续
            token.current++;
            stopAudio();
            setSt((s) => ({ ...s, paused: true }));
            optsRef.current.onClipError?.(id, why);
            return;
          }
        }
        if (alive()) go(i + 1);
      })();
      return;
    }
    const secs = (step.secs || 0) * TIME_SCALE;
    setSt({ i, phase: step.phase, t0: performance.now(), dur: secs, paused: false });
    setTimeout(() => alive() && go(i + 1), secs * 1000);
  }, []);

  useEffect(() => {
    if (st.phase === 'idle' || st.phase === 'done' || st.paused) return;
    const t = setInterval(() => setTick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [st.phase, st.paused]);

  useEffect(
    () => () => {
      token.current++;
      stopAudio();
    },
    [],
  );

  useEffect(() => {
    if (st.phase === 'play' || st.phase === 'play1' || st.phase === 'play2') setRate(slow ? 0.85 : 1);
  }, [slow, st.phase]);

  const steps = o.steps;
  const cur = steps[st.i];
  const unit = cur?.unit ?? 0;
  const firstOf = (u: number) => steps.findIndex((s) => s.unit === u);
  const elapsed = st.dur && !st.paused ? Math.min(st.dur, (performance.now() - st.t0) / 1000) : 0;
  const playing = !st.paused && (st.phase === 'play' || st.phase === 'play1' || st.phase === 'play2');
  return {
    ...st,
    unit,
    elapsed,
    left: Math.max(0, Math.ceil(st.dur - elapsed)),
    playing,
    running: st.phase !== 'idle' && st.phase !== 'done',
    slow,
    setSlow,
    start: (i = 0) => {
      unlockAudio();
      go(i);
    },
    /** 从这段（这句）开头重放 */
    replay: () => go(Math.max(0, firstOf(unit))),
    jump: (u: number) => {
      const k = firstOf(u);
      if (k >= 0) go(k);
    },
    next: () => {
      const k = steps.findIndex((s) => s.unit > unit);
      go(k >= 0 ? k : steps.length);
    },
    pause: () => {
      token.current++;
      stopAudio();
      setSt((s) => ({ ...s, paused: true }));
    },
    resume: () => {
      unlockAudio();
      go(st.i);
    },
    stop: () => {
      token.current++;
      stopAudio();
      setSt((s) => ({ ...s, phase: 'idle', paused: false }));
    },
  };
};
