// 动词变位：解析、规则推导、规则性分类、答错诊断。
// 推导规则含 bendecir / desleír 等边界处理，用公开的变位资料核对过（6,700 多个动词）；tests/derive.test.ts 抽查。
import { normalizeAnswer, stripSpanishAccents, type CheckResult } from './text';

export interface VerbObj {
  verb: string;
  meaning: string;
  indicative: string[];
  imperative: string[];
  subjunctive: string[];
  preterite: string[];
  imperfect: string[];
  futureImperfect: string[];
  gerund: string[];
  participle: string[];
  isVerbPhrase: boolean;
  /** 动词表里没有、只补了现在时：note = 课本注的，rule = 按规则变的 */
  derived?: 'note' | 'rule';
  /** 以下由 withDerivedTenses 从上面几列推出（课本表不用多写列） */
  conditional?: string[];
  subjImperfect?: string[];
  subjFuture?: string[];
  perfect?: string[];
  pluperfect?: string[];
  futurePerfect?: string[];
  conditionalPerfect?: string[];
  pastAnterior?: string[];
  subjPerfect?: string[];
  subjPluperfect?: string[];
  imperativeNeg?: string[];
}

export type TenseId =
  | 'indicative'
  | 'preterite'
  | 'imperfect'
  | 'futureImperfect'
  | 'imperative'
  | 'subjunctive'
  | 'gerund'
  | 'participle'
  | 'conditional'
  | 'subjImperfect'
  | 'subjFuture'
  | 'perfect'
  | 'pluperfect'
  | 'futurePerfect'
  | 'conditionalPerfect'
  | 'pastAnterior'
  | 'subjPerfect'
  | 'subjPluperfect'
  | 'imperativeNeg';

export interface Tense {
  id: TenseId;
  label: string;
  fullLabel: string;
  pronouns: string[];
  nonFinite?: boolean;
}

/** 以前的成绩记录里存的是缩写（陈述现、虚拟过……），显示时换成现在的名字 */
const OLD_LABELS: Record<string, TenseId> = { 陈述现: 'indicative', 简过: 'preterite', 过未完: 'imperfect', 将来未完: 'futureImperfect', 虚拟现: 'subjunctive', 条件: 'conditional', 虚拟过: 'subjImperfect', 虚拟将来: 'subjFuture', 现在完成: 'perfect', 过去完成: 'pluperfect', 将来完成: 'futurePerfect', 条件完成: 'conditionalPerfect', 先过去: 'pastAnterior', 虚拟现完: 'subjPerfect', 虚拟过完: 'subjPluperfect', 否定命令: 'imperativeNeg' };
export const tenseTag = (tag: string): string => (OLD_LABELS[tag] ? tenseById(OLD_LABELS[tag])!.label : tag);

const P6 = ['Yo', 'Tú', 'Él/Ella/Usted', 'Nosotros', 'Vosotros', 'Ellos/Ustedes'];

export const TENSES: Tense[] = [
  { id: 'indicative', label: '现在时', fullLabel: '陈述式现在时', pronouns: P6 },
  { id: 'preterite', label: '简单过去时', fullLabel: '简单过去时', pronouns: P6 },
  { id: 'imperfect', label: '过去未完成时', fullLabel: '过去未完成时', pronouns: P6 },
  { id: 'futureImperfect', label: '将来时', fullLabel: '陈述式将来未完成时', pronouns: P6 },
  { id: 'imperative', label: '命令式', fullLabel: '命令式', pronouns: ['Tú', 'Usted', 'Nosotros', 'Vosotros', 'Ustedes'] },
  { id: 'subjunctive', label: '虚拟式现在时', fullLabel: '虚拟式现在时', pronouns: P6 },
  { id: 'gerund', label: '副动词', fullLabel: '副动词 Gerundio', pronouns: ['非谓语'], nonFinite: true },
  { id: 'participle', label: '过去分词', fullLabel: '过去分词 Participio', pronouns: ['非谓语'], nonFinite: true },
  { id: 'conditional', label: '条件式', fullLabel: '简单条件式', pronouns: P6 },
  { id: 'subjImperfect', label: '虚拟式过去时', fullLabel: '虚拟式过去时', pronouns: P6 },
  { id: 'subjFuture', label: '虚拟式将来时', fullLabel: '虚拟式将来时', pronouns: P6 },
  { id: 'perfect', label: '现在完成时', fullLabel: '陈述式现在完成时', pronouns: P6 },
  { id: 'pluperfect', label: '过去完成时', fullLabel: '陈述式过去完成时', pronouns: P6 },
  { id: 'futurePerfect', label: '将来完成时', fullLabel: '陈述式将来完成时', pronouns: P6 },
  { id: 'conditionalPerfect', label: '复合条件式', fullLabel: '复合条件式', pronouns: P6 },
  { id: 'pastAnterior', label: '先过去时', fullLabel: '先过去时', pronouns: P6 },
  { id: 'subjPerfect', label: '虚拟式现在完成时', fullLabel: '虚拟式现在完成时', pronouns: P6 },
  { id: 'subjPluperfect', label: '虚拟式过去完成时', fullLabel: '虚拟式过去完成时', pronouns: P6 },
  { id: 'imperativeNeg', label: '否定命令式', fullLabel: '否定命令式', pronouns: ['Tú', 'Usted', 'Nosotros', 'Vosotros', 'Ustedes'] },
];

