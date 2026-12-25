// 单词默写的判分。写对的不冤枉：几个义项写全、照抄显示的写法、名词带冠词、形容词写阴性都算对；
// 写错的不放过：漏重音、冠词不对、括号里的半个词都算错。
import { normalizeAnswer, type CheckResult } from './text';
import { senses } from './choice';
import { splitSpanishHeadwordVariants, typeFamily, type Word } from './vocab';

/** 点过“算我对”的写法，记在卡片上 */
type Remembered = string[] | undefined;

// ------------------------------------------------------------------ 西 → 中

const SEP = /[；;，,、/]/;

/** 释义拆成义项；括号里的不拆：“（鸟，禽）落在”是一个义项 */
export const splitSenses = (cn: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of cn) {
    if ('（('.includes(ch)) depth++;
    else if ('）)'.includes(ch)) depth = Math.max(0, depth - 1);
    if (!depth && SEP.test(ch)) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  return [...out, cur].map((x) => x.trim()).filter(Boolean);
};

const bare = (s: string) => s.toLowerCase().replace(/[，。！？；：（）【】《》“”‘’、…·,.;:!?/()\s]/g, '');

/** 词尾的“的”可有可无，副词的“地”也是 */
const withEnding = (f: string, adverb: boolean) => {
  const cut = f === '目的' ? f : f.replace(/(?<=.)的$/, '');
  return (adverb ? [f, cut, f.replace(/(?<=.)地$/, '')] : [f, cut]).filter(Boolean);
};

/** 一个义项的几种写法：括号里的内容写、不写、只写其中一个（诊（所，室）→ 诊所、诊室） */
const keysOf = (sense: string, adverb: boolean): string[] => {
  const m = /（([^）]*)）|\(([^)]*)\)/.exec(sense);
  if (!m) return withEnding(bare(sense), adverb);
  const [head, tail] = [sense.slice(0, m.index), sense.slice(m.index + m[0].length)];
  const inside = (m[1] ?? m[2]).split(SEP).map((x) => x.trim());
  // 诊（所，室）：括号里是词的后半截，不写就不成词
  const half = inside.length > 1 && inside.every((x) => x.length === 1) && head.trim().length === 1 && !tail.trim();
  return [...withEnding(bare(sense), adverb), ...[...(half ? [] : ['']), ...inside].flatMap((x) => keysOf(head + x + tail, adverb))];
};

export const judgeMeaning = (user: string, w: Pick<Word, 'cn' | 'type'>, remembered?: Remembered): CheckResult => {
  const u = bare(user);
  if (!u) return { isCorrect: false };
  const adverb = /adv\./.test(w.type);
  const accepted = new Set(splitSenses(w.cn).flatMap((s) => keysOf(s, adverb)));
  // 自己写了括号的，括号里也要对：轿车（拉美）不是轿车（西班牙）
  const hit = (part: string) => withEnding(bare(part), adverb).some((k) => accepted.has(k));
  const parts = splitSenses(user);
  const words = user.split(/[\s，；、,;/]+/).filter(Boolean);
  if (parts.every(hit) || words.every(hit) || u === bare(w.cn)) return { isCorrect: true };
  if (remembered?.some((x) => bare(x) === u)) return { isCorrect: true };
  if (parts.some(hit) || (u.length >= 2 && [...accepted].some((c) => c.includes(u) || u.includes(c)))) return { isCorrect: false, isFuzzy: true };
  return { isCorrect: false };
};

// ------------------------------------------------------------------ 中 → 西

const ARTICLE = /^(el|la|los|las|un|una|unos|unas)\s+(.+)$/;
/** 重读 a- 开头的阴性名词单数用 el / un：el agua、el hambre */
const STRESSED_A = /^h?(á|a[iu]?(?=[^aeiouáéíóú]+[iu]?[aeo]$))/;
/** 阴阳同形，不加 -a */
const INVARIABLE = /^(marrón|(des)?cortés|montés|afín)$|(ior|mayor|menor|mejor|peor)$/;
/** 单复数同形的名词：lunes、crisis、paraguas（词尾 -s 前的元音不重读；mes、dios、país 不算） */
const SAME_PLURAL = /[aeiouáéíóú].*[^aeiouáéíóú][iu]?[aeiou]s$/;

const feminineOf = (s: string): string => {
  if (/\s/.test(s) || INVARIABLE.test(s)) return '';
  if (/o$/.test(s)) return `${s.slice(0, -1)}a`;
  if (/or$/.test(s)) return `${s}a`;
  const m = /(á|é|í|ó)(n|s)$/.exec(s);
  return m ? `${s.slice(0, -2)}${{ á: 'a', é: 'e', í: 'i', ó: 'o' }[m[1]]}${m[2]}a` : '';
};

const isNoun = (type: string) => /(^|;)([mfs]|adj\.s|amb)\./.test(type);
const isAdjective = (type: string) => /(^|;)(adj|p\.p)\./.test(type);

/** 词条的几种写法：jefe, jefa / abrazar(se) */
const headForms = (es: string) => splitSpanishHeadwordVariants(es).map((x) => normalizeAnswer(x));

