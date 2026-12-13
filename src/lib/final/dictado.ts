// 听写判分：把作答和原文按词、标点、分段对齐，分出拼写 / 漏词 / 多词 / 重音 / 大小写 / 标点 / 分段几类错误，按本卷细则扣分。
//   对齐：先按“去掉重音、不分大小写”的词形求最长公共子序列，对上的词再比重音和大小写；
//   夹在两处对齐之间没对上的，词和词按相似度配成“写错”，剩下的算漏写或多写；标点同理。
//   同一个词的同一种错误只扣一次（重音：同一词不重复扣）。
import { DEFAULT_DEDUCT, DC_POINTS, type FinalDeduct } from './model';

export type DcErrKind = 'spell' | 'missing' | 'extra' | 'accent' | 'case' | 'punct' | 'para';
export interface DcErr {
  kind: DcErrKind;
  cost: number;
}
/** 显示用：按原文顺序（多写的放在所在位置） */
export interface DcMark {
  /** same 一样；word 对上了但有错；miss 漏写；extra 多写；punct 标点不对；para 分段不对 */
  t: 'same' | 'word' | 'miss' | 'extra' | 'punct' | 'para';
  ref: string;
  user: string;
  errs: DcErr[];
}
export interface DcResult {
  score: number;
  max: number;
  marks: DcMark[];
  /** 扣分汇总（同一错误不重复扣之后） */
  lost: { kind: 'spell' | 'missing' | 'accent' | 'punct'; n: number; v: number }[];
}

interface Tok {
  k: 'w' | 'p' | 'br';
  s: string;
}

const WORD = /[\p{L}\p{N}]/u;
export const tokenize = (text: string): Tok[] => {
  const out: Tok[] = [];
  const paras = text
    .replace(/\r/g, '')
    .replace(/\.\.\./g, '…')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  paras.forEach((p, i) => {
    if (i) out.push({ k: 'br', s: '¶' });
    for (const m of p.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu)) out.push({ k: WORD.test(m[0][0]) ? 'w' : 'p', s: m[0] });
  });
  return out;
};

/** 去重音、不分大小写；ñ 保留（n / ñ 是拼写问题，不是重音） */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/ñ/g, '\u0001')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\u0001/g, 'ñ');
/** 引号、破折号的几种写法算同一个 */
const punctKey = (s: string) => (/[«»"“”„]/.test(s) ? '"' : /[—–-]/.test(s) ? '-' : s);
const keyOf = (t: Tok) => (t.k === 'w' ? `w:${fold(t.s)}` : t.k === 'br' ? 'br' : `p:${punctKey(t.s)}`);
const isUpper = (c: string) => c !== c.toLowerCase();

const lev = (a: string, b: string) => {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
};

/** 一处空档里的词：按相似度配对（编辑距离对齐），返回 [原文下标, 作答下标] 或单边 */
const pairWords = (ref: string[], user: string[]): [number | null, number | null][] => {
  const m = ref.length;
  const n = user.length;
  const GAP = 0.6;
  const sub = (i: number, j: number) => {
    const a = fold(ref[i]);
    const b = fold(user[j]);
    return lev(a, b) / Math.max(a.length, b.length, 1);
  };
  const D: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i++) D[i][0] = i * GAP;
  for (let j = 1; j <= n; j++) D[0][j] = j * GAP;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) D[i][j] = Math.min(D[i - 1][j] + GAP, D[i][j - 1] + GAP, D[i - 1][j - 1] + sub(i - 1, j - 1));
  const out: [number | null, number | null][] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && Math.abs(D[i][j] - (D[i - 1][j - 1] + sub(i - 1, j - 1))) < 1e-9) {
      out.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (i > 0 && (j === 0 || Math.abs(D[i][j] - (D[i - 1][j] + GAP)) < 1e-9)) {
      out.push([i - 1, null]);
      i--;
    } else {
      out.push([null, j - 1]);
      j--;
    }
  }
  return out.reverse();
};

