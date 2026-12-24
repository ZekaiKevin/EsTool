// 题库：出过的所有题（语法单题、语法短文、听力、阅读、翻译）和导入的期末听力、期末语法都存一份，标上出题时间、出题模型、复核状态和每次作答。
// 以后出题可以从这里挑现成的（防背答案：做对的题 7 天内不再出；做错的优先）。
// 听力、阅读按“部分”存（一段录音 / 一组文章和它的几道小题算一条），语法单题、翻译按单题存。
import type { Item, Passage } from '../ai/model';
import type { Accent, ListenLevel, TaskContent } from '../listen/model';
import type { ReadContent, ReadPaper } from '../read/model';
import type { CourseRefFrom, TransSentence } from '../translate/model';
import type { FinalContent } from '../final/model';
import { shuffle } from '../spanish/text';

export type BankKind = 'grammar' | 'passage' | 'listen' | 'read' | 'trans' | 'final' | 'fgram' | 'course';
/** ai = AI 生成；article = 真实文章（挖空 / 取句）；book = 课本原句；import = 导入的句库 */
export type BankSource = 'ai' | 'article' | 'book' | 'import';
/** pass = 复核通过；none = 没复核（关了复核或复核请求出错）；split = 复核有分歧（两个答案都给分或标了存疑） */
export type BankReview = 'pass' | 'none' | 'split';

export interface BankAttempt {
  t: number;
  /** 答对的小题数 / 小题数（单题是 0/1 或 1/1） */
  right: number;
  total: number;
  /** 翻译的分数（0–10） */
  score?: number;
  /** 作答（单题时记下，预览里看） */
  input?: string;
  /** 用时（毫秒） */
  ms?: number;
  /** 这次作答所在的卷子（听力复盘按它找录音） */
  run?: string;
}

interface BaseEntry {
  id: string;
  kind: BankKind;
  /** 出题时间（补入的旧题：第一次作答的时间） */
  t: number;
  /** 出题模型；'' = 未记录 */
  model: string;
  /** 复核模型（和出题模型一样时不记） */
  verifier?: string;
  /** 听力：语音合成模型 */
  tts?: string;
  source: BankSource;
  /** 翻译句子不复核，没有这一项 */
  review?: BankReview;
  attempts: BankAttempt[];
  /** 报告问题的时间：默认不再抽到 */
  flagged?: number;
  flagReason?: string;
  /** 从以前的记录补进来的 */
  old?: boolean;
  /** 题目内容的版本：导入的文件比这个新，就换成文件里的内容 */
  rev?: number;
}

export interface GrammarEntry extends BaseEntry {
  kind: 'grammar';
  item: Item;
}
export interface PassageEntry extends BaseEntry {
  kind: 'passage';
  paper: 4 | 8;
  section: string;
  passage: Passage;
}
export interface ListenEntry extends BaseEntry {
  kind: 'listen';
  level: ListenLevel;
  /** 部分 id（TASKS[level] 里的 id） */
  task: string;
  /** 全是西班牙口音 = es；有拉美口音 = mix */
  accent: Accent;
  content: TaskContent;
  /** 段 id → { 说话人: 声线 }（补合成时用同样的声音） */
  voices?: Record<string, Record<string, string>>;
  /** 存了录音的段：段 id → 秒数 */
  audio: Record<string, number>;
  /** 用到过这一部分的卷子 id（旧成绩复盘时按它找录音） */
  runs?: string[];
}
export interface ReadEntry extends BaseEntry {
  kind: 'read';
  paper: ReadPaper;
  task: string;
  content: ReadContent;
}
export interface TransEntry extends BaseEntry {
  kind: 'trans';
  s: TransSentence;
}
/** 期末模拟听力（一套 = 听力理解 + 听译 + 听写），只从导入文件来 */
export interface FinalEntry extends BaseEntry {
  kind: 'final';
  /** 第几套 */
  set: number;
  /** 课程，如 Español III */
  course: string;
  /** 难度 1–3 */
  level: number;
  /** 备用：有超出学习范围的内容 */
  spare?: boolean;
  note?: string;
  content: FinalContent;
  /** 存了录音的段：段 id → 秒数 */
  audio: Record<string, number>;
}
/** 期末语法单选（一套 = 介词 + 综合；真题卷有三选一，也可以只有一部分），只从导入文件来 */
export interface FinalGrammarEntry extends BaseEntry {
  kind: 'fgram';
  /** 第几套；真题卷填年份 */
  set: number;
  /** 课程，如 Español III */
  course: string;
  note?: string;
  content: FinalGrammarContent;
}
/** 一套期末语法的叫法：真题卷按年份 */
export const setLabel = (set: number) => (set >= 1900 ? `${set} 年` : `第 ${set} 套`);
export const startSetLabel = (set: number) => `开始${set >= 1900 ? ' ' : ''}${setLabel(set)}`;

export interface FinalGrammarContent {
  /** 介词 */
  prep: Item[];
  /** 综合：常用语、变位、选动词、选名词、语法 */
  mix: Item[];
}
/** 课内翻译：课本课后的中译西，一句一条，只从导入文件来 */
export interface CourseEntry extends BaseEntry {
  kind: 'course';
  book: string;
  lesson: number;
  /** 这一课课后第几句 */
  no: number;
  zh: string;
  es: string;
  alt?: string[];
  /** 参考译文来源 */
  ref: CourseRefFrom;
  /** 考的要点 */
  note?: string;
}
export type BankEntry = GrammarEntry | PassageEntry | ListenEntry | ReadEntry | TransEntry | FinalEntry | FinalGrammarEntry | CourseEntry;

