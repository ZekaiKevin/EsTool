// 课程期末模拟：内置题目（src/data/finalExam.json）→ 统一题目格式 Item。
//   每套 = 介词 10 + 综合 30，全是四选一；题目固定，选项每次开卷重新打乱。
import data from '../../data/finalExam.json';
import { itemId } from './item';
import type { Item } from './model';
import { shuffle } from '../spanish/text';

interface RawFinal {
  k: string;
  t: string;
  a: string;
  o: string[];
  e: string;
}

const SETS = (data as { sets: { prep: RawFinal[]; mix: RawFinal[] }[] }).sets;

export const FINAL_SET_COUNT = SETS.length;

const toItem = (q: RawFinal, mix: boolean): Item => ({
  id: itemId('choice', q.t),
  skill: q.k,
  level: 4,
  format: 'choice',
  text: q.t,
  gaps: [{ answer: q.a, alts: [], options: mix ? shuffle([q.a, ...q.o]) : [q.a, ...q.o] }],
  hint: '',
  expl: q.e,
  trans: '',
  verified: true,
});

/** 第 n 套（从 0 开始）的两部分题目；shuffleOptions = false 时选项顺序固定（答案在第一个），测试用 */
export const finalSet = (n: number, shuffleOptions = true): { prep: Item[]; mix: Item[] } => {
  const s = SETS[((n % SETS.length) + SETS.length) % SETS.length];
  return { prep: s.prep.map((q) => toItem(q, shuffleOptions)), mix: s.mix.map((q) => toItem(q, shuffleOptions)) };
};

export const FINAL_NAMES = ['第一套', '第二套', '第三套', '第四套', '第五套', '第六套', '第七套', '第八套'];
export const finalName = (n: number) => FINAL_NAMES[n] ?? `第 ${n + 1} 套`;