/** 这个写法能是阳性、阴性还是都行。成对的词（jefe, jefa）前阳后阴；作名词的形容词看词尾 */
const genderOf = (form: string, w: Pick<Word, 'es' | 'type'>) => {
  const [first, second] = headForms(w.es);
  const m = /(^|;)(m|amb)\./.test(w.type);
  const f = /(^|;)(f|amb)\./.test(w.type);
  if (second && ((m && f) || feminineOf(first) === second)) return { m: form === first, f: form === second };
  if (m || f) return { m, f };
  return { m: form === first, f: form !== first || !feminineOf(first) };
};

/** 名词前的冠词对不对；不对时给出该写的 */
const checkArticle = (article: string, form: string, w: Pick<Word, 'es' | 'type'>): CheckResult => {
  const g = genderOf(form, w);
  const plural = /(^|;)[mf]\.pl\./.test(w.type);
  const el = g.m || (!plural && STRESSED_A.test(form));
  const la = g.f && !(el && !g.m);
  const ok = (/s$/.test(article) === plural || (!plural && SAME_PLURAL.test(form))) && (/^(la|las|una|unas)$/.test(article) ? la : el);
  if (ok) return { isCorrect: true };
  const right = plural ? (g.m ? 'los' : 'las') : el ? 'el' : 'la';
  return { isCorrect: false, msg: `${g.m ? '阳性' : '阴性'}${plural ? '复数' : ''}：${right} ${form}` };
};

/** pool：学过的词，用来查同义词（lengua / idioma）自己的阴阳性 */
export const judgeSpanish = (user: string, w: Pick<Word, 'es' | 'type' | 'acceptedEs'>, remembered?: Remembered, pool: Word[] = []): CheckResult => {
  const typed = normalizeAnswer(user).replace(/^[\s,/]+$/, '');
  if (!typed) return { isCorrect: false };
  const own = headForms(w.es);
  const forms = [...new Set([...w.acceptedEs, ...(w.acceptedEs.length ? [] : [w.es])].flatMap((x) => x.split('/')).map((x) => normalizeAnswer(x)))].filter(Boolean);
  // 词条本身带冠词（la India）：不写也算对
  for (const f of [...forms]) if (ARTICLE.test(f)) forms.push(f.replace(ARTICLE, '$2'));
  const has = (x: string) => forms.includes(normalizeAnswer(x));

  if (has(typed)) return { isCorrect: true, matchedAnswer: typed, ...(own.includes(typed) || !own.length ? {} : { msg: `也作 ${w.es}` }) };
  // 照抄显示的写法：jefe, jefa / abrazar(se)
  const copied = user.split(/[,，/]/).map((x) => x.trim()).filter(Boolean);
  const plain = (x: string) => has(x) || has(x.replace(/\s*\([^)]*\)/g, '')) || has(x.replace(/\((se)\)/gi, '$1'));
  if (typed === normalizeAnswer(w.es) || copied.every(plain)) return { isCorrect: true };
  if (remembered?.some((x) => normalizeAnswer(x) === typed)) return { isCorrect: true };

  // 形容词写了阴性也算
  const feminine = new Map(isAdjective(w.type) ? own.map((x) => [feminineOf(x), x] as const).filter(([f]) => f) : []);
  const all = [...forms, ...feminine.keys()];
  const plainOf = (x: string) => normalizeAnswer(x, { keepAccents: false });

  // 名词带冠词：对了算对，错了提示正确的性；冠词对、只差重音的按只差重音算
  const art = ARTICLE.exec(typed);
  if (art && isNoun(w.type)) {
    const [, article, noun] = art;
    const form = all.includes(noun) ? noun : all.find((f) => plainOf(f) === plainOf(noun));
    if (form) {
      const owners = own.includes(form) || feminine.has(form) ? [w] : pool.filter((v) => isNoun(v.type) && headForms(v.es).includes(form));
      const checks = owners.map((v) => checkArticle(article, form, v));
      const c = checks.find((x) => x.isCorrect) ?? checks[0] ?? { isCorrect: true };
      if (!c.isCorrect) return c;
      if (form !== noun) return { isCorrect: false, isFuzzy: true, matchedAnswer: `${article} ${form}` };
      return feminine.has(form) ? { isCorrect: true, msg: `原形 ${feminine.get(form)}` } : c;
    }
  }

  if (feminine.has(typed)) return { isCorrect: true, msg: `原形 ${feminine.get(typed)}` };
  const near = all.find((f) => plainOf(f) === plainOf(typed));
  return near ? { isCorrect: false, isFuzzy: true, matchedAnswer: near } : { isCorrect: false };
};

/** 写的是另一个词，词性一样，题面上的义项它都有（忍受：aguantar / soportar）。返回那个词；没有返回 null */
export const nearSynonym = (user: string, w: Pick<Word, 'es' | 'cn' | 'type'>, pool: Word[]): Word | null => {
  const typed = normalizeAnswer(user);
  const want = senses(w.cn);
  if (!typed || !want.size) return null;
  return (
    pool.find((v) => {
      if (v.es === w.es || typeFamily(v.type) !== typeFamily(w.type) || !v.acceptedEs.some((x) => normalizeAnswer(x) === typed)) return false;
      const got = senses(v.cn);
      return [...want].every((s) => got.has(s));
    }) || null
  );
};
