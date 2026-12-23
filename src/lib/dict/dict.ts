// 西汉词典：导入文件解析 + 查词（纯函数，不碰 IndexedDB / DOM，方便单元测试）。
//
// 数据来源：Antigravity 从 Wiktionary（kaikki.org）生成的两个文件
//   es-zh.json     { meta, d: { 原形: [{ p 词性, g? 阴阳性, s: [{ z 释义, t? 标签, u? 拿不准 }] }] } }
//   es-forms.json  { 变形: [原形, …] }（也接受 [{ l, t }] 带语法标签的写法）
// 查词顺序：词条本身 → 变形表 → 课本词库 / 课本变位表 → 规则变位倒推 → 去掉附着代词再查。
import { TENSES, deriveFutureImperfect, deriveGerund, deriveParticiple, type TenseId, type VerbObj } from '../spanish/verbs';
import type { Word } from '../spanish/vocab';
import { getVocabCategory } from '../spanish/vocab';
import { stripAccents } from '../spanish/text';

// ------------------------------------------------------------------ 数据结构

export interface DictSense {
  /** 中文释义 */
  z: string;
  /** 中文标签：及物、代词式、拉美… */
  t?: string[];
  /** 1 = 生成时拿不准 */
  u?: 1 | boolean;
}
export interface DictEntry {
  /** 词性（中文缩写：名 动 形 副…） */
  p: string;
  /** 阴阳性：m / f / mf / m/f */
  g?: string;
  s: DictSense[];
}
export interface DictMeta {
  source?: string;
  license?: string;
  built?: string;
  model?: string;
  entries?: number;
}
export type DictMap = Record<string, DictEntry[]>;
export interface FormRef {
  /** 原形 */
  l: string;
  /** 语法标签（可选，英文 kaikki 标签或中文） */
  t?: string[];
}
export type FormsMap = Record<string, FormRef[]>;

export interface DictSummary {
  meta: DictMeta;
  words: number;
  senses: number;
  forms: number;
  importedAt: number;
}

// ------------------------------------------------------------------ 导入

export type ParsedDictFile = { kind: 'dict'; meta: DictMeta; d: DictMap; words: number; senses: number } | { kind: 'forms'; forms: FormsMap; count: number };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 只取对象自己的键：西语里有 constructor 这类和 JS 内置属性同名的词，直接 obj[k] 会拿到函数 */
export const own = <T>(obj: Record<string, T> | null | undefined, k: string): T | undefined =>
  obj && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined;

/** 词头统一写法：小写、NFC。重音保留（sí / si 不是一个词）。 */
export const keyOf = (w: string) => String(w || '').normalize('NFC').trim().toLowerCase();

const cleanSense = (raw: unknown): DictSense | null => {
  if (typeof raw === 'string') return raw.trim() ? { z: raw.trim() } : null;
  if (!isObj(raw)) return null;
  const z = String(raw.z ?? raw.zh ?? '').trim();
  if (!z) return null;
  const tags = Array.isArray(raw.t) ? raw.t.map((x) => String(x).trim()).filter(Boolean) : [];
  const out: DictSense = { z };
  if (tags.length) out.t = tags;
  if (raw.u === 1 || raw.u === true || raw.sure === false) out.u = 1;
  return out;
};

const cleanEntry = (raw: unknown): DictEntry | null => {
  if (!isObj(raw)) return null;
  const senses = (Array.isArray(raw.s) ? raw.s : []).map(cleanSense).filter((x): x is DictSense => !!x);
  if (!senses.length) return null;
  const out: DictEntry = { p: String(raw.p ?? '').trim(), s: senses };
  const g = String(raw.g ?? '').trim();
  if (g) out.g = g;
  return out;
};

const cleanFormRefs = (raw: unknown): FormRef[] => {
  const list = Array.isArray(raw) ? raw : [raw];
  const out: FormRef[] = [];
  for (const x of list) {
    if (typeof x === 'string') {
      if (x.trim()) out.push({ l: keyOf(x) });
    } else if (isObj(x)) {
      const l = keyOf(String(x.l ?? x.lemma ?? ''));
      if (!l) continue;
      const tags = Array.isArray(x.t ?? x.tags) ? ((x.t ?? x.tags) as unknown[]).map((t) => String(t)).filter(Boolean) : [];
      out.push(tags.length ? { l, t: tags } : { l });
    }
  }
  return out;
};

