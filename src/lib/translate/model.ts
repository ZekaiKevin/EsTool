// 句子翻译（中译西 / 西译中）：数据结构与常量。
import type { TextSource } from '../read/model';

export type TransDir = 'zh-es' | 'es-zh';
export type TransLevel = 4 | 8;
export type TransDirPref = TransDir | 'mix';

export const DIR_LABEL: Record<TransDir, string> = { 'zh-es': '中译西', 'es-zh': '西译中' };

/** 出题考点（中译西按语法结构；西译中按理解难点） */
export const TOPICS = ['虚拟式', '时态配合', '条件句', '关系从句', '无人称与被动 se', '前置词', '代词', '比较与程度', '动词短语', '常用句型', '习语与搭配', '长句拆分'] as const;

/** 要点：k = 批改用（含答案）；hint = 作答时可看的提示（不含答案） */
export interface TransPoint {
  k: string;
  hint: string;
}

export interface TransSentence {
  id: string;
  dir: TransDir;
  level: TransLevel;
  src: string;
  ref: string;
  alt?: string;
  points: TransPoint[];
  topic: string;
  origin: 'bank' | 'corpus' | 'ai';
  source?: TextSource;
  /** 课内翻译：课本第几课第几句；from = 参考译文来源（课本 / 老师 / AI 翻的） */
  course?: { book: string; lesson: number; no: number; from: CourseRefFrom };
}

export type CourseRefFrom = 'book' | 'teacher' | 'ai';

export interface TransError {
  wrong: string;
  right: string;
  why: string;
}

export interface TransGrade {
  score: number;
  points: { ok: boolean; note: string }[];
  errors: TransError[];
  /** 在学生译文上最小改动得到的正确译文 */
  corrected: string;
  comment: string;
  /** 课内翻译：和课本说法不同、但也对的地方 */
  variants?: { yours: string; book: string }[];
  /** 课内翻译“自己对照”：自己判的，不是 AI 打的分 */
  self?: boolean;
  /** 点了“算我对”：AI 原来给的分 */
  was?: number;
}

export interface TransItem {
  s: TransSentence;
  answer: string;
  grade: TransGrade | null;
  skipped?: boolean;
  /** 用户标记“这条批改有问题”：不计入平均分 */
  flagged?: boolean;
}

export interface TransResult {
  dir: TransDirPref;
  level: TransLevel;
  items: TransItem[];
  avg: number;
  /** 课内翻译：label = 课次（几本书时带书名）；book / lessons 是 31.9.0 的旧记录 */
  course?: { label?: string; grade: CourseGrade; book?: string; lessons?: number[] };
}

export type CourseGrade = 'ai' | 'self';

/** 7 分及以上算过关 */
export const PASS = 7;

export const passes = (x: Pick<TransItem, 'grade'>) => !!x.grade && x.grade.score >= PASS;

/** 算我对：分数改成过关线，再点一次改回去 */
export const toggleOverride = (g: TransGrade): TransGrade => {
  const { was, ...rest } = g;
  return was == null ? { ...rest, score: PASS, was: g.score } : { ...rest, score: was };
};

export const avgOf = (items: TransItem[]) => {
  const xs = items.filter((x) => x.grade && !x.flagged).map((x) => x.grade!.score);
  return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : 0;
};

/** 句子 id：方向 + 原文开头（同一句不重复出） */
export const sentenceId = (dir: TransDir, src: string) => `${dir}:${src.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80)}`;
