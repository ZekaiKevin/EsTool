// 程序过滤（docs/grammar-v2.md §6）：不调用 AI，毫秒级。
//   optionLengthLeak —— 单选题的多词选项里，正确选项明显比其余三项长（考生不看题也能猜中）
//   cloneScore / isClone —— 题干与示范题、题库、最近做过的题“整句照搬”或“只换了人名”
// 判断重复按“考的是什么”，这里只拦词层面的照搬，阈值宁松勿严；不把任何词写回提示词。
import type { Item, Passage } from './model';

// ---------------------------------------------------------------------------
// 选项长度失衡
// ---------------------------------------------------------------------------

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const charLen = (s: string) => s.replace(/[\s.,;:!?¡¿"'«»()]/g, '').length;

/** 正确选项长度超过其余三项平均长度的 1.5 倍、且多出至少 MIN_CHAR_DIFF 个字母，视为泄露 */
export const LENGTH_RATIO = 1.5;
/** 一眼看得出的最小长度差（se había ido 10 个字母 vs se fue 5 个，不算泄露） */
export const MIN_CHAR_DIFF = 8;

/**
 * 选项形式泄露（不看题就能猜中）。只拦“一眼可见”的不平行：
 *   1. 只有正确项带逗号 / 分号 / 冒号；
 *   2. 正确项是单个词，三个错误项却都是 3 词以上的短语；
 *   3. 正确项多出 3 个词以上且够长，或多出 2 个词且明显更长（放过 se había ido / fue、se habían marchado / marcharon 这类复合变位）；
 *   4. 正确项是多词短语，字数超过其余平均的 1.5 倍且多出 8 个字母以上（independientemente de / pero 这类）。
 */
export const optionsLeak = (options: string[], answer: string): boolean => {
  if (options.length < 4) return false;
  const others = options.filter((o) => o !== answer);
  if (others.length !== options.length - 1) return false;
  const punct = /[,;:]/;
  if (punct.test(answer) && !others.some((o) => punct.test(o))) return true;
  const aw = words(answer).length;
  const ow = others.map((o) => words(o).length);
  const maxOw = Math.max(...ow);
  const len = charLen(answer);
  if (aw === 1 && Math.min(...ow) >= 3) return true;
  if (aw - maxOw >= 3 && len >= 14) return true;
  if (aw - maxOw >= 2 && len >= 16 && len - Math.max(...others.map(charLen)) >= MIN_CHAR_DIFF) return true;
  if (aw >= 2) {
    const avg = others.reduce((n, o) => n + charLen(o), 0) / others.length;
    if (avg > 0 && len > avg * LENGTH_RATIO && len - avg >= MIN_CHAR_DIFF) return true;
  }
  return false;
};

/** 单选题的选项形式泄露 */
export const optionLengthLeak = (item: Pick<Item, 'format' | 'gaps'>): boolean => {
  if (item.format !== 'choice') return false;
  const gap = item.gaps[0];
  return !!gap?.options && optionsLeak(gap.options, gap.answer);
};

// ---------------------------------------------------------------------------
// 两个选项都对：虚拟式过去时的 -ra / -se 两种形式完全等价
// ---------------------------------------------------------------------------

const RA_TO_SE: [RegExp, string][] = [
  [/ramos$/, 'semos'],
  [/rais$/, 'seis'],
  [/ras$/, 'ses'],
  [/ran$/, 'sen'],
  [/ra$/, 'se'],
];
const toSe = (option: string) =>
  words(fold(option))
    .map((w) => {
      // 只认虚拟式过去时的样子：-ara / -era（-iera、-jera、fuera）及其人称变化（para、cara 这类短词不算）
      if (w.length < 5 || !/[ae](ra|ras|ramos|rais|ran)$/.test(w)) return w;
      for (const [re, to] of RA_TO_SE) if (re.test(w)) return w.replace(re, to);
      return w;
    })
    .join(' ');

/** 选项里同时有同一形式的 -ra 和 -se 写法（hablara / hablase、hubiera ido / hubiese ido）：两个都对 */
export const raSeClash = (options: string[]): boolean => {
  const plain = new Set(options.map((o) => words(fold(o)).join(' ')));
  return options.some((o) => {
    const se = toSe(o);
    return se !== words(fold(o)).join(' ') && plain.has(se);
  });
};

/** 短文选择空的程序检查：空（从 0 开始）→ 问题。返修时原样告诉出题模型。 */
export const passageFlags = (p: Passage): Record<number, string> => {
  const out: Record<number, string> = {};
  if (p.format !== 'choice') return out;
  p.gaps.forEach((g, i) => {
    const opts = g.options || [];
    if (raSeClash(opts)) out[i] = '选项里同时有 -ra 和 -se 两种写法，两个都对';
    else if (optionsLeak(opts, g.answer)) out[i] = '正确选项和其他选项长短、形式不平行，看选项就能猜出答案';
  });
  return out;
};

/** 整篇短文的抄袭比对：去掉所有空的答案和选项后比较 */
/**
 * 短文照搬：题库全是单句题，整篇短文一起比分母太大（照抄一整句也只有百分之几），所以按句子逐句比，取最高分。
 */
export const passageCloneScore = (p: Pick<Passage, 'text' | 'gaps'>, corpus: CloneCorpus): number => {
  const drops = p.gaps.flatMap((g) => [g.answer, ...g.alts, ...(g.options || [])]);
  let best = 0;
  for (const s of p.text.split(/(?<=[.!?…])\s+|\n+/)) if (words(s).length >= 6) best = Math.max(best, corpus.score(s, drops));
  return best;
};

/** 短文词数（不算空） */
export const passageWords = (text: string) => words(text.replace(/___+/g, ' ')).filter((w) => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(w)).length;

// ---------------------------------------------------------------------------
// 防抄袭
// ---------------------------------------------------------------------------

/** 与任一旧题的实义词 3-gram 重合率达到这个值就作废 */
export const CLONE_THRESHOLD = 0.6;

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** 停用词：冠词、介词、连词、代词、助动词与高频动词、高频副词和数量词 */
const STOP_WORDS = `
el la los las lo un una unos unas al del
a ante bajo con contra de desde en entre hacia hasta para por segun sin sobre tras durante mediante excepto salvo
y e o u ni que pero sino aunque porque pues como cuando si mientras donde adonde quien quienes cual cuales cuyo cuya cuyos cuyas cuanto cuanta cuantos cuantas
yo tu el ella ello nosotros nosotras vosotros vosotras ellos ellas usted ustedes me te se nos os le les mi mis tu tus su sus nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras mio mia mios mias tuyo tuya suyo suya suyos suyas conmigo contigo consigo
este esta esto estos estas ese esa eso esos esas aquel aquella aquello aquellos aquellas
ser es son era eran fue fueron sea sean fuera fueran sido siendo soy eres somos sois seria serian sera seran
estar esta estan estaba estaban estuvo estuvieron este esten estuviera estado estoy estamos estas
haber ha han he has hemos habia habian hubo haya hayan hubiera hubieran habra habria hay
tener tiene tienen tenia tenian tuvo tenga tengo tenemos
ir va van iba iban voy vamos vaya
hacer hace hacen hacia hizo haga hago
poder puede pueden podia pudo pueda puedo podemos
querer quiere quieren queria quiso quiero
deber debe deben debia debo
decir dice dicen dijo dijeron diga digo
no si ya muy mas menos tambien tampoco siempre nunca jamas todavia aun bien mal aqui alli ahi alla aca
hoy ayer manana ahora luego despues antes entonces tan tanto tanta tantos tantas todo toda todos todas cada otro otra otros otras
mucho mucha muchos muchas poco poca pocos pocas algo nada alguien nadie alguno alguna algunos algunas ninguno ninguna
mismo misma mismos mismas solo sola vez veces casi asi
`;

/** 高频考试词：触发结构和时间状语本身（同一考点的不同题一定会共有这些词） */
const EXAM_WORDS = `
ojala quiza quizas tal acaso posible probable imposible necesario importante mejor peor raro extrano logico normal natural
verdad cierto seguro evidente claro obvio
creo cree creen creia pienso piensa piensan pensaba dudo duda dudaba espero espera esperaba quiero quiere queria
pido pide pidio pidieron recomiendo recomienda recomendo aconsejo aconseja prohibe prohibio permite permitio
alegra alegro molesta molesto gusta gustaria encanta sorprende preocupa
aunque apenas cuanto luego fin modo manera caso condicion medida
dia dias semana semanas mes meses ano anos noche noches tarde tardes manana mananas fin hora horas momento rato
pasado pasada proximo proxima siguiente ultimo ultima
lunes martes miercoles jueves viernes sabado domingo
`;

const STOP = new Set([...STOP_WORDS.split(/\s+/), ...EXAM_WORDS.split(/\s+/)].filter(Boolean));

const WORD_RE = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu;

/**
 * 题干 → 实义词序列：去掉空格线、选项 / 答案、停用词和高频考试词；
 * 首字母大写的词（人名、地名；句首的也算）统一成 NAME，连在一起的只算一个。
 */
export const contentWords = (text: string, drop: string[] = []): string[] => {
  const t = String(text || '').replace(/[_＿]{2,}/g, ' ');
  // 选项、答案、改错原文：按词边界整段去掉（不区分大小写、不区分重音）
  const dropped = [...new Set(drop.map((d) => fold(String(d || '').trim())).filter((d) => d && d !== '-'))].sort((a, b) => b.length - a.length);
  const out: string[] = [];
  const tokens: { w: string; start: boolean }[] = [];
  let last = -1;
  for (const m of t.matchAll(WORD_RE)) {
    const at = m.index ?? 0;
    const start = last < 0 || /[.!?¿¡:;«"“—]/.test(t.slice(last, at));
    tokens.push({ w: m[0], start });
    last = at + m[0].length;
  }
  // 去掉选项 / 答案片段（可能是多词）
  const folded = tokens.map((x) => fold(x.w));
  const skip = new Array(tokens.length).fill(false);
  for (const d of dropped) {
    const dw = d.split(/\s+/);
    for (let i = 0; i + dw.length <= folded.length; i++) {
      if (dw.every((w, k) => folded[i + k] === w)) for (let k = 0; k < dw.length; k++) skip[i + k] = true;
    }
  }
  tokens.forEach((tok, i) => {
    if (skip[i]) return;
    const f = folded[i];
    // 句首的大写词分不清是人名还是普通词，也当作 NAME（只丢一个词，换来“只换了句首人名”也能识别）
    const isName = /^\p{Lu}/u.test(tok.w) && !STOP.has(f);
    if (isName) {
      if (out[out.length - 1] !== 'NAME') out.push('NAME');
      return;
    }
    if (STOP.has(f) || f.length < 3 || /^\d+$/.test(f)) return;
    out.push(f);
  });
  return out;
};

const ngrams = (ws: string[], n: number): Set<string> => {
  const s = new Set<string>();
  for (let i = 0; i + n <= ws.length; i++) s.add(ws.slice(i, i + n).join(' '));
  return s;
};

/** 题目自己的选项 / 答案 / 改错原文（从题干里去掉） */
const itemDrops = (item: Pick<Item, 'gaps'>): string[] => item.gaps.flatMap((g) => [g.answer, ...(g.alts || []), ...(g.options || []), g.wrong || '']);

interface Entry {
  key: string;
  tri: Set<string>;
  bi: Set<string>;
}

/** 预处理过的比较语料：示范题、题库、最近做过的题、本组已出的题 */
export class CloneCorpus {
  private entries: Entry[] = [];
  private byTri = new Map<string, number[]>();
  private byBi = new Map<string, number[]>();
  private keys = new Set<string>();

  constructor(texts: string[] = []) {
    texts.forEach((t) => this.add(t));
  }

  get size() {
    return this.entries.length;
  }

  add(text: string, drop: string[] = []) {
    const ws = contentWords(text, drop);
    if (ws.length < 2) return;
    const key = ws.join(' ');
    if (this.keys.has(key)) return;
    this.keys.add(key);
    const e: Entry = { key, tri: ngrams(ws, 3), bi: ngrams(ws, 2) };
    const idx = this.entries.push(e) - 1;
    for (const g of e.tri) (this.byTri.get(g) ?? this.byTri.set(g, []).get(g)!).push(idx);
    for (const g of e.bi) (this.byBi.get(g) ?? this.byBi.set(g, []).get(g)!).push(idx);
  }

  addItem(item: Pick<Item, 'text' | 'gaps'>) {
    this.add(item.text, itemDrops(item));
  }

  /**
   * 最高重合率：新题的实义词 3-gram 有多大比例出现在同一道旧题里。
   * 实义词太少（不到 3 个 3-gram）时改用 2-gram；实义词序列完全相同直接算 1。
   */
  score(text: string, drop: string[] = []): number {
    const ws = contentWords(text, drop);
    if (ws.length < 2) return 0;
    if (this.keys.has(ws.join(' '))) return 1;
    const tri = ngrams(ws, 3);
    const useTri = tri.size >= 3;
    const grams = useTri ? tri : ngrams(ws, 2);
    const index = useTri ? this.byTri : this.byBi;
    if (grams.size < 2) return 0;
    const hits = new Map<number, number>();
    for (const g of grams) for (const i of index.get(g) || []) hits.set(i, (hits.get(i) || 0) + 1);
    let best = 0;
    for (const n of hits.values()) best = Math.max(best, n / grams.size);
    return best;
  }
}

const asCorpus = (corpus: string[] | CloneCorpus) => (corpus instanceof CloneCorpus ? corpus : new CloneCorpus(corpus));

export const cloneScore = (item: Pick<Item, 'text' | 'gaps'>, corpus: string[] | CloneCorpus): number => asCorpus(corpus).score(item.text, itemDrops(item));

export const isClone = (item: Pick<Item, 'text' | 'gaps'>, corpus: string[] | CloneCorpus): boolean => cloneScore(item, corpus) >= CLONE_THRESHOLD;