/** 一格里有两种写法（虚拟式过去时 -ra / -se）用 " / " 隔开 */
export const ALT_SEP = ' / ';
export const alternatives = (form: string): string[] => (form || '').split('/').map((s) => s.trim()).filter(Boolean);

// ---------------------------------------------------------------------------
// 推导时态：条件式和将来时同词根；虚拟式过去 / 将来由简单过去时第三人称复数去掉 -ron 得到；
// 复合时态 = haber + 过去分词；否定命令式 = no + 虚拟式现在时。代词式动词的代词照搬同一人称的原形式。
// ---------------------------------------------------------------------------

type CompoundTense = 'perfect' | 'pluperfect' | 'futurePerfect' | 'conditionalPerfect' | 'pastAnterior' | 'subjPerfect' | 'subjPluperfect';
const HABER: Record<CompoundTense, string[]> = {
  perfect: ['he', 'has', 'ha', 'hemos', 'habéis', 'han'],
  pluperfect: ['había', 'habías', 'había', 'habíamos', 'habíais', 'habían'],
  futurePerfect: ['habré', 'habrás', 'habrá', 'habremos', 'habréis', 'habrán'],
  conditionalPerfect: ['habría', 'habrías', 'habría', 'habríamos', 'habríais', 'habrían'],
  pastAnterior: ['hube', 'hubiste', 'hubo', 'hubimos', 'hubisteis', 'hubieron'],
  subjPerfect: ['haya', 'hayas', 'haya', 'hayamos', 'hayáis', 'hayan'],
  subjPluperfect: ['hubiera', 'hubieras', 'hubiera', 'hubiéramos', 'hubierais', 'hubieran'],
};
const HUBIESE = ['hubiese', 'hubieses', 'hubiese', 'hubiésemos', 'hubieseis', 'hubiesen'];
const FUT_END = ['é', 'ás', 'á', 'emos', 'éis', 'án'];
const COND_END = ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'];
const ACUTE: Record<string, string> = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú' };

/** "se me ocurrió" → ["se me ", "ocurrió"] */
const splitLast = (form: string): [string, string] => {
  const f = alternatives(form)[0] || '';
  const at = f.lastIndexOf(' ');
  return at < 0 ? ['', f] : [f.slice(0, at + 1), f.slice(at + 1)];
};
/** 词干最后一个元音加重音：tuvie → tuvié（用于 -ramos / -semos / -remos） */
const stressLast = (stem: string) => {
  for (let i = stem.length - 1; i >= 0; i--) if (ACUTE[stem[i]]) return stem.slice(0, i) + ACUTE[stem[i]] + stem.slice(i + 1);
  return stem;
};
/** se me ocurre / se te ocurre…：各人称的动词部分完全一样时，按第三人称单数变 */
const fixedThird = (forms: string[]) => forms.length >= 6 && forms.every((f) => splitLast(f)[1] === splitLast(forms[0])[1]);
/** 只有一个形式的无人称动词（llueve）放在第三人称 */
const personsOf = (forms: string[]) => (forms.length === 1 ? [2] : forms.length >= 6 ? [0, 1, 2, 3, 4, 5] : []);

const deriveConditional = (v: VerbObj): string[] => {
  const fut = v.futureImperfect || [];
  // 按词尾换（不按人称）：se me ocurrirá 这种“与格代词 + 第三人称”的也能换对
  return personsOf(fut).map((_, k) => {
    const [pre, last] = splitLast(fut[k]);
    const e = [...FUT_END.keys()].sort((a, b) => FUT_END[b].length - FUT_END[a].length).find((i) => last.endsWith(FUT_END[i]));
    return e == null ? '' : `${pre}${last.slice(0, -FUT_END[e].length)}${COND_END[e]}`;
  });
};

/** 虚拟式过去 / 将来的词干：tuvieron → tuvie；无人称动词用第三人称单数 llovió → llovie */
const pastSubjStem = (v: VerbObj): string | null => {
  const pret = v.preterite || [];
  if (pret.length >= 6) {
    const last = splitLast(pret[5])[1];
    if (last.endsWith('ron')) return last.slice(0, -3);
  }
  if (pret.length) {
    const last = splitLast(pret[pret.length >= 6 ? 2 : 0])[1];
    if (/[iy]ó$/.test(last)) return last.slice(0, -1) + 'e';
    if (last.endsWith('ó')) return last.slice(0, -1) + 'a';
    if (last.endsWith('e')) return last; // fue
  }
  return null;
};

