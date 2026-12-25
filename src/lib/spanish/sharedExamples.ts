// 例句跨词库共用：同一个词在几本书里都有、意思也对得上时，练习时几本书的例句轮着出。
// 例句仍按词库存（store.examples），这里只在出题时合并，不改存储和导出。
import { foldEs, meaningOverlap, senses } from './choice';
import type { Example } from './examples';
import { getVocabCategory, type Word } from './vocab';

export interface WordRef {
  libId: string;
  w: Word;
}
export type HeadIndex = Map<string, WordRef[]>;

/**
 * 词头用来比对的写法：只看第一个形式（famoso, famosa → famoso），括号里的去掉和保留都算（producir(se)、consistir (en)）。
 * 不用 acceptedEs：里面有同义词（papa / patata）。
 */
export const headForms = (es: string): string[] => {
  const first = es.split(',')[0];
  const tidy = (s: string) => foldEs(s).replace(/\s+/g, ' ').trim();
  return [...new Set([tidy(first.replace(/\([^)]*\)/g, '')), tidy(first.replace(/[()]/g, ''))])].filter(Boolean);
};

export const buildHeadIndex = (libs: { id: string; words: Word[] }[]): HeadIndex => {
  const m: HeadIndex = new Map();
  for (const l of libs)
    for (const w of l.words)
      for (const f of headForms(w.es)) {
        const list = m.get(f);
        if (list) list.push({ libId: l.id, w });
        else m.set(f, [{ libId: l.id, w }]);
      }
  return m;
};

/** 不能说明意思相近的字 */
const EMPTY = new Set('的地得了着过在有不人物事性之为与和一个上下大小到使…');
const chars = (cn: string) => new Set([...[...senses(cn)].join('')].filter((c) => /[一-鿿]/.test(c) && !EMPTY.has(c)));

/** 同一个词的两条释义说的是不是一个意思：义项重叠；或词性相同且有共同的实义字（著名的 / 知名的）。票 / 纸币 这种不算 */
export const sameMeaning = (a: { cn: string; type: string }, b: { cn: string; type: string }): boolean => {
  if (meaningOverlap(a.cn, b.cn)) return true;
  if (getVocabCategory(a.type) !== getVocabCategory(b.type)) return false;
  const B = chars(b.cn);
  return [...chars(a.cn)].some((c) => B.has(c));
};

/** 例句体现的那个义项的释义；没写义项就用整条 */
const senseOf = (w: Word, ex: Example) => (ex.sense !== undefined && w.cn.split('；')[ex.sense]) || w.cn;

/** 这个词能用的例句：自己的和别处的一句隔一句，从自己的开始；同一句只留一次 */
export const sharedExamples = (libId: string, w: Word, index: HeadIndex, get: (libId: string, wordId: string) => Example[] | undefined): Example[] => {
  const groups: Example[][] = [get(libId, w.entryId) || []];
  const done = new Set([`${libId}/${w.entryId}`]);
  for (const f of headForms(w.es))
    for (const r of index.get(f) || []) {
      const k = `${r.libId}/${r.w.entryId}`;
      if (done.has(k)) continue;
      done.add(k);
      const list = (get(r.libId, r.w.entryId) || []).filter((ex) => sameMeaning(w, { cn: senseOf(r.w, ex), type: r.w.type }));
      if (list.length) groups.push(list);
    }
  const out: Example[] = [];
  const seen = new Set<string>();
  for (let i = 0; groups.some((g) => i < g.length); i++)
    for (const g of groups) {
      const ex = g[i];
      if (!ex || seen.has(ex.es)) continue;
      seen.add(ex.es);
      out.push(ex);
    }
  return out;
};
