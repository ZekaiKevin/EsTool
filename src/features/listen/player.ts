// 听力播放状态机：读题 → 第 1 遍 → 停顿 → 第 2 遍 → 作答 → 下一段。
// 一个 <audio> 元素反复用（第一次在用户点击里解锁，Safari 之后才允许自动接着放）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { TIMING, type PlayMode } from '../../lib/listen/model';
import { clipUrl } from './run';

export type Phase = 'idle' | 'read' | 'play1' | 'pause' | 'play2' | 'answer' | 'done';
export const PHASES: Exclude<Phase, 'idle' | 'done'>[] = ['read', 'play1', 'pause', 'play2', 'answer'];
export const PHASE_NAME: Record<Phase, string> = { idle: '准备', read: '读题', play1: '第 1 遍', pause: '停顿', play2: '第 2 遍', answer: '作答', done: '已放完' };

let el: HTMLAudioElement | null = null;
const audio = () => (el ??= typeof Audio !== 'undefined' ? new Audio() : null);
// 0.1 秒静音：在点击里先放一下，解锁后面的自动播放
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
export const unlockAudio = () => {
  const a = audio();
  if (!a) return;
  try {
    a.src = SILENT;
    void a.play().catch(() => {});
  } catch {
    /* ignore */
  }
};
export const stopAudio = () => {
  try {
    el?.pause();
  } catch {
    /* ignore */
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 自动化测试（地址带 ?e2e）时把读题、停顿、作答的等待缩短到几十分之一 */
export const TIME_SCALE = typeof location !== 'undefined' && /[?&]e2e\b/.test(location.search) ? 0.02 : 1;

/** 放一个音频，放完（或被打断、出错）返回 */
/** 放一段；false = 录音坏了（解码失败）放不出来 */
export const playOne = (url: string, rate: () => number, alive: () => boolean) => {
  const a = audio();
  if (!a) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const done = (ok = true) => {
      a.onended = null;
      a.onerror = null;
      clearInterval(watch);
      resolve(ok);
    };
    a.onended = () => done();
    a.onerror = () => done(!alive());
    // 被打断（token 变了）也要结束等待
    const watch = setInterval(() => {
      if (!alive()) {
        a.pause();
        done();
      }
    }, 120);
    a.src = url;
    a.playbackRate = rate();
    void a.play().catch((x: Error) => done(x?.name !== 'NotSupportedError'));
  });
};
/** 播放中改速度 */
export const setRate = (r: number) => {
  if (el) el.playbackRate = r;
};

/** 依次放一组段落；token 变了（重听、跳过、离开）就停 */
const playClips = async (runId: string, segIds: string[], rate: () => number, alive: () => boolean) => {
  const a = audio();
  if (!a) return;
  for (let i = 0; i < segIds.length; i++) {
    if (!alive()) return;
    const clip = await clipUrl(runId, segIds[i]);
    if (!clip || !alive()) continue;
    await new Promise<void>((resolve) => {
      const done = () => {
        a.onended = null;
        a.onerror = null;
        clearInterval(watch);
        resolve();
      };
      a.onended = done;
      a.onerror = done;
      // 被打断（token 变了）也要结束等待
      const watch = setInterval(() => {
        if (!alive()) {
          a.pause();
          done();
        }
      }, 120);
      a.src = clip.url;
      a.playbackRate = rate();
      void a.play().catch(done);
    });
    if (i < segIds.length - 1) await sleep(700);
  }
};

export interface PlayerState {
  unit: number;
  phase: Phase;
  /** 当前阶段开始时刻 / 时长（秒），用来画进度和倒计时 */
  t0: number;
  dur: number;
}

/** units：每一项是要连着放的段 id；seconds：段 id → 时长 */
export const usePlayer = (opts: { runId: string; units: string[][]; seconds: Record<string, number>; play: PlayMode; onDone: () => void }) => {
  const [st, setSt] = useState<PlayerState>({ unit: 0, phase: 'idle', t0: 0, dur: 0 });
  const [slow, setSlow] = useState(false);
  const [, setTick] = useState(0);
  const token = useRef(0);
  const slowRef = useRef(slow);
  slowRef.current = slow;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const timing = TIMING[opts.play];

  const unitSeconds = useCallback((u: number) => {
    const o = optsRef.current;
    const ids = o.units[u] || [];
    return ids.reduce((n, id) => n + (o.seconds[id] || 0), 0) / (slowRef.current ? 0.85 : 1) + Math.max(0, ids.length - 1) * 0.7;
  }, []);

  const go = useCallback(
    (unit: number, phase: Phase) => {
      const my = ++token.current;
      const alive = () => token.current === my;
      const o = optsRef.current;
      if (phase === 'play1' || phase === 'play2') {
        setSt({ unit, phase, t0: performance.now(), dur: unitSeconds(unit) });
        void playClips(o.runId, o.units[unit] || [], () => (slowRef.current ? 0.85 : 1), alive).then(() => {
          if (alive()) go(unit, phase === 'play1' ? 'pause' : 'answer');
        });
        return;
      }
      if (phase === 'read' || phase === 'pause' || phase === 'answer') {
        const secs = timing[phase];
        setSt({ unit, phase, t0: performance.now(), dur: secs * TIME_SCALE });
        setTimeout(() => {
          if (!alive()) return;
          if (phase === 'read') go(unit, 'play1');
          else if (phase === 'pause') go(unit, 'play2');
          else if (unit + 1 < o.units.length) go(unit + 1, 'read');
          else go(unit, 'done');
        }, secs * 1000 * TIME_SCALE);
        return;
      }
      stopAudio();
      setSt({ unit, phase, t0: performance.now(), dur: 0 });
      if (phase === 'done') o.onDone();
    },
    [timing, unitSeconds],
  );

  // 倒计时刷新
  useEffect(() => {
    if (st.phase === 'idle' || st.phase === 'done') return;
    const t = setInterval(() => setTick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [st.phase]);

  // 离开页面：停
  useEffect(
    () => () => {
      token.current++;
      stopAudio();
    },
    [],
  );

  // 播放中切换 0.85×：当前这段立即生效
  useEffect(() => {
    if (el && (st.phase === 'play1' || st.phase === 'play2')) el.playbackRate = slow ? 0.85 : 1;
  }, [slow, st.phase]);

  const elapsed = st.dur ? Math.min(st.dur, (performance.now() - st.t0) / 1000) : 0;
  return {
    ...st,
    elapsed,
    left: Math.max(0, Math.ceil(st.dur - elapsed)),
    playing: st.phase === 'play1' || st.phase === 'play2',
    running: st.phase !== 'idle' && st.phase !== 'done',
    slow,
    setSlow,
    start: (unit = 0) => {
      unlockAudio();
      go(unit, 'read');
    },
    replay: () => go(st.unit, 'play1'),
    next: () => (st.unit + 1 < opts.units.length ? go(st.unit + 1, 'read') : go(st.unit, 'done')),
    stop: () => {
      token.current++;
      stopAudio();
      setSt((s) => ({ ...s, phase: 'idle' }));
    },
    timing,
  };
};