export const gradeDictado = (refText: string, userText: string, deduct: Partial<FinalDeduct> = {}): DcResult => {
  const cost = { ...DEFAULT_DEDUCT, ...deduct };
  const a = tokenize(refText);
  const b = tokenize(userText);
  const n = a.length;
  const m = b.length;
  const ka = a.map(keyOf);
  const kb = b.map(keyOf);
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = ka[i] === kb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);

  const marks: DcMark[] = [];
  const seen = new Set<string>();
  const err = (kind: DcErrKind, key: string | null): DcErr => {
    const c = key && seen.has(key) ? 0 : cost[kind];
    if (key) seen.add(key);
    return { kind, cost: c };
  };
  /** 词形对上了：再看重音和大小写 */
  const sameWord = (r: string, u: string): DcMark => {
    if (r === u) return { t: 'same', ref: r, user: u, errs: [] };
    const errs: DcErr[] = [];
    if (r.toLowerCase() !== u.toLowerCase()) errs.push(err('accent', `accent:${fold(r)}`));
    if (isUpper(r[0]) !== isUpper(u[0])) errs.push(err('case', null));
    return errs.length ? { t: 'word', ref: r, user: u, errs } : { t: 'same', ref: r, user: u, errs: [] };
  };
  let gapA: Tok[] = [];
  let gapB: Tok[] = [];
  const flush = () => {
    if (!gapA.length && !gapB.length) return;
    const wa = gapA.filter((t) => t.k === 'w').map((t) => t.s);
    const wb = gapB.filter((t) => t.k === 'w').map((t) => t.s);
    const pairs = pairWords(wa, wb);
    const userOf = new Map<number, number>();
    const extraAfter = new Map<number, string[]>(); // 多写的词：挂在它前面那个原文词后面（-1 = 空档开头）
    let lastRef = -1;
    for (const [i, j] of pairs) {
      if (i != null) lastRef = i;
      if (i != null && j != null) userOf.set(i, j);
      else if (j != null) extraAfter.set(lastRef, [...(extraAfter.get(lastRef) || []), wb[j]]);
    }
    const pb = gapB.filter((t) => t.k === 'p').map((t) => t.s);
    const brB = gapB.filter((t) => t.k === 'br').length;
    const pushExtras = (after: number) => {
      for (const w of extraAfter.get(after) || []) marks.push({ t: 'extra', ref: '', user: w, errs: [err('extra', null)] });
    };
    pushExtras(-1);
    let wi = 0;
    let pi = 0;
    let bi = 0;
    for (const t of gapA) {
      if (t.k === 'w') {
        const j = userOf.get(wi);
        if (j == null) marks.push({ t: 'miss', ref: t.s, user: '', errs: [err('missing', null)] });
        else if (fold(t.s) === fold(wb[j])) marks.push(sameWord(t.s, wb[j]));
        else marks.push({ t: 'word', ref: t.s, user: wb[j], errs: [err('spell', `spell:${fold(t.s)}>${wb[j].toLowerCase()}`)] });
        pushExtras(wi);
        wi++;
      } else if (t.k === 'p') {
        const u = pi < pb.length ? pb[pi] : '';
        marks.push(u && punctKey(u) === punctKey(t.s) ? { t: 'same', ref: t.s, user: u, errs: [] } : { t: 'punct', ref: t.s, user: u, errs: [err('punct', null)] });
        pi++;
      } else {
        marks.push({ t: 'para', ref: '¶', user: bi < brB ? '¶' : '', errs: bi < brB ? [] : [err('para', null)] });
        bi++;
      }
    }
    for (; pi < pb.length; pi++) marks.push({ t: 'punct', ref: '', user: pb[pi], errs: [err('punct', null)] });
    for (; bi < brB; bi++) marks.push({ t: 'para', ref: '', user: '¶', errs: [err('para', null)] });
    gapA = [];
    gapB = [];
  };

  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ka[i] === kb[j]) {
      flush();
      const r = a[i];
      const u = b[j];
      if (r.k === 'w') marks.push(sameWord(r.s, u.s));
      else marks.push({ t: r.k === 'br' ? 'para' : 'same', ref: r.s, user: u.s, errs: [] });
      i++;
      j++;
    } else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) gapA.push(a[i++]);
    else gapB.push(b[j++]);
  }
  flush();

  const sum = (kinds: DcErrKind[]) => {
    let k = 0;
    let v = 0;
    for (const mk of marks) for (const e of mk.errs) if (kinds.includes(e.kind) && e.cost > 0) (k++, (v += e.cost));
    return { n: k, v };
  };
  const lost = [
    { kind: 'spell' as const, ...sum(['spell', 'extra']) },
    { kind: 'missing' as const, ...sum(['missing']) },
    { kind: 'accent' as const, ...sum(['accent']) },
    { kind: 'punct' as const, ...sum(['punct', 'case', 'para']) },
  ];
  const total = lost.reduce((s, x) => s + x.v, 0);
  const score = Math.max(0, Math.round((DC_POINTS - total) * 4) / 4);
  return { score, max: DC_POINTS, marks, lost };
};

export const LOST_LABEL: Record<DcResult['lost'][number]['kind'], string> = { spell: '拼写', missing: '漏词', accent: '重音', punct: '标点' };

/** 显示时一个记号前要不要空格 */
const NO_SPACE_BEFORE = /^[.,;:?!»)…%]$/;
const NO_SPACE_AFTER = /^[¿¡«(]$/;
export const spaceBefore = (prev: string, cur: string) => !!prev && prev !== '¶' && cur !== '¶' && !NO_SPACE_BEFORE.test(cur) && !NO_SPACE_AFTER.test(prev);
