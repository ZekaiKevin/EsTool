// 期末听力判分与成绩记录（纯函数）。听力理解、听写当场判分；听译交卷后由 AI 批改或自评，没评的不计分。
import { isRight } from '../listen/grade';
import type { Segment } from '../listen/model';
import { gradeDictado, type DcResult } from './dictado';
import { TY_POINTS, dcNo, pointsOf, type FinalContent, type FinalMode, type FinalPart } from './model';

export interface FinalMcQ {
  no: number;
  seg: number;
  stem: string;
  choices: string[];
  answer: number;
  user: number | null;
  right: boolean;
  evidence: string;
  why: string;
}

export interface FinalTyResult {
  n: number;
  zh: string;
  ref: string;
  alts: string[];
  rule: string;
  user: string;
  /** null = 还没评 */
  score: number | null;
  by?: 'ai' | 'self' | 'auto';
  comment?: string;
}

export interface FinalResult {
  entryId: string;
  set: number;
  mode: FinalMode;
  parts: FinalPart[];
  mc?: { qs: FinalMcQ[]; segments: Segment[]; right: number; total: number };
  ty?: FinalTyResult[];
  dc?: { no: number; title: string; text: string; zh: string; rule: string; user: string; res: DcResult };
  /** 已评部分的得分 / 所选部分满分 */
  score: number;
  max: number;
}

export interface FinalAnswers {
  /** 听力理解：题目下标 → 选项 */
  mc: Record<number, number>;
  /** 听译：题号 → 译文 */
  ty: Record<number, string>;
  dc: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** 按各部分现在的分重新算总分（听译评完以后再调用） */
export const totalOf = (r: Pick<FinalResult, 'mc' | 'ty' | 'dc'>) => r2((r.mc?.right || 0) + (r.ty || []).reduce((s, t) => s + (t.score || 0), 0) + (r.dc?.res.score || 0));
export const tyScore = (ty: FinalTyResult[]) => r2(ty.reduce((s, t) => s + (t.score || 0), 0));
export const tyPending = (ty: FinalTyResult[] | undefined) => (ty || []).filter((t) => t.score == null).length;

export const gradeFinal = (o: { entryId: string; set: number; mode: FinalMode; parts: FinalPart[]; content: FinalContent; answers: FinalAnswers }): FinalResult => {
  const c = o.content;
  const res: FinalResult = { entryId: o.entryId, set: o.set, mode: o.mode, parts: o.parts, score: 0, max: o.parts.reduce((s, p) => s + pointsOf(c, p), 0) };
  if (o.parts.includes('mc')) {
    const qs = c.mc.qs.map((q, i) => {
      const user = o.answers.mc[i] ?? null;
      return { no: i + 1, seg: q.seg, stem: q.stem, choices: q.choices, answer: q.answer, user, right: isRight(q, user), evidence: q.evidence, why: q.why };
    });
    res.mc = { qs, segments: c.mc.segments, right: qs.filter((q) => q.right).length, total: qs.length };
  }
  if (o.parts.includes('ty')) {
    res.ty = c.ty.map((t) => {
      const user = (o.answers.ty[t.n] || '').trim();
      const x: FinalTyResult = { n: t.n, zh: t.zh, ref: t.ref, alts: t.alts, rule: t.rule, user, score: user ? null : 0 };
      if (!user) x.by = 'auto';
      return x;
    });
  }
  if (o.parts.includes('dc')) {
    const user = o.answers.dc.trim();
    res.dc = { no: dcNo(c), title: c.dc.title, text: c.dc.text, zh: c.dc.zh, rule: c.dc.rule, user, res: gradeDictado(c.dc.text, user, c.dc.deduct, c.dc.rule) };
  }
  res.score = totalOf(res);
  return res;
};

/** 填上一句听译的分（AI 或自评），返回新的成绩 */
export const withTyScore = (r: FinalResult, n: number, score: number, by: 'ai' | 'self', comment?: string): FinalResult => {
  const s = Math.max(0, Math.min(TY_POINTS, Math.round(score * 4) / 4));
  const ty = (r.ty || []).map((t) => (t.n === n ? { ...t, score: s, by, ...(comment != null ? { comment } : {}) } : t));
  const next = { ...r, ty };
  return { ...next, score: totalOf(next) };
};

/** 分数显示：去掉多余的 0 */
export const fmtScore = (x: number) => String(r2(x));