/** 解析一个导入的 JSON（已经 JSON.parse 过）。认不出来时抛出带中文说明的错误。 */
export const parseDictFile = (json: unknown): ParsedDictFile => {
  if (!isObj(json)) throw new Error('文件内容不是 JSON 对象');
  if (isObj(json.d)) {
    const d: DictMap = Object.create(null);
    let senses = 0;
    for (const [w, raw] of Object.entries(json.d)) {
      const k = keyOf(w);
      if (!k) continue;
      const entries = (Array.isArray(raw) ? raw : [raw]).map(cleanEntry).filter((x): x is DictEntry => !!x);
      if (!entries.length) continue;
      d[k] = [...(own(d, k) || []), ...entries];
      senses += entries.reduce((n, e) => n + e.s.length, 0);
    }
    const words = Object.keys(d).length;
    if (!words) throw new Error('词典里没有可用的词条');
    const m = isObj(json.meta) ? json.meta : {};
    const meta: DictMeta = {};
    for (const key of ['source', 'license', 'built', 'model'] as const) if (m[key] != null) meta[key] = String(m[key]).slice(0, 200);
    meta.entries = words;
    return { kind: 'dict', meta, d, words, senses };
  }
  // 变形表：{ 变形: 原形[] }；允许外面再包一层 { forms: … }
  const src = isObj(json.forms) ? json.forms : json;
  const forms: FormsMap = Object.create(null);
  let checked = 0;
  for (const [w, raw] of Object.entries(src)) {
    if (w === 'meta') continue;
    if (checked < 50) {
      checked++;
      const okShape = typeof raw === 'string' || Array.isArray(raw);
      if (!okShape) throw new Error('认不出文件格式：不是词典或变形表');
    }
    const refs = cleanFormRefs(raw);
    const k = keyOf(w);
    if (k && refs.length) forms[k] = refs;
  }
  const count = Object.keys(forms).length;
  if (!count) throw new Error('认不出文件格式：不是词典或变形表');
  return { kind: 'forms', forms, count };
};

// ------------------------------------------------------------------ 显示用的小工具

export const GENDER_LABEL: Record<string, string> = { m: '阳性', f: '阴性', mf: '阴阳同形', 'm/f': '可阳可阴', n: '中性' };
export const genderLabel = (g?: string) => (g ? GENDER_LABEL[g] || g : '');

const REGION_TAGS = new Set(['拉美', '西班牙', '墨西哥', '阿根廷', '哥伦比亚', '智利', '秘鲁', '古巴', '委内瑞拉', '乌拉圭', '加勒比', '中美洲', '安第斯', '美国']);
export const tagTone = (t: string): 'accent' | 'warn' | 'neutral' => (t === '代词式' ? 'accent' : REGION_TAGS.has(t) ? 'warn' : 'neutral');

export const raeUrl = (lemma: string) => `https://dle.rae.es/${encodeURIComponent(lemma)}`;

/** 只留西语字母：去掉两端标点、引号、数字。 */
export const cleanWord = (raw: string): string => {
  const m = String(raw || '')
    .normalize('NFC')
    .match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:-[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)*/);
  return m ? m[0].toLowerCase() : '';
};

