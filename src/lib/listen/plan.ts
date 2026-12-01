// 听力：出题前由程序指派话题和口音；出好后给每段分配声线、拼 TTS 请求。
import { VOICES, type TtsRequest } from '../tts/gemini';
import { VARIETY_VOICE, type Accent, type Segment, type TaskSpec, type Variety } from './model';
import type { TaskPlan } from './parse';

type Rand = () => number;
const shuffle = <T>(xs: T[], rand: Rand): T[] => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const LATAM: Variety[] = ['es-MX', 'es-AR', 'es-CO'];

/**
 * 话题：each 的任务每段一个、互不重复；whole 的任务（一段独白 / 一档节目 / 一场对话）整篇一个话题，
 * B1 T3 新闻例外——每条新闻一个话题。bank 的 B1 T4 是“同一话题的经历”：整组一个共同话题。
 * 口音：A2 和“只用西班牙”全是西班牙；拉美混合时 each 的任务每段轮换（约一半西班牙），
 * whole 的任务同一个人从头说到尾，整篇一个口音。
 */
export const planTask = (spec: TaskSpec, accent: Accent, rand: Rand = Math.random): TaskPlan => {
  const pool = shuffle(spec.topics, rand);
  const perSegment = spec.play === 'each' || spec.id === 'B1-T3';
  const theme = spec.id === 'B1-T4' ? pool[0] : undefined;
  const topics = theme ? [] : perSegment ? Array.from({ length: spec.segments }, (_, i) => pool[i % pool.length]) : [pool[0]];
  let varieties: Variety[];
  if (spec.level === 'A2' || accent === 'es') varieties = Array(spec.segments).fill('es-ES');
  else if (spec.play === 'whole') {
    const v = rand() < 0.4 ? 'es-ES' : LATAM[Math.floor(rand() * LATAM.length)];
    varieties = Array(spec.segments).fill(v);
  } else {
    const latam = shuffle(LATAM, rand);
    const marks = shuffle(Array.from({ length: spec.segments }, (_, i) => i % 2 === 0), rand);
    let k = 0;
    varieties = marks.map((es) => (es ? 'es-ES' : latam[k++ % latam.length]));
  }
  return theme ? { topics, varieties, theme } : { topics, varieties };
};

/** 一套卷子里轮换声线：同一个任务里同名的人用同一个声音，相邻两段尽量换声音 */
export const voiceCaster = (rand: Rand = Math.random) => {
  const pools = { m: shuffle(VOICES.male, rand), f: shuffle(VOICES.female, rand) };
  const next = { m: 0, f: 0 };
  return (taskSegments: Segment[]): Record<string, string>[] => {
    const byName = new Map<string, string>();
    return taskSegments.map((seg) => {
      const out: Record<string, string> = {};
      for (const sp of seg.speakers) {
        let v = byName.get(sp.name);
        if (!v) {
          const pool = pools[sp.gender];
          v = pool[next[sp.gender]++ % pool.length];
          // 两人同性别时别撞同一个声音
          if (Object.values(out).includes(v)) v = pool[next[sp.gender]++ % pool.length];
          byName.set(sp.name, v);
        }
        out[sp.name] = v;
      }
      return out;
    });
  };
};

/** 一段音频的 TTS 请求：单人直接给声线；两人用 S1 / S2 代号（名字可能带重音，接口只要求和配置对得上） */
export const ttsRequestFor = (spec: TaskSpec, seg: Segment, voices: Record<string, string>): TtsRequest => {
  const pace = spec.slow ? 'speaking slowly and clearly, relaxed pace' : 'natural conversational pace';
  const style = `${spec.voiceStyle}, ${pace}, ${VARIETY_VOICE[seg.variety]} accent`;
  if (seg.speakers.length < 2) return { voice: voices[seg.speakers[0]?.name] || VOICES.female[0], turns: seg.turns.map((t) => ({ text: t.text, style })) };
  const code = new Map(seg.speakers.map((sp, i) => [sp.name, `S${i + 1}`]));
  const voice: Record<string, string> = {};
  seg.speakers.forEach((sp) => (voice[code.get(sp.name)!] = voices[sp.name]));
  return { voice, turns: seg.turns.map((t) => ({ speaker: code.get(t.s) || 'S1', text: t.text, style })) };
};