const deriveFromPast = (v: VerbObj, endings: string[][]): string[] => {
  const stem = pastSubjStem(v);
  const pret = v.preterite || [];
  if (!stem) return [];
  return personsOf(pret).map((p, k) => {
    const pre = splitLast(pret[k])[0];
    const q = fixedThird(pret) ? 2 : p;
    return endings.map((e) => `${pre}${q === 3 ? stressLast(stem) : stem}${e[q]}`).join(ALT_SEP);
  });
};

const RA = ['ra', 'ras', 'ra', 'ramos', 'rais', 'ran'];
const SE = ['se', 'ses', 'se', 'semos', 'seis', 'sen'];
const RE = ['re', 'res', 're', 'remos', 'reis', 'ren'];

const deriveCompound = (v: VerbObj, tense: CompoundTense): string[] => {
  const parts = alternatives(v.participle?.[0] || '');
  const base = v.indicative || [];
  if (!parts.length) return [];
  const third = fixedThird(base);
  return personsOf(base).map((p0, k) => {
    const p = third ? 2 : p0;
    const pre = splitLast(base[k])[0];
    const aux = tense === 'subjPluperfect' ? [HABER[tense][p], HUBIESE[p]] : [HABER[tense][p]];
    return aux.flatMap((h) => parts.map((part) => `${pre}${h} ${part}`)).join(ALT_SEP);
  });
};

const deriveImperativeNeg = (v: VerbObj): string[] => {
  const s = v.subjunctive || [];
  return s.length >= 6 ? [1, 2, 3, 4, 5].map((i) => (s[i] ? `no ${s[i]}` : '')) : [];
};

/** 补上推导出来的时态（已有的不覆盖） */
export const withDerivedTenses = (v: VerbObj): VerbObj => {
  if (v.isVerbPhrase) return v;
  const out: VerbObj = { ...v };
  out.conditional ??= deriveConditional(v);
  out.subjImperfect ??= deriveFromPast(v, [RA, SE]);
  out.subjFuture ??= deriveFromPast(v, [RE]);
  for (const t of Object.keys(HABER) as CompoundTense[]) out[t] ??= deriveCompound(v, t);
  out.imperativeNeg ??= deriveImperativeNeg(v);
  return out;
};

export const tenseById = (id: string): Tense | undefined => TENSES.find((t) => t.id === id);

export const PRONOUNS_DISPLAY = ['yo', 'tú', 'él / usted', 'nosotros', 'vosotros', 'ellos / ustedes'];
export const EXPERIENCER_PRONOUNS = ['A mí', 'A ti', 'A él/ella/usted', 'A nosotros', 'A vosotros', 'A ellos/ellas/ustedes'];

const FUTURE_IMPERFECT_ENDINGS = ['é', 'ás', 'á', 'emos', 'éis', 'án'];
const FUTURE_REFLEXIVE_PRONOUNS = ['me ', 'te ', 'se ', 'nos ', 'os ', 'se '];
const FUTURE_IRREGULAR_STEMS: Record<string, string> = {
  decir: 'dir',
  hacer: 'har',
  haber: 'habr',
  poder: 'podr',
  poner: 'pondr',
  querer: 'querr',
  saber: 'sabr',
  salir: 'saldr',
  tener: 'tendr',
  venir: 'vendr',
  caber: 'cabr',
  valer: 'valdr',
};
// bendecir / maldecir 的将来时是规则的（bendeciré），必须先于 -decir 复合词干匹配拦下。
const FUTURE_REGULAR_OVERRIDES = new Set(['bendecir', 'maldecir']);
const FUTURE_COMPOUND_STEMS: [string, string][] = [
  ['decir', 'dir'],
  ['hacer', 'har'],
  ['facer', 'far'],
  ['poner', 'pondr'],
  ['tener', 'tendr'],
  ['venir', 'vendr'],
  ['salir', 'saldr'],
  ['valer', 'valdr'],
  ['caber', 'cabr'],
];

export const isVerbPhrase = (lemma: string): boolean => /[\s+]/.test((lemma || '').trim());

const normalizeFutureBase = (base: string): string => {
  const lower = base.trim().toLowerCase();
  return lower.endsWith('ír') ? lower.slice(0, -2) + 'ir' : lower;
};

const getFutureStem = (base: string): string => {
  const normalized = normalizeFutureBase(base);
  if (FUTURE_REGULAR_OVERRIDES.has(normalized)) return normalized;
  if (FUTURE_IRREGULAR_STEMS[normalized]) return FUTURE_IRREGULAR_STEMS[normalized];
  for (const [ending, replacement] of FUTURE_COMPOUND_STEMS) {
    if (normalized.length >= ending.length && normalized.endsWith(ending)) {
      return normalized.slice(0, -ending.length) + replacement;
    }
  }
  return normalized;
};