/** 去掉元音上的重音（ñ、ü 不动）。 */
const deaccent = (w: string) => w.replace(/[áéíóú]/g, (c) => ({ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' })[c]!);

// ------------------------------------------------------------------ 变位分析

const PERSON_ORD = ['一', '二', '三'];
/** [0,2] → 第一/三人称单数；[3] → 第一人称复数 */
export const personLabel = (persons: number[]): string => {
  const uniq = [...new Set(persons)].sort((a, b) => a - b);
  const part = (xs: number[], num: string) => (xs.length ? `第${xs.map((p) => PERSON_ORD[p % 3]).join('/')}人称${num}` : '');
  return [part(uniq.filter((p) => p < 3), '单数'), part(uniq.filter((p) => p >= 3), '复数')].filter(Boolean).join('；');
};

type Parse = { tense: string; persons: number[] };
const fmtParses = (ps: Parse[]): string[] => {
  const by = new Map<string, number[]>();
  for (const p of ps) by.set(p.tense, [...(by.get(p.tense) || []), ...p.persons]);
  return [...by].map(([tense, persons]) => (persons.length ? `${tense} · ${personLabel(persons)}` : tense));
};

const T = {
  ind: '陈述式现在时',
  pret: '简单过去时',
  impf: '过去未完成时',
  fut: '陈述式将来未完成时',
  cond: '条件式',
  subj: '虚拟式现在时',
  impSubj: '虚拟式过去未完成时',
  imp: '命令式',
  ger: '副动词',
  part: '过去分词',
};

const IND_END = { ar: ['o', 'as', 'a', 'amos', 'áis', 'an'], er: ['o', 'es', 'e', 'emos', 'éis', 'en'], ir: ['o', 'es', 'e', 'imos', 'ís', 'en'] };
const PRET_END = { ar: ['é', 'aste', 'ó', 'amos', 'asteis', 'aron'], er: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'], ir: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'] };
const IMPF_END = { ar: ['aba', 'abas', 'aba', 'ábamos', 'abais', 'aban'], er: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'], ir: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'] };
const SUBJ_END = { ar: ['e', 'es', 'e', 'emos', 'éis', 'en'], er: ['a', 'as', 'a', 'amos', 'áis', 'an'], ir: ['a', 'as', 'a', 'amos', 'áis', 'an'] };
const IMPSUBJ_RA = { ar: ['ara', 'aras', 'ara', 'áramos', 'arais', 'aran'], er: ['iera', 'ieras', 'iera', 'iéramos', 'ierais', 'ieran'], ir: ['iera', 'ieras', 'iera', 'iéramos', 'ierais', 'ieran'] };
const IMPSUBJ_SE = { ar: ['ase', 'ases', 'ase', 'ásemos', 'aseis', 'asen'], er: ['iese', 'ieses', 'iese', 'iésemos', 'ieseis', 'iesen'], ir: ['iese', 'ieses', 'iese', 'iésemos', 'ieseis', 'iesen'] };
const COND_END = ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'];

type VType = 'ar' | 'er' | 'ir';
const verbInfo = (lemma: string): { base: string; stem: string; type: VType } | null => {
  let base = keyOf(lemma).replace(/\(se\)$/, '');
  if (/\s/.test(base)) return null;
  if (base.length > 4 && /(ar|er|ir|ír)se$/.test(base)) base = base.slice(0, -2);
  const plain = base.endsWith('ír') ? base.slice(0, -2) + 'ir' : base;
  const type = plain.endsWith('ar') ? 'ar' : plain.endsWith('er') ? 'er' : plain.endsWith('ir') ? 'ir' : null;
  if (!type || plain.length < 2) return null;
  return { base: plain, stem: base.slice(0, -2), type };
};

export const isVerbLemma = (lemma: string) => !!verbInfo(lemma);

/** 一个动词的（大体规则的）全部单词形式 → 时态 + 人称。将来 / 条件用真实的不规则词干。 */
export const paradigm = (lemma: string): Map<string, Parse[]> => {
  const out = new Map<string, Parse[]>();
  const info = verbInfo(lemma);
  if (!info) return out;
  const { stem, type, base } = info;
  const add = (form: string, tense: string, person: number | null) => {
    if (!form) return;
    const k = keyOf(form);
    const list = out.get(k) || [];
    const hit = list.find((p) => p.tense === tense);
    if (hit) {
      if (person != null && !hit.persons.includes(person)) hit.persons.push(person);
    } else list.push({ tense, persons: person == null ? [] : [person] });
    out.set(k, list);
  };
  const six = (endings: string[], tense: string, prefix = stem) => endings.forEach((e, i) => add(prefix + e, tense, i));
  six(IND_END[type], T.ind);
  six(PRET_END[type], T.pret);
  six(IMPF_END[type], T.impf);
  six(SUBJ_END[type], T.subj);
  six(IMPSUBJ_RA[type], T.impSubj);
  six(IMPSUBJ_SE[type], T.impSubj);
  const fut = deriveFutureImperfect(base, ['-', '-', '-', '-', '-', '-']);
  fut.forEach((f, i) => add(f, T.fut, i));
  const futStem = fut[0] ? fut[0].slice(0, -1) : base;
  COND_END.forEach((e, i) => add(futStem + e, T.cond, i));
  add(stem + IND_END[type][2], T.imp, 1); // tú
  add(base.slice(0, -1) + 'd', T.imp, 4); // vosotros
  deriveGerund(base).forEach((g) => add(g, T.ger, null));
  deriveParticiple(base).forEach((p) => {
    add(p, T.part, null);
    if (p.endsWith('o')) for (const e of ['a', 'os', 'as']) add(p.slice(0, -1) + e, T.part, null);
  });
  return out;
};

// 不规则形式的词尾猜测：只在“已知是这个动词的变形、但规则表里没有”时才用。
const IRREG_ENDINGS: [RegExp, string, number[][]][] = [
  // 虚拟式过去未完成时：fuera, tuviera, dijese…（去掉重音后匹配）
  [/e(ra|se)$/, T.impSubj, [[0, 2]]],
  [/e(ras|ses)$/, T.impSubj, [[1]]],
  [/e(ramos|semos)$/, T.impSubj, [[3]]],
  [/e(rais|seis)$/, T.impSubj, [[4]]],
  [/e(ran|sen)$/, T.impSubj, [[5]]],
  [/(iste)$/, T.pret, [[1]]],
  [/(isteis)$/, T.pret, [[4]]],
  [/(ieron|eron)$/, T.pret, [[5]]],
  [/(uve|ije|ice|ise|upe|use|ude|uje)$/, T.pret, [[0]]],
  [/(uvo|ijo|izo|iso|upo|uso|udo|ujo)$/, T.pret, [[2]]],
  [/ndo$/, T.ger, [[]]],
];
const IRREG_ACCENTED: [RegExp, string, number][] = [
  [/rías$/, T.cond, 1],
  [/ríamos$/, T.cond, 3],
  [/ríais$/, T.cond, 4],
  [/rían$/, T.cond, 5],
  [/ría$/, T.cond, -1],
  [/ré$/, T.fut, 0],
  [/rás$/, T.fut, 1],
  [/rá$/, T.fut, 2],
  [/réis$/, T.fut, 4],
  [/rán$/, T.fut, 5],
];

const guessIrregular = (form: string): Parse[] => {
  for (const [re, tense, p] of IRREG_ACCENTED) if (re.test(form)) return [{ tense, persons: p < 0 ? [0, 2] : [p] }];
  const plain = deaccent(form);
  for (const [re, tense, ps] of IRREG_ENDINGS) if (re.test(plain)) return [{ tense, persons: ps[0] }];
  return [];
};

/** 最常用的不规则动词：每个时态六个人称（按词尾猜会把 era 当成虚拟式、dice 当成过去时） */
const COMMON: Record<string, [string, string][]> = {
  ser: [[T.ind, 'soy eres es somos sois son'], [T.impf, 'era eras era éramos erais eran'], [T.pret, 'fui fuiste fue fuimos fuisteis fueron'], [T.subj, 'sea seas sea seamos seáis sean'], [T.imp, '- sé sea seamos sed sean']],
  ir: [[T.ind, 'voy vas va vamos vais van'], [T.impf, 'iba ibas iba íbamos ibais iban'], [T.pret, 'fui fuiste fue fuimos fuisteis fueron'], [T.subj, 'vaya vayas vaya vayamos vayáis vayan'], [T.imp, '- ve vaya vamos id vayan']],
  estar: [[T.ind, 'estoy estás está estamos estáis están'], [T.subj, 'esté estés esté estemos estéis estén'], [T.imp, '- está esté estemos estad estén']],
  haber: [[T.ind, 'he has ha hemos habéis han'], [T.ind, '- - hay - - -'], [T.subj, 'haya hayas haya hayamos hayáis hayan']],
  dar: [[T.ind, 'doy das da damos dais dan'], [T.pret, 'di diste dio dimos disteis dieron'], [T.subj, 'dé des dé demos deis den'], [T.imp, '- da dé demos dad den']],
  saber: [[T.ind, 'sé sabes sabe sabemos sabéis saben'], [T.subj, 'sepa sepas sepa sepamos sepáis sepan'], [T.imp, '- sabe sepa sepamos sabed sepan']],
  venir: [[T.pret, 'vine viniste vino vinimos vinisteis vinieron']],
  poder: [[T.pret, 'pude pudiste pudo pudimos pudisteis pudieron']],
  reír: [[T.ind, 'río ríes ríe reímos reís ríen'], [T.pret, 'reí reíste rio reímos reísteis rieron'], [T.subj, 'ría rías ría riamos riais rían'], [T.imp, '- ríe ría riamos reíd rían']],
  sonreír: [[T.ind, 'sonrío sonríes sonríe sonreímos sonreís sonríen'], [T.pret, 'sonreí sonreíste sonrió sonreímos sonreísteis sonrieron'], [T.subj, 'sonría sonrías sonría sonriamos sonriáis sonrían'], [T.imp, '- sonríe sonría sonriamos sonreíd sonrían']],
  freír: [[T.ind, 'frío fríes fríe freímos freís fríen'], [T.pret, 'freí freíste frio freímos freísteis frieron'], [T.subj, 'fría frías fría friamos friais frían'], [T.imp, '- fríe fría friamos freíd frían']],
};
const collect = (rows: [string, number][]): Parse[] => {
  const out: Parse[] = [];
  for (const [tense, person] of rows) {
    const hit = out.find((p) => p.tense === tense);
    if (!hit) out.push({ tense, persons: [person] });
    else if (!hit.persons.includes(person)) hit.persons.push(person);
  }
  return out;
};
const commonForm = (form: string, lemma: string): Parse[] => collect((COMMON[lemma] || []).flatMap(([tense, six]) => six.split(' ').flatMap((x, i): [string, number][] => (x === form ? [[tense, i]] : []))));

/** 读音不变、拼写要换：c → qu、g → gu、z → c（-ar 动词在 e 前）；g → j、gu → g、c → z / zc（-er / -ir 动词在 o / a 前） */
const respell = (stem: string, ending: string, type: 'ar' | 'er' | 'ir') => {
  if (type === 'ar') return /^[eé]/.test(ending) ? stem.replace(/c$/, 'qu').replace(/g$/, 'gu').replace(/z$/, 'c') : stem;
  if (!/^[oaáó]/.test(ending)) return stem;
  if (/gu$/.test(stem)) return stem.slice(0, -1);
  return stem.replace(/g$/, 'j').replace(/([nr])c$/, '$1z').replace(/([aeiou])c$/, '$1zc');
};
const VOWEL_CHANGES: [string, string][] = [['', ''], ['e', 'ie'], ['o', 'ue'], ['e', 'i'], ['o', 'u'], ['u', 'ue'], ['i', 'ie']];
/** 词根变音（e → ie、o → ue、e → i、o → u）加拼写变化之后的现在时、虚拟式现在时、简单过去时 */
const changedStem = (form: string, lemma: string): Parse[] => {
  const info = verbInfo(lemma);
  if (!info) return [];
  const { stem, type } = info;
  const stems = VOWEL_CHANGES.flatMap(([from, to]) => {
    const at = from ? stem.lastIndexOf(from) : stem.length;
    return at < 0 ? [] : [stem.slice(0, at) + to + stem.slice(at + from.length)];
  });
  const rows: [string, number][] = [];
  for (const [ends, tense] of [[IND_END[type], T.ind], [SUBJ_END[type], T.subj], [PRET_END[type], T.pret]] as [string[], string][])
    ends.forEach((e, i) => stems.some((s) => respell(s, e, type) + e === form) && rows.push([tense, i]));
  return collect(rows);
};

// kaikki 的英文标签 → 中文
const TAG_TENSES: [string[], string][] = [
  [['imperfect', 'subjunctive'], T.impSubj],
  [['present', 'subjunctive'], T.subj],
  [['future', 'subjunctive'], '虚拟式将来时'],
  [['imperfect', 'indicative'], T.impf],
  [['imperfect'], T.impf],
  [['present', 'indicative'], T.ind],
  [['preterite'], T.pret],
  [['future'], T.fut],
  [['conditional'], T.cond],
  [['imperative'], T.imp],
  [['gerund'], T.ger],
  [['participle'], T.part],
];
const tagsToParse = (tags: string[]): Parse | null => {
  const set = new Set(tags.map((t) => t.toLowerCase()));
  const tense = TAG_TENSES.find(([need]) => need.every((t) => set.has(t)))?.[1];
  if (!tense) {
    // 名词 / 形容词的变形
    const bits = [set.has('feminine') ? '阴性' : '', set.has('plural') ? '复数' : ''].filter(Boolean).join('');
    if (bits) return { tense: bits, persons: [] };
    // 已经是中文标签
    const zh = tags.filter((t) => /[一-鿿]/.test(t));
    return zh.length ? { tense: zh.join(' · '), persons: [] } : null;
  }
  const base = set.has('first-person') ? 0 : set.has('second-person') ? 1 : set.has('third-person') ? 2 : -1;
  const persons = base < 0 ? [] : [base + (set.has('plural') ? 3 : 0)];
  return { tense, persons };
};

/** 名词 / 形容词变形的简单判断 */
const nominalParse = (form: string, lemma: string): Parse | null => {
  if (form === lemma) return null;
  const f = deaccent(form);
  const l = deaccent(lemma);
  if (l.endsWith('o') && f === l.slice(0, -1) + 'as') return { tense: '阴性复数', persons: [] };
  if (l.endsWith('o') && f === l.slice(0, -1) + 'a') return { tense: '阴性', persons: [] };
  if (f === l + 's' || f === l + 'es' || (l.endsWith('z') && f === l.slice(0, -1) + 'ces')) return { tense: '复数', persons: [] };
  if (f === l + 'a') return { tense: '阴性', persons: [] };
  if (f === l + 'as') return { tense: '阴性复数', persons: [] };
  return null;
};

/** form 是 lemma 的什么形式（可能有多种）。 */
export const analyzeForm = (form: string, lemma: string, tags?: string[]): string[] => {
  const f = keyOf(form);
  const l = keyOf(lemma);
  if (f === l) return [];
  if (tags?.length) {
    const p = tagsToParse(tags);
    if (p) return fmtParses([p]);
  }
  if (isVerbLemma(l)) {
    const known = commonForm(f, l);
    if (known.length) return fmtParses(known);
    const table = paradigm(l);
    let hit = table.get(f);
    if (!hit) {
      const plain = deaccent(f);
      for (const [k, v] of table) if (deaccent(k) === plain) hit = [...(hit || []), ...v];
    }
    if (hit?.length) return fmtParses(hit);
    const changed = changedStem(f, l);
    return fmtParses(changed.length ? changed : guessIrregular(f));
  }
  const n = nominalParse(f, l);
  return n ? fmtParses([n]) : [];
};

// ------------------------------------------------------------------ 课本索引

export interface TextbookIndex {
  /** 词头 → 中文释义 + 词性 */
  words: Map<string, { cn: string; type: string }[]>;
  /** 变位形式 → 动词 + 时态 + 人称（来自课本变位表，最准） */
  verbForms: Map<string, { verb: string; tense: TenseId; person: number }[]>;
  verbs: Map<string, string>;
}

const stripPronoun = (form: string) => form.replace(/^(me|te|se|nos|os)\s+/i, '');

export const buildTextbookIndex = (words: Word[], verbs: VerbObj[]): TextbookIndex => {
  const idx: TextbookIndex = { words: new Map(), verbForms: new Map(), verbs: new Map() };
  for (const w of words) {
    for (const es of new Set([...w.acceptedEs, w.es])) {
      const k = keyOf(es.replace(/\(se\)$/, ''));
      if (!k || /\s/.test(k)) continue;
      const list = idx.words.get(k) || [];
      if (!list.some((x) => x.cn === w.cn)) list.push({ cn: w.cn, type: w.type });
      idx.words.set(k, list);
    }
  }
  const tenseIds = TENSES.map((t) => t.id);
  for (const v of verbs) {
    if (v.isVerbPhrase) continue;
    const verb = keyOf(v.verb.replace(/\(se\)$/, ''));
    idx.verbs.set(verb, v.meaning);
    for (const tense of tenseIds) {
      if (!TB_TENSE[tense]) continue;
      const forms = v[tense] || [];
      forms.forEach((raw, person) => {
        for (const part of String(raw).split(/\s*\/\s*/)) {
          const k = keyOf(stripPronoun(part.trim()));
          if (!k || /\s/.test(k) || k === verb) continue;
          const list = idx.verbForms.get(k) || [];
          const p = tense === 'gerund' || tense === 'participle' ? -1 : forms.length === 1 ? 2 : person;
          if (!list.some((x) => x.verb === verb && x.tense === tense && x.person === p)) list.push({ verb, tense, person: p });
          idx.verbForms.set(k, list);
        }
      });
    }
  }
  return idx;
};

// 复合时态和否定命令式是多个词，不进反查表
const TB_TENSE: Partial<Record<TenseId, string>> = {
  conditional: T.cond,
  subjImperfect: T.impSubj,
  subjFuture: '虚拟式将来时',
  indicative: T.ind,
  preterite: T.pret,
  imperfect: T.impf,
  futureImperfect: T.fut,
  imperative: T.imp,
  subjunctive: T.subj,
  gerund: T.ger,
  participle: T.part,
};
// 课本命令式只列 tú / usted / nosotros / vosotros / ustedes 五格
const IMP_PERSON = [1, 2, 3, 4, 5];

// ------------------------------------------------------------------ 查词

export interface LookupSources {
  dict?: DictMap | null;
  forms?: FormsMap | null;
  textbook?: TextbookIndex | null;
}

export interface LookupCandidate {
  lemma: string;
  /** 词典词条（可能为空：词典没导入或没收这个词） */
  entries: DictEntry[];
  /** 课本释义 */
  textbook: string[];
  /** 变位 / 变形说明 */
  parses: string[];
  /** 附着代词，例如 dámelo → me lo */
  clitics?: string;
  /** 标签页上显示的词性 */
  pos: string;
  /** 实际匹配到的词形（去掉附着代词之后），只供内部分析 */
  form?: string;
}

export interface LookupResult {
  query: string;
  candidates: LookupCandidate[];
}

const CLITICS = ['me', 'te', 'se', 'nos', 'os', 'le', 'les', 'lo', 'la', 'los', 'las'];

/** dámelo → [{ base: da, clitics: me lo }]；levantaos → levantad；vámonos → vamos */
export const splitClitics = (w: string): { base: string; clitics: string }[] => {
  const out: { base: string; clitics: string }[] = [];
  const walk = (rest: string, taken: string[]) => {
    if (taken.length) {
      const bases = new Set([rest, deaccent(rest)]);
      if (taken[0] === 'nos') bases.add(deaccent(rest) + 's');
      if (taken[0] === 'os') bases.add(rest + 'd');
      for (const b of bases) if (b.length >= 2) out.push({ base: b, clitics: taken.join(' ') });
    }
    if (taken.length >= 2) return;
    for (const c of CLITICS) if (rest.endsWith(c) && rest.length - c.length >= 2) walk(rest.slice(0, -c.length), [c, ...taken]);
  };
  walk(w, []);
  return out;
};

const shortPos = (type: string) => ({ verb: '动', noun: '名', adj: '形', adv: '副', phrase: '短语', other: '' })[getVocabCategory(type)];

/** 规则变位倒推：hablaban → hablar（只返回词典或课本里真有的动词）。 */
const guessVerbLemmas = (w: string, known: (lemma: string) => boolean): string[] => {
  const out = new Set<string>();
  const plain = deaccent(w);
  const endings = new Set<string>();
  for (const table of [IND_END, PRET_END, IMPF_END, SUBJ_END, IMPSUBJ_RA, IMPSUBJ_SE]) for (const t of ['ar', 'er', 'ir'] as const) table[t].forEach((e) => endings.add(deaccent(e)));
  ['ando', 'iendo', 'yendo', 'ado', 'ada', 'ados', 'adas', 'ido', 'ida', 'idos', 'idas', 'ad', 'ed', 'id'].forEach((e) => endings.add(e));
  for (const e of endings) {
    if (!plain.endsWith(e) || plain.length - e.length < 2) continue;
    const stem = w.slice(0, w.length - e.length);
    for (const inf of ['ar', 'er', 'ir']) {
      const lemma = deaccent(stem) + inf;
      if (known(lemma) && paradigmHas(lemma, w)) out.add(lemma);
    }
  }
  // 将来时 / 条件式：hablaré / hablaría
  for (const e of ['é', 'ás', 'á', 'emos', 'éis', 'án', 'ía', 'ías', 'íamos', 'íais', 'ían']) {
    if (w.endsWith(e)) {
      const lemma = w.slice(0, -e.length);
      if (/(ar|er|ir)$/.test(lemma) && known(lemma)) out.add(lemma);
    }
  }
  return [...out];
};
const paradigmHas = (lemma: string, form: string) => {
  const t = paradigm(lemma);
  if (t.has(form)) return true;
  const p = deaccent(form);
  for (const k of t.keys()) if (deaccent(k) === p) return true;
  return false;
};

export const lookup = (raw: string, src: LookupSources): LookupResult | null => {
  const query = cleanWord(raw);
  if (!query) return null;
  const dict = src.dict || null;
  const forms = src.forms || null;
  const tb = src.textbook || null;
  const cands = new Map<string, LookupCandidate>();
  const known = (lemma: string) => !!(own(dict, lemma) || tb?.words.has(lemma) || tb?.verbs.has(lemma));

  const cand = (lemma: string): LookupCandidate => {
    let c = cands.get(lemma);
    if (!c) {
      c = { lemma, entries: own(dict, lemma) || [], textbook: [], parses: [], pos: '' };
      const tw = tb?.words.get(lemma) || [];
      c.textbook = [...new Set(tw.map((x) => x.cn))];
      if (!c.textbook.length && tb?.verbs.has(lemma)) c.textbook = [tb.verbs.get(lemma)!].filter(Boolean);
      c.pos = c.entries[0]?.p || (tw[0] ? shortPos(tw[0].type) : '') || (tb?.verbs.has(lemma) ? '动' : '');
      cands.set(lemma, c);
    }
    return c;
  };
  const addParses = (c: LookupCandidate, ps: string[]) => {
    for (const p of ps) if (!c.parses.includes(p)) c.parses.push(p);
    if (!c.pos && ps.length && isVerbLemma(c.lemma)) c.pos = '动';
  };

  const collect = (w: string, clitics = '') => {
    const before = cands.size;
    const mark = (c: LookupCandidate) => {
      if (clitics && !c.clitics) c.clitics = clitics;
      if (!c.form) c.form = w;
    };
    // 1. 词条本身
    if (own(dict, w) || tb?.words.has(w) || tb?.verbs.has(w)) mark(cand(w));
    // 2. 变形表
    for (const ref of own(forms, w) || []) {
      if (ref.l === w) {
        mark(cand(w));
        continue;
      }
      const c = cand(ref.l);
      mark(c);
      addParses(c, analyzeForm(w, ref.l, ref.t));
    }
    // 3. 课本变位表（时态和人称最准）
    for (const hit of tb?.verbForms.get(w) || []) {
      const c = cand(hit.verb);
      mark(c);
      const person = hit.person < 0 ? [] : hit.tense === 'imperative' ? [IMP_PERSON[hit.person] ?? hit.person] : [hit.person];
      if (hit.tense === 'imperative' && person[0] !== 1 && person[0] !== 4) {
        addParses(c, fmtParses([{ tense: T.subj, persons: person }]));
      }
      addParses(c, fmtParses([{ tense: TB_TENSE[hit.tense] || hit.tense, persons: person }]));
    }
    // 4. 规则变位倒推 / 名词复数、阴性
    if (cands.size === before) {
      // 名词、形容词的复数 / 阴性先列（casas 先是 casa，再是 casar 的变位）
      const isAdj = (lemma: string) =>
        (own(dict, lemma) || []).some((e) => e.p.includes('形')) || (tb?.words.get(lemma) || []).some((x) => getVocabCategory(x.type) === 'adj');
      const nominal = [w.replace(/es$/, ''), w.replace(/s$/, ''), w.replace(/ces$/, 'z')];
      // -a / -as → -o 只对形容词成立（casas 不是 caso 的阴性）
      if (/as?$/.test(w) && isAdj(w.replace(/as?$/, 'o'))) nominal.push(w.replace(/as?$/, 'o'));
      for (const lemma of new Set(nominal.filter((x) => x && x !== w))) {
        if (!known(lemma) || cands.has(lemma)) continue;
        const p = analyzeForm(w, lemma);
        if (!p.length) continue;
        const c = cand(lemma);
        mark(c);
        addParses(c, p);
      }
      for (const lemma of guessVerbLemmas(w, known)) {
        const c = cand(lemma);
        mark(c);
        addParses(c, analyzeForm(w, lemma));
      }
    }
    return cands.size > before;
  };

  collect(query);
  // 去掉重音再试一次（用户打字漏了重音，或者句首大写丢了重音的情况很少，这里只作兜底）
  if (!cands.size && deaccent(query) !== query) collect(deaccent(query));
  if (!cands.size) for (const { base, clitics } of splitClitics(query)) collect(base, clitics);

  // 对动词候选：如果没有任何变位说明但查询词 ≠ 原形，补一个分析
  for (const c of cands.values()) {
    const form = c.form || query;
    if (!c.parses.length && form !== c.lemma) addParses(c, analyzeForm(form, c.lemma));
  }
  return { query, candidates: [...cands.values()] };
};

/** 给测试和界面用：查询词的去重音形式 */
export const _internal = { deaccent, stripAccents };
