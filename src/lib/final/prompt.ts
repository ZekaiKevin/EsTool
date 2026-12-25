// 听译批改的提示词与解析。
import { readScore } from '../ai/reply';
import type { FinalTy } from './model';

export const TY_MARKER = '【听译批改】';
export const TY_SYSTEM =
  '你是西班牙语专业的阅卷老师，批改「听译」：学生听一句中文录音，用西班牙语写出意思。按评分要点给 0、1 或 2 分；意思准确、语法正确就给分，措辞和参考译文不同不扣分；拼写或重音小错不单独扣分，影响意思时才扣。只输出要求的 JSON。';

export const buildTyPrompt = (t: FinalTy, answer: string) =>
  [
    TY_MARKER,
    `中文原句：${t.zh}`,
    `参考译文：${t.ref}`,
    ...t.alts.map((a) => `也可以：${a}`),
    t.rule ? `评分要点：${t.rule}` : '评分要点：前半句意思 1 分，后半句意思 1 分。',
    `学生译文：${answer}`,
    '',
    '只输出一个 JSON 对象：{"score": 0 到 2（可以是 0.25 的倍数）, "comment": "一句中文点评：漏译或译错了什么；全对就说一句好在哪里。不超过 40 字"}',
  ].join('\n');

export const parseTy = (raw: unknown): { score: number; comment: string } | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const score = readScore(r.score, 2);
  if (score == null) return null;
  return { score: Math.round(score * 4) / 4, comment: typeof r.comment === 'string' ? r.comment.trim() : '' };
};
