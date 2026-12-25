// 单词默写“选择”模式：给一个词挑三个干扰项。
// 硬规则：不和答案意思重叠（两个都能当答案）、不是同一个西语词、词性一致。
// 来源按优先级：自己混过的 → 易混词数据 → 拼写像的 → 同课或相邻课 → 同词性 → 其他。
// 规则和 tools/banks/confuse/check_confuse.py 的 overlap 一致。
import { getVocabCategory, type Word } from './vocab';

export type ChoiceDir = 'cn_to_es' | 'es_to_cn';

export interface Choice {
  options: string[];
  answer: number;
}

export const foldEs = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();

/** 中文释义拆成义项：去括号注释和末尾的“的 / 地 / 得” */
export const senses = (cn: string): Set<string> =>
  new Set(
    cn
      .replace(/（[^）]*）|\([^)]*\)/g, '')
      .split(/[，,；;、/]/)
      .map((s) => s.trim().replace(/[的地得]$/, ''))
      .filter(Boolean),
  );

/** 一个义项包含另一个：两字以上直接包含；单字只算在三字以内的词里（快 / 飞快，不管 快 / 快乐的事） */
const contains = (long: string, short: string) => short.length < long.length && long.includes(short) && (short.length >= 2 || long.length <= 3);

/** 两个释义能不能当同一个答案：有义项相同，或一个义项包含另一个。宁可多排除，也不让两个选项都对 */
export const meaningOverlap = (a: string, b: string): boolean => {
  const A = senses(a);
  const B = senses(b);
  for (const x of A) {
    if (B.has(x)) return true;
    for (const y of B) if (contains(x, y) || contains(y, x)) return true;
  }
  return false;
};

const lev = (a: string, b: string) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
};

/** 西语拼写相像程度 0–1 */
export const spellingSimilarity = (a: string, b: string) => {
  const x = foldEs(a);
  const y = foldEs(b);
  return 1 - lev(x, y) / Math.max(x.length, y.length, 1);
};

/** 选项里不写括号注释和省略号：只有答案带（“轿车（西班牙）”）的话，看样子就能选对 */
export const optionText = (w: Pick<Word, 'es' | 'cn'>, dir: ChoiceDir) => {
  if (dir === 'cn_to_es') return w.es;
  const plain = w.cn
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .replace(/…+|\.{3}/g, '')
    .replace(/^[，；、\s]+|[，；、\s]+$/g, '')
    .trim();
  return plain || w.cn;
};

/** 这个词能不能放进同一道题：和答案、和已选的干扰项都不能撞 */
const compatible = (c: Word, chosen: Word[], dir: ChoiceDir) =>
  chosen.every(
    (o) =>
      foldEs(o.es) !== foldEs(c.es) &&
      !meaningOverlap(o.cn, c.cn) &&
      optionText(o, dir).trim() !== optionText(c, dir).trim() &&
      !(dir === 'cn_to_es' && o.acceptedEs.some((x) => foldEs(x) === foldEs(c.es))),
  );

/** 用户写错或选错的内容对应到词库里的词 */
const matchInput = (input: string, pool: Word[]): Word[] => {
  const t = input.trim();
  if (!t) return [];
  if (/[一-鿿]/.test(t)) {
    const want = senses(t);
    return pool.filter((w) => w.cn.trim() === t || [...senses(w.cn)].some((s) => want.has(s)));
  }
  const f = foldEs(t);
  return pool.filter((w) => foldEs(w.es) === f || w.acceptedEs.some((x) => foldEs(x) === f));
};

export interface ChoiceOptions {
  /** 这个词以前写错 / 选错的内容（新的在后） */
  confused?: string[];
  /** 易混词文件里这个词的易混词（词 id） */
  confusables?: string[];
  /** 意思太近、不能当错误选项的词（词 id） */
  avoid?: string[];
  /** 两个词是不是标过“意思太近”（哪边标的都算；已选进来的干扰项之间也要查） */
  tooClose?: (a: string, b: string) => boolean;
  rand?: () => number;
}

export const buildChoice = (target: Word, pool: Word[], dir: ChoiceDir, opts: ChoiceOptions = {}): Choice | null => {
  const rand = opts.rand || Math.random;
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const cat = getVocabCategory(target.type);
  const avoid = new Set(opts.avoid || []);
  const close = opts.tooClose || (() => false);
  const ok = pool.filter((c) => c !== target && !avoid.has(c.entryId) && !close(c.entryId, target.entryId) && compatible(c, [target], dir));
  const same = ok.filter((c) => getVocabCategory(c.type) === cat);

  const confused = [...(opts.confused || [])].reverse().flatMap((x) => matchInput(x, ok));
  const known = new Set((opts.confusables || []).filter((id) => !avoid.has(id)));
  const listed = same.filter((c) => known.has(c.entryId));
  const len = foldEs(target.es).length;
  const look =
    len >= 4
      ? same
          .map((c) => ({ c, s: spellingSimilarity(c.es, target.es) }))
          .filter((x) => x.s >= 0.5)
          .sort((a, b) => b.s - a.s)
          .slice(0, 4)
          .map((x) => x.c)
      : [];
  const near = same.filter((c) => Math.abs(c.lesson - target.lesson) <= 1);

  // [来源, 最多取几个]
  const sources: [Word[], number][] = [
    [confused, 2],
    [listed, 2],
    [look, 1],
    [near, 3],
    [same, 3],
    [ok, 3],
  ];
  const chosen: Word[] = [target];
  for (const [src, max] of sources) {
    let took = 0;
    let left = src.filter((c) => compatible(c, chosen, dir));
    while (chosen.length < 4 && took < max && left.length) {
      const c = src === confused ? left[0] : pick(left);
      chosen.push(c);
      took++;
      left = left.filter((x) => x !== c && compatible(x, chosen, dir));
    }
    if (chosen.length >= 4) break;
  }
  if (chosen.length < 3) return null;
  const texts = chosen.map((w) => optionText(w, dir));
  const order = texts.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { options: order.map((i) => texts[i]), answer: order.indexOf(0) };
};
