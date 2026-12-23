// 单词默写的判分。写对的不冤枉：几个义项写全、照抄显示的写法、名词带冠词、形容词写阴性都算对；
// 写错的不放过：漏重音、冠词不对、括号里的半个词都算错。
import { normalizeAnswer, type CheckResult } from './text';
import { senses } from './choice';
import { splitSpanishHeadwordVariants, type Word } from './vocab';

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

/** 一个义项的几种写法：括号里的内容写、不写、只写其中一个（诊（所，室）→ 诊所、诊室），词尾的“的”可有可无 */
const keysOf = (sense: string, adverb: boolean): string[] => {
  const m = /（([^）]*)）|\(([^)]*)\)/.exec(sense);
  const forms = [bare(sense)];
  if (m) {
    const [head, tail] = [sense.slice(0, m.index), sense.slice(m.index + m[0].length)];
    for (const inside of ['', ...(m[1] ?? m[2]).split(SEP)]) forms.push(...keysOf(head + inside.trim() + tail, adverb));
  }
  return forms.flatMap((f) => {
    const cut = f === '目的' ? f : f.replace(/(?<=.)的$/, '');
    return adverb ? [f, cut, f.replace(/(?<=.)地$/, '')] : [f, cut];
  }).filter(Boolean);
};

export const judgeMeaning = (user: string, w: Pick<Word, 'cn' | 'type'>, remembered?: Remembered): CheckResult => {
  const u = bare(user);
  if (!u) return { isCorrect: false };
  const adverb = /adv\./.test(w.type);
  const accepted = new Set(splitSenses(w.cn).flatMap((s) => keysOf(s, adverb)));
  const hit = (part: string) => keysOf(part, adverb).some((k) => accepted.has(k));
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
const INVARIABLE = /^(marrón|cortés|montés|afín)$|(ior|mayor|menor|mejor|peor)$/;

const feminineOf = (s: string): string => {
  if (/\s/.test(s) || INVARIABLE.test(s)) return '';
  if (/o$/.test(s)) return `${s.slice(0, -1)}a`;
  if (/or$/.test(s)) return `${s}a`;
  const m = /(á|é|í|ó)(n|s)$/.exec(s);
  return m ? `${s.slice(0, -2)}${{ á: 'a', é: 'e', í: 'i', ó: 'o' }[m[1]]}${m[2]}a` : '';
};

const genderOf = (type: string) => ({ m: /(^|;)m\./.test(type), f: /(^|;)f\./.test(type), plural: /(^|;)[mf]\.pl\./.test(type), noun: /(^|;)([mfs]|adj\.s)\./.test(type) });

/** 这个名词该配的定冠词 */
const articleFor = (noun: string, type: string) => {
  const g = genderOf(type);
  if (g.plural) return g.f ? 'las' : 'los';
  return g.f && !g.m ? (STRESSED_A.test(noun) ? 'el' : 'la') : 'el';
};

export const judgeSpanish = (user: string, w: Pick<Word, 'es' | 'type' | 'acceptedEs'>, remembered?: Remembered): CheckResult => {
  const typed = normalizeAnswer(user);
  if (!typed) return { isCorrect: false };
  const own = splitSpanishHeadwordVariants(w.es).map((x) => normalizeAnswer(x));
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

  // 名词带冠词：对了算对，错了提示正确的性
  const art = ARTICLE.exec(typed);
  const g = genderOf(w.type);
  if (art && g.noun && has(art[2])) {
    if (!own.includes(art[2]) || (!g.m && !g.f)) return { isCorrect: true };
    const right = articleFor(art[2], w.type);
    const feminine = /^(la|las|una|unas)$/.test(art[1]);
    const plural = /s$/.test(art[1]);
    const ok = plural === g.plural && (feminine ? g.f && !(right === 'el' && !g.m) : g.m || right === 'el');
    return ok ? { isCorrect: true } : { isCorrect: false, msg: `${g.f && !g.m ? '阴性' : '阳性'}${g.plural ? '复数' : ''}：${right} ${art[2]}` };
  }

  // 形容词写了阴性
  if (/(^|;)(adj|p\.p)\./.test(w.type)) {
    const base = own.find((x) => feminineOf(x) === typed);
    if (base) return { isCorrect: true, msg: `原形 ${base}` };
  }

  const loose = normalizeAnswer(typed, { keepAccents: false });
  const near = forms.find((f) => normalizeAnswer(f, { keepAccents: false }) === loose);
  return near ? { isCorrect: false, isFuzzy: true, matchedAnswer: near } : { isCorrect: false };
};

/** 写的是另一个词，但题面上的义项它都有（忍受：aguantar / soportar）。返回那个词；没有返回 null */
export const nearSynonym = (user: string, w: Pick<Word, 'es' | 'cn'>, pool: Word[]): Word | null => {
  const typed = normalizeAnswer(user);
  const want = senses(w.cn);
  if (!typed || !want.size) return null;
  return (
    pool.find((v) => {
      if (v.es === w.es || !v.acceptedEs.some((x) => normalizeAnswer(x) === typed)) return false;
      const got = senses(v.cn);
      return [...want].every((s) => got.has(s));
    }) || null
  );
};