export const deriveFutureImperfect = (lemma: string, indicativeForms: string[] = []): string[] => {
  const rawLemma = (lemma || '').trim();
  if (!rawLemma || isVerbPhrase(rawLemma) || indicativeForms.length === 0) return [];
  let base = rawLemma.replace(/\(se\)$/i, '').trim().toLowerCase();
  const reflexive = base.endsWith('se') && !isVerbPhrase(base);
  if (reflexive) base = base.slice(0, -2);
  if (!/(ar|er|ir|ír)$/i.test(base)) return [];
  const stem = getFutureStem(base);
  if (indicativeForms.length === 1) {
    return [`${reflexive ? FUTURE_REFLEXIVE_PRONOUNS[2] : ''}${stem}${FUTURE_IMPERFECT_ENDINGS[2]}`];
  }
  return FUTURE_IMPERFECT_ENDINGS.map((ending, idx) => `${reflexive ? FUTURE_REFLEXIVE_PRONOUNS[idx] : ''}${stem}${ending}`);
};

const NONFINITE_IRREGULAR_GERUNDS: Record<string, string> = {
  decir: 'diciendo',
  dormir: 'durmiendo',
  morir: 'muriendo',
  poder: 'pudiendo',
  ir: 'yendo',
  oir: 'oyendo',
  oír: 'oyendo',
  reir: 'riendo',
  reír: 'riendo',
  freir: 'friendo',
  freír: 'friendo',
};
/** 按词尾认。不变的不在里面：agredir → agrediendo、sumergir → sumergiendo */
const NONFINITE_GERUND_E_TO_I = [
  'pedir', 'medir', 'ervir', 'entir', 'ertir', 'erir', 'estir', 'etir', 'eguir', 'erguir',
  'elegir', 'colegir', 'regir', 'rendir', 'gemir', 'concebir', 'eñir', 'venir',
];
const NONFINITE_GERUND_O_TO_U = ['dormir', 'morir'];

interface NonFiniteInfo {
  base: string;
  plainBase: string;
  stem: string;
  plainStem: string;
  type: 'ar' | 'er' | 'ir';
  reflexive: boolean;
}

// -eír 类（reír / sonreír / desleír …）副动词：词干末 e 被 iendo 吸收（sonriendo / desliendo）。
const isEIStemVerb = (info: NonFiniteInfo | null): boolean =>
  !!info && /ír$/i.test(info.base || '') && /e$/i.test(info.plainStem || '');
const deriveEIStemGerund = (info: NonFiniteInfo): string => `${(info.plainStem || '').replace(/e$/i, '')}iendo`;

/** 按词尾匹配，长的优先：inscribir 走 scribir，corromper 走它自己 */
const NONFINITE_IRREGULAR_PARTICIPLES: Record<string, string> = {
  abrir: 'abierto',
  cubrir: 'cubierto',
  decir: 'dicho',
  bendecir: 'bendecido',
  maldecir: 'maldecido',
  scribir: 'scrito',
  hacer: 'hecho',
  facer: 'fecho',
  morir: 'muerto',
  poner: 'puesto',
  pudrir: 'podrido',
  resolver: 'resuelto',
  solver: 'suelto',
  romper: 'roto',
  corromper: 'corrompido',
  ver: 'visto',
  volver: 'vuelto',
};
/** 规则和不规则两种都对（DLE） */
const NONFINITE_DOUBLE_PARTICIPLES: Record<string, string> = {
  freir: 'frito / freído',
  sofreir: 'sofrito / sofreído',
  imprimir: 'impreso / imprimido',
  proveer: 'provisto / proveído',
};

const getNonFiniteInfo = (lemma: string): NonFiniteInfo | null => {
  const rawLemma = (lemma || '').trim();
  if (!rawLemma || isVerbPhrase(rawLemma)) return null;
  let base = rawLemma.replace(/\(se\)$/i, '').trim().toLowerCase();
  const reflexive = base.endsWith('se') && !isVerbPhrase(base);
  if (reflexive) base = base.slice(0, -2);
  base = base.endsWith('ír') ? base : normalizeFutureBase(base);
  const plainBase = stripSpanishAccents(base);
  const type = plainBase.endsWith('ar') ? 'ar' : plainBase.endsWith('er') ? 'er' : plainBase.endsWith('ir') ? 'ir' : null;
  if (!type) return null;
  return { base, plainBase, stem: base.slice(0, -2), plainStem: plainBase.slice(0, -2), type, reflexive };
};

const addReflexiveToGerund = (gerund: string, reflexive: boolean): string => {
  if (!reflexive) return gerund;
  if (gerund.endsWith('ando')) return gerund.slice(0, -4) + 'ándose';
  if (gerund.endsWith('iendo')) return gerund.slice(0, -5) + 'iéndose';
  if (gerund.endsWith('yendo')) return gerund.slice(0, -5) + 'yéndose';
  return `${gerund}se`;
};