export const DAY = 86_400_000;
/** 做对后多久才会再被挑中 */
export const COOLDOWN_DAYS = 7;
/** 每题最多留多少次作答 */
export const MAX_ATTEMPTS = 40;

export const bankId = {
  grammar: (itemId: string) => `g:${itemId}`,
  passage: (passageId: string) => `p:${passageId}`,
  trans: (sentenceId: string) => `t:${sentenceId}`,
};

/** 这次作答算不算“做对”：翻译 ≥ 7 分；其余全对 */
export const passed = (a: BankAttempt) => (a.score != null ? a.score >= 7 : a.total > 0 && a.right >= a.total);

export const lastAttempt = (e: BankEntry): BankAttempt | undefined => e.attempts[e.attempts.length - 1];

/** 冷却到什么时候（最近一次做对 + 7 天）；0 = 不冷却 */
export const coolUntil = (e: BankEntry) => {
  const last = lastAttempt(e);
  return last && passed(last) ? last.t + COOLDOWN_DAYS * DAY : 0;
};

export type DoneState = 'none' | 'wrong' | 'right';
export const everWrong = (e: BankEntry) => e.attempts.some((a) => !passed(a));
export const everRight = (e: BankEntry) => e.attempts.some(passed);

export interface EntryStats {
  /** 做过几次 */
  n: number;
  /** 做对几次 */
  right: number;
  /** 小题累计：对 / 总（听力、阅读、短文用） */
  got: number;
  of: number;
  last?: BankAttempt;
  lastOk?: boolean;
}
export const statsOf = (e: BankEntry): EntryStats => {
  const n = e.attempts.length;
  const last = lastAttempt(e);
  return {
    n,
    right: e.attempts.filter(passed).length,
    got: e.attempts.reduce((k, a) => k + a.right, 0),
    of: e.attempts.reduce((k, a) => k + a.total, 0),
    last,
    lastOk: last ? passed(last) : undefined,
  };
};

// ------------------------------------------------------------------ 挑题

/** 出题方式：AI 现出 / 只从题库挑 / 先题库，不够 AI 补 */
export type SourceMode = 'ai' | 'bank' | 'mix';
/** 从题库挑哪些：没做过的 / 做错过的 / 全部 */
export type SourceScope = 'new' | 'wrong' | 'all';
export interface SourcePref {
  mode: SourceMode;
  scope: SourceScope;
}
export const DEFAULT_SOURCE: SourcePref = { mode: 'mix', scope: 'new' };
export const sourceOf = (x: unknown): SourcePref => {
  const p = (x || {}) as Partial<SourcePref>;
  return {
    mode: p.mode === 'ai' || p.mode === 'bank' || p.mode === 'mix' ? p.mode : DEFAULT_SOURCE.mode,
    scope: p.scope === 'wrong' || p.scope === 'all' || p.scope === 'new' ? p.scope : DEFAULT_SOURCE.scope,
  };
};

/** 能不能挑：没报告问题、不在冷却期、符合范围 */
export const available = (e: BankEntry, scope: SourceScope, now = Date.now()) => {
  if (e.flagged) return false;
  if (coolUntil(e) > now) return false;
  if (scope === 'new') return e.attempts.length === 0;
  if (scope === 'wrong') return everWrong(e);
  return true;
};

/**
 * 挑题的先后：上次做错的 → 没做过的 → 以前做对、已过冷却的。
 * 同一档里：做错的按上次作答早的在前；没做过的按出题早的在前（先进先出，旧题不会一直压着）。
 */
export const priority = (e: BankEntry): [number, number] => {
  const last = lastAttempt(e);
  if (!last) return [1, e.t];
  if (!passed(last)) return [0, last.t];
  return [2, last.t];
};
export const byPriority = (a: BankEntry, b: BankEntry) => {
  const [x, s] = priority(a);
  const [y, t] = priority(b);
  return x - y || s - t;
};

/** 按优先级排好。同一档、同时入库的（整份导入的题库）随机排，不按编号 */
export const ranked = <T extends BankEntry>(list: T[]): T[] => shuffle([...list]).sort(byPriority);

/** 按优先级排好，再在同一档里轮着取不同的“组”（语法：考点|触发结构），免得一组题全是同一个考点 */
export const spread = <T extends BankEntry>(list: T[], groupOf: (e: T) => string, n: number): T[] => {
  const sorted = ranked(list);
  const out: T[] = [];
  const used = new Set<T>();
  while (out.length < n && used.size < sorted.length) {
    const seen = new Set<string>();
    for (const e of sorted) {
      if (out.length >= n) break;
      if (used.has(e)) continue;
      const g = groupOf(e);
      if (seen.has(g)) continue;
      seen.add(g);
      used.add(e);
      out.push(e);
    }
  }
  return out;
};

// ------------------------------------------------------------------ 显示

export const SOURCE_LABEL: Record<BankSource, string> = { ai: 'AI 生成', article: '真实文章', book: '课本原句', import: '导入' };
export const REVIEW_LABEL: Record<BankReview, string> = { pass: '复核通过', none: '未复核', split: '有分歧' };
export const modelLabel = (m: string) => m || '未记录';

export const reviewOfItem = (it: { verified?: boolean }, verifyOn: boolean): BankReview => (verifyOn && it.verified ? 'pass' : 'none');
export const reviewOfQs = (qs: { alt?: number; unsure?: boolean }[], unverified: boolean, verifyOn: boolean): BankReview =>
  !verifyOn || unverified ? 'none' : qs.some((q) => q.alt != null || q.unsure) ? 'split' : 'pass';
export const reviewOfPassage = (p: Passage): BankReview => (!p.verified ? 'none' : p.gaps.some((g) => g.disputed || g.unsure) ? 'split' : 'pass');
