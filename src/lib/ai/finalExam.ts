// 期末语法单选：题目从题库来（资料库 → 导入「期末语法」文件，kind = fgram，一套一条）。
//   每套 = 介词 + 综合，全是单选；真题卷有三选一，也有只考一部分的。题目顺序固定，选项每次开卷重新打乱。
import { countBlanks, normalizeItem } from './item';
import { skillById } from './skills';
import type { Item } from './model';
import { shuffle } from '../spanish/text';
import type { FinalGrammarContent } from '../bank/model';

const PARTS = [
  ['prep', '介词'],
  ['mix', '综合'],
] as const;
const MIN_OPTIONS = 3;

/** 一套里所有不合格的地方：提示只说第一处，“复制问题”给全部 */
export class ImportProblem extends Error {
  constructor(readonly problems: string[]) {
    super(problems[0]);
  }
}

/** 这道题哪里不合格：写给整理题库文件的人看 */
const problemOf = (x: unknown): string => {
  const q = (x && typeof x === 'object' ? x : {}) as { text?: unknown; gaps?: { answer?: unknown; options?: unknown }[] };
  const g = q.gaps?.[0];
  const options = new Set(Array.isArray(g?.options) ? g.options.map((o) => String(o).trim()).filter(Boolean) : []);
  const blanks = countBlanks(String(q.text ?? ''));
  if (blanks !== 1) return `题干里有 ${blanks} 个空`;
  if (!String(g?.answer ?? '').trim()) return '没有答案';
  if (options.size < MIN_OPTIONS) return `只有 ${options.size} 个选项`;
  if (!options.has(String(g!.answer).trim())) return '答案不在选项里';
  return '格式不对';
};

/**
 * 导入内容 → 统一题目格式；导入文件和转换脚本都走这里。
 * 每题要有一个空、3–4 个不同选项（含答案）、认得的考点；两部分至少有一部分有题。有一题不合格就整套报错。
 */
export const normalizeFinalGrammar = (raw: unknown): FinalGrammarContent => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: FinalGrammarContent = { prep: [], mix: [] };
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [part, name] of PARTS) {
    const list = r[part];
    (Array.isArray(list) ? list : []).forEach((x, i) => {
      const skill = String((x as { skill?: unknown })?.skill || '');
      if (!skillById(skill)) return problems.push(`${name}第 ${i + 1} 题的考点“${skill}”不存在`);
      const it = normalizeItem(x, { skill, format: 'choice' }, 4, MIN_OPTIONS);
      if (!it) return problems.push(`${name}第 ${i + 1} 题${problemOf(x)}`);
      if (seen.has(it.id)) return problems.push(`题目重复：${it.text}`);
      seen.add(it.id);
      out[part].push({ ...it, verified: true });
    });
  }
  if (!problems.length && !out.prep.length && !out.mix.length) problems.push('没有题目');
  if (problems.length) throw new ImportProblem(problems);
  return out;
};

/** 开卷：两部分题目，选项重新打乱 */
export const finalGrammarItems = (c: FinalGrammarContent): FinalGrammarContent => {
  const mix = (it: Item): Item => ({ ...it, gaps: it.gaps.map((g) => ({ ...g, options: g.options ? shuffle([...g.options]) : g.options })) });
  return { prep: c.prep.map(mix), mix: c.mix.map(mix) };
};