const getSuffixReplacement = (plainBase: string, replacements: Record<string, string>): string | null => {
  const matches = Object.entries(replacements)
    .filter(([ending]) => plainBase === ending || (ending.length > 2 && plainBase.endsWith(ending)))
    .sort((a, b) => b[0].length - a[0].length);
  if (!matches.length) return null;
  const [ending, replacement] = matches[0];
  return plainBase.slice(0, -ending.length) + replacement;
};

const deriveRegularGerund = (lemma: string): string[] => {
  const info = getNonFiniteInfo(lemma);
  if (!info) return [];
  const form = info.type === 'ar' ? `${info.stem}ando` : `${info.stem}iendo`;
  return [addReflexiveToGerund(form, info.reflexive)];
};

/** 简单过去时第三人称单数和副动词是同一个变音：convirtió → convirtiendo，leyó → leyendo，riñó → riñendo */
const gerundFromPreterite = (third: string): string => {
  const p = splitLast(third || '')[1];
  if (/yó$/.test(p)) return `${p.slice(0, -2)}yendo`;
  if (/(ñ|ll)ó$/.test(p)) return `${p.slice(0, -1)}endo`;
  if (/ió$/.test(p)) return `${p.slice(0, -2)}iendo`;
  return '';
};

/** 副动词。preterite：简单过去时（词库里有就给），比只看原形可靠 */
export const deriveGerund = (lemma: string, preterite: string[] = []): string[] => {
  const info = getNonFiniteInfo(lemma);
  if (!info) return [];
  let form: string | null = info.type === 'ar' || isEIStemVerb(info) ? null : gerundFromPreterite(preterite.length === 1 ? preterite[0] : preterite[2] || '') || null;
  form ??= getSuffixReplacement(info.plainBase, NONFINITE_IRREGULAR_GERUNDS);
  if (!form && info.type !== 'ar') {
    if (isEIStemVerb(info)) {
      form = deriveEIStemGerund(info);
    } else if (NONFINITE_GERUND_E_TO_I.some((ending) => info.base.endsWith(ending))) {
      form = `${info.stem.replace(/e([^e]*)$/, 'i$1')}iendo`;
    } else if (NONFINITE_GERUND_O_TO_U.some((ending) => info.plainBase === ending || info.plainBase.endsWith(ending))) {
      form = `${info.plainStem.replace(/o([^o]*)$/, 'u$1')}iendo`;
    } else if (/([aeo]|[^gq]u|ü)$/i.test(info.stem.normalize('NFC').replace(/[áéó]$/i, stripSpanishAccents))) {
      // distinguir、delinquir 的 u 不发音：照规则加 -iendo；argüir → arguyendo
      form = `${info.stem.replace(/ü$/, 'u')}yendo`;
    }
  }
  if (!form) form = info.type === 'ar' ? `${info.stem}ando` : `${info.stem}iendo`;
  form = form.replace(/(ñ|ll)iendo$/, '$1endo');
  return [addReflexiveToGerund(form, info.reflexive)];
};

const deriveRegularParticiple = (lemma: string): string[] => {
  const info = getNonFiniteInfo(lemma);
  if (!info) return [];
  if (info.type === 'ar') return [`${info.stem}ado`];
  // leído / caído / oído 要重音；-uir 动词（construido）和 gu 二合字母（conseguido）不要
  const ending = /[aeo]$/i.test(stripSpanishAccents(info.stem)) ? 'ído' : 'ido';
  return [`${info.stem}${ending}`];
};

export const deriveParticiple = (lemma: string): string[] => {
  const info = getNonFiniteInfo(lemma);
  if (!info) return [];
  if (NONFINITE_DOUBLE_PARTICIPLES[info.plainBase]) return [NONFINITE_DOUBLE_PARTICIPLES[info.plainBase]];
  const irregular = getSuffixReplacement(info.plainBase, NONFINITE_IRREGULAR_PARTICIPLES);
  // -ver 结尾只有 ver 一族是 visto；atrever / llover / mover / remover 都是规则的
  if (irregular && !(irregular.endsWith('visto') && !/^(ver|prever|rever|entrever|antever)$/.test(info.plainBase))) return [irregular];
  return deriveRegularParticiple(lemma);
};

