// 期末语法单选：题目从题库来（设置 → 题库 → 导入「期末语法」文件，kind = fgram，一套一条）。
//   每套 = 介词 + 综合，全是四选一；题目顺序固定，选项每次开卷重新打乱。
import { normalizeItem } from './item';
import { skillById } from './skills';
import type { Item } from './model';
import { shuffle } from '../spanish/text';
import type { FinalGrammarContent } from '../bank/model';

const PARTS = ['prep', 'mix'] as const;

/**
 * 导入内容 → 统一题目格式；导入文件和转换脚本都走这里。
 * 每题要有一个空、四个不同选项（含答案）、认得的考点，否则整套报错。
 */
export const normalizeFinalGrammar = (raw: unknown): FinalGrammarContent => {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = {} as FinalGrammarContent;
  for (const part of PARTS) {
    const list = r[part];
    if (!Array.isArray(list) || !list.length) throw new Error(`缺少 ${part}`);
    out[part] = list.map((x, i) => {
      const skill = String((x as { skill?: unknown })?.skill || '');
      if (!skillById(skill)) throw new Error(`${part} 第 ${i + 1} 题：考点「${skill}」不存在`);
      const it = normalizeItem(x, { skill, format: 'choice' }, 4);
      if (!it) throw new Error(`${part} 第 ${i + 1} 题格式不对`);
      return { ...it, verified: true };
    });
  }
  const seen = new Set<string>();
  for (const it of [...out.prep, ...out.mix]) {
    if (seen.has(it.id)) throw new Error(`题目重复：${it.text}`);
    seen.add(it.id);
  }
  return out;
};

/** 开卷：两部分题目，选项重新打乱 */
export const finalGrammarItems = (c: FinalGrammarContent): FinalGrammarContent => {
  const mix = (it: Item): Item => ({ ...it, gaps: it.gaps.map((g) => ({ ...g, options: g.options ? shuffle([...g.options]) : g.options })) });
  return { prep: c.prep.map(mix), mix: c.mix.map(mix) };
};