export const parseVerbData = (raw: string): VerbObj[] => {
  if (!raw) return [];
  const lines = raw.trim().split('\n');
  return lines
    .map((line): VerbObj | null => {
      if (!line.trim()) return null;
      let parts: string[];
      if (line.includes('|')) parts = line.split('|');
      else if (line.includes('\t')) parts = line.split('\t');
      else parts = line.split(/ {2,}/);
      parts = parts.map((p) => p.trim());
      if (parts.length < 3) return null;
      const parseConj = (str: string | undefined): string[] => {
        if (!str || str === '-' || str === '""' || str === '—') return [];
        return str.replace(/[()]/g, '').split(',').map((s) => s.trim());
      };
      const indicative = parseConj(parts[2]);
      const futureImperfect = parts[7] ? parseConj(parts[7]) : deriveFutureImperfect(parts[0], indicative);
      const preterite = parseConj(parts[5]);
      const written = (x: string | undefined) => (x && x !== '-' ? [parseConj(x).filter(Boolean).join(ALT_SEP)] : null);
      const gerund = written(parts[8]) || deriveGerund(parts[0], preterite);
      const participle = written(parts[9]) || deriveParticiple(parts[0]);
      return {
        verb: parts[0],
        meaning: parts[1],
        indicative,
        imperative: parseConj(parts[3]),
        subjunctive: parseConj(parts[4]),
        preterite,
        imperfect: parseConj(parts[6]),
        futureImperfect,
        gerund,
        participle,
        isVerbPhrase: isVerbPhrase(parts[0]),
      };
    })
    .filter((item): item is VerbObj => item !== null)
    .map(withDerivedTenses);
};

type RegularTense = 'indicative' | 'preterite' | 'imperfect' | 'futureImperfect' | 'subjunctive' | 'gerund' | 'participle';
const REGULARITY_TENSES: RegularTense[] = ['indicative', 'preterite', 'imperfect', 'futureImperfect', 'subjunctive', 'gerund', 'participle'];
const REGULAR_CONJUGATION_ENDINGS: Record<string, Record<'ar' | 'er' | 'ir', string[]>> = {
  indicative: {
    ar: ['o', 'as', 'a', 'amos', 'áis', 'an'],
    er: ['o', 'es', 'e', 'emos', 'éis', 'en'],
    ir: ['o', 'es', 'e', 'imos', 'ís', 'en'],
  },
  preterite: {
    ar: ['é', 'aste', 'ó', 'amos', 'asteis', 'aron'],
    er: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'],
    ir: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'],
  },
  imperfect: {
    ar: ['aba', 'abas', 'aba', 'ábamos', 'abais', 'aban'],
    er: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'],
    ir: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'],
  },
  futureImperfect: {
    ar: FUTURE_IMPERFECT_ENDINGS,
    er: FUTURE_IMPERFECT_ENDINGS,
    ir: FUTURE_IMPERFECT_ENDINGS,
  },
  subjunctive: {
    ar: ['e', 'es', 'e', 'emos', 'éis', 'en'],
    er: ['a', 'as', 'a', 'amos', 'áis', 'an'],
    ir: ['a', 'as', 'a', 'amos', 'áis', 'an'],
  },
};

const getRegularVerbInfo = (lemma: string) => {
  const rawLemma = (lemma || '').trim();
  if (!rawLemma || isVerbPhrase(rawLemma)) return null;
  let base = rawLemma.replace(/\(se\)$/i, '').trim().toLowerCase();
  const reflexive = base.endsWith('se') && !isVerbPhrase(base);
  if (reflexive) base = base.slice(0, -2);
  base = normalizeFutureBase(base);
  const type = base.endsWith('ar') ? 'ar' : base.endsWith('er') ? 'er' : base.endsWith('ir') ? 'ir' : null;
  if (!type) return null;
  return { base, stem: base.slice(0, -2), type: type as 'ar' | 'er' | 'ir', reflexive };
};

export const buildRegularForms = (lemma: string, tense: string): string[] => {
  if (tense === 'gerund') return deriveRegularGerund(lemma);
  if (tense === 'participle') return deriveRegularParticiple(lemma);
  const info = getRegularVerbInfo(lemma);
  const endings = info ? REGULAR_CONJUGATION_ENDINGS[tense]?.[info.type] : null;
  if (!info || !endings) return [];
  const forms = endings.map((ending) => (tense === 'futureImperfect' ? `${info.base}${ending}` : `${info.stem}${ending}`));
  return info.reflexive ? forms.map((form, idx) => `${FUTURE_REFLEXIVE_PRONOUNS[idx]}${form}`) : forms;
};

const matchesRegularForms = (actualForms: string[] = [], regularForms: string[] = []): boolean => {
  if (!actualForms.length || !regularForms.length) return true;
  if (actualForms.length === 1 && regularForms.length >= 3) return actualForms[0] === regularForms[2];
  return actualForms.length === regularForms.length && actualForms.every((form, idx) => form === regularForms[idx]);
};

export const classifyVerbRegularity = (verbObj: VerbObj | null) => {
  if (!verbObj || verbObj.isVerbPhrase) return { isIrregular: false, irregularTenses: [] as RegularTense[] };
  const irregularTenses = REGULARITY_TENSES.filter(
    (tense) => !matchesRegularForms(verbObj[tense], buildRegularForms(verbObj.verb, tense)),
  );
  return { isIrregular: irregularTenses.length > 0, irregularTenses };
};

/**
 * 单词页用：在各词库的动词表里找这个词的变位。先按原样找（fijarse 有自己的一条，不拿 fijar 的顶），再去掉 se 找。
 * 都没有时只给现在时：课本注了就用课本的（derived: note），没注按规则变（derived: rule）；其他时态推不准，不给。
 */
export const findOrBuildVerbObject = (lemma: string, meaning: string, conjugationNote: string, verbLists: VerbObj[][] = []): VerbObj | null => {
  const rawLemma = (lemma || '').trim();
  if (!rawLemma) return null;
  const plain = (s: string) => (s || '').toLowerCase().replace(/\(se\)$/i, '').trim();
  const bare = (s: string) => plain(s).replace(/se$/, '');
  const find = (key: (s: string) => string) => verbLists.map((list) => list.find((v) => v && key(v.verb) === key(rawLemma))).find(Boolean) || null;
  const exact = find(plain);
  if (exact) return exact;
  const note = (conjugationNote || '').replace(/[()]/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  if (note.length < 6) {
    const same = find(bare);
    if (same) return same;
  }
  const indicative = note.length >= 6 ? note : buildRegularForms(rawLemma, 'indicative');
  if (!indicative.length) return null;
  return { verb: rawLemma, meaning: meaning || '', indicative, preterite: [], imperfect: [], futureImperfect: [], imperative: [], subjunctive: [], gerund: [], participle: [], isVerbPhrase: isVerbPhrase(rawLemma), derived: note.length >= 6 ? 'note' : 'rule' };
};

/** 某个时态某个人称的变位；只有一个形式的（如无人称动词）放在第三人称位置。 */
export const formAt = (verbObj: VerbObj, tense: TenseId, idx: number): string => {
  const forms = verbObj[tense] || [];
  if (forms.length === 1 && tense !== 'gerund' && tense !== 'participle') return idx === 2 ? forms[0] : '';
  return forms[idx] || '';
};

// ---------------------------------------------------------------------------
// 答错诊断
// ---------------------------------------------------------------------------

export interface VerbQuestionLike {
  correct: string;
  typeId: TenseId;
  pIndex: number;
  verbObj?: VerbObj;
}

export interface Diagnosis extends CheckResult {
  kind?: 'accent' | 'stem' | 'person' | 'tense' | 'regular' | 'pronoun';
  /** 词根变音类型，如 “e → ie” */
  stemChange?: string;
}

const STEM_CHANGES: { from: string; to: string; label: string }[] = [
  { from: 'e', to: 'ie', label: 'e → ie' },
  { from: 'o', to: 'ue', label: 'o → ue' },
  { from: 'u', to: 'ue', label: 'u → ue' },
  { from: 'e', to: 'i', label: 'e → i' },
  { from: 'e', to: 'ye', label: 'e → ye' },
  { from: 'o', to: 'u', label: 'o → u' },
  { from: 'i', to: 'y', label: 'i → y' },
];

/**
 * 找出“用户只是没做某个词根变音”的情况。
 * 旧版用 replace(/i/g,'e') 把所有 i 都换掉，像 pidiendo 这种多个 i 的词就认不出来；
 * 这里逐个位置尝试，只还原一处变音；stemEnd 之后是词尾，不算（admitemos 是词尾写错）。
 */
const findStemChange = (correctPlain: string, userPlain: string, stemEnd: number): string | null => {
  for (const change of STEM_CHANGES) {
    let at = correctPlain.indexOf(change.to);
    while (at !== -1) {
      const reverted = correctPlain.slice(0, at) + change.from + correctPlain.slice(at + change.to.length);
      // y 顶替的是词尾的 i（leyó），紧跟在词干后面
      if (reverted === userPlain && at < stemEnd + (change.to === 'y' ? 1 : 0)) return change.label;
      at = correctPlain.indexOf(change.to, at + 1);
    }
  }
  return null;
};

/** 写的是这个动词的另一个形式：先在同一时态里找（人称弄混），再找别的时态。same：两个写法算不算一样 */
const otherForm = (q: VerbQuestionLike, same: (form: string) => boolean): Diagnosis | null => {
  if (!q.verbObj) return null;
  // advierta 既是虚拟式也是命令式：同时态的解释更贴切
  const ordered = [...TENSES].sort((a, b) => Number(b.id === q.typeId) - Number(a.id === q.typeId));
  for (const t of ordered) {
    const forms = q.verbObj[t.id] || [];
    for (let i = 0; i < forms.length; i++) {
      if ((t.id === q.typeId && i === q.pIndex) || !alternatives(forms[i]).some(same)) continue;
      if (t.id === q.typeId) return { isCorrect: false, kind: 'person', msg: `写成了 ${t.pronouns?.[i] || `第 ${i + 1} 人称`} 的形式` };
      const form = `${t.fullLabel}${t.nonFinite ? '' : ` ${t.pronouns?.[forms.length === 1 ? 2 : i] || ''}`}`.trimEnd();
      return { isCorrect: false, kind: 'tense', msg: `写成了${form}${/[A-Za-z]$/.test(form) ? ' ' : ''}的形式` };
    }
  }
  return null;
};

/** 按规则动词变的话该是什么（hice → hací，he hecho → he hacido） */
const regularized = (q: VerbQuestionLike): string => {
  const lemma = q.verbObj?.verb || '';
  if ((HABER as Record<string, string[]>)[q.typeId]) return q.correct.replace(/\S+$/, buildRegularForms(lemma, 'participle')[0] || '');
  const forms = buildRegularForms(lemma, q.typeId);
  return forms[forms.length > 1 && (q.verbObj?.[q.typeId] || []).length === 1 ? 2 : q.pIndex] || '';
};

export const diagnoseVerbAnswer = (user: string, q: VerbQuestionLike): Diagnosis => {
  const u = normalizeAnswer(user);
  if (!u) return { isCorrect: false };
  const plain = (s: string) => normalizeAnswer(s, { keepAccents: false });
  const alts = alternatives(q?.correct || '');
  if (alts.length > 1) {
    // 两种写法（-ra / -se）：写一种、两种都写都算对；诊断按更接近的那一种
    const typed = user.split(/[/,，]/).map((x) => normalizeAnswer(x)).filter(Boolean);
    if (typed.length && typed.every((x) => alts.some((a) => normalizeAnswer(a) === x))) return { isCorrect: true, isFuzzy: false };
    const hit = alts.find((a) => plain(a) === plain(user)) || alts[0];
    return diagnoseVerbAnswer(user, { ...q, correct: hit });
  }
  const c = normalizeAnswer(q?.correct);
  if (u === c) return { isCorrect: true, isFuzzy: false };

  const uNoAcc = plain(user);
  const cNoAcc = plain(q?.correct);
  // 少了重音的写法常常正好是另一个形式（viajó → viajo）：说清楚写成了什么
  if (uNoAcc === cNoAcc) return { isCorrect: false, isFuzzy: true, kind: 'accent', msg: otherForm(q, (f) => normalizeAnswer(f) === u)?.msg || '重音符号不对' };

  const real = otherForm(q, (f) => normalizeAnswer(f) === u) || otherForm(q, (f) => plain(f) === uNoAcc);
  if (real) return real;

  const reg = regularized(q);
  // 不知道原形时只能都算词干；这个形式本来就规则的，谈不上变音
  const lemma = stripSpanishAccents(q.verbObj?.verb || '').replace(/\(?se\)?$/i, '');
  const stemEnd = lemma ? cNoAcc.lastIndexOf(' ') + 1 + lemma.length - 2 : Infinity;
  const stem = plain(reg) === cNoAcc ? null : findStemChange(cNoAcc, uNoAcc, stemEnd);
  if (stem) return { isCorrect: false, kind: 'stem', stemChange: stem, msg: `词根变音 ${stem}` };

  if (reg && plain(reg) === uNoAcc) return { isCorrect: false, kind: 'regular', msg: '按规则动词变了，这里不规则' };

  const pro = /^(?:no )?(me|te|se|nos|os) /.exec(c);
  if (pro && uNoAcc === cNoAcc.replace(`${pro[1]} `, '')) return { isCorrect: false, kind: 'pronoun', msg: `漏了代词 ${pro[1]}` };
  return { isCorrect: false };
};

/** 词根变音规律提示：用于诊断卡片里的“同类动词”。 */
export const STEM_CHANGE_FAMILIES: Record<string, string[]> = {
  'e → ie': ['pensar', 'querer', 'empezar', 'sentir', 'preferir'],
  'o → ue': ['poder', 'volver', 'dormir', 'encontrar', 'recordar'],
  'u → ue': ['jugar'],
  'e → i': ['pedir', 'servir', 'repetir', 'vestirse', 'seguir'],
  'e → ye': ['errar'],
  'o → u': ['dormir', 'morir'],
  'i → y': ['leer', 'oír', 'construir', 'huir'],
};

/** 标出某个变位形式里与规则形式不同的那段（用于变位表里高亮变音）。 */
export const irregularSpan = (form: string, regular: string): [number, number] | null => {
  if (!form || !regular || form === regular) return null;
  const a = stripSpanishAccents(form.toLowerCase());
  const b = stripSpanishAccents(regular.toLowerCase());
  if (a === b) return null;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (endA <= start) return null;
  // 只插入了半个二合元音时（advierto 里的 i），把后面的 e 也标上，显示成完整的 “ie”
  if (endA - start === 1 && /[iu]/.test(a[start]) && a[endA] === 'e') endA++;
  return [start, endA];
};
