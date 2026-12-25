// 时态时间轴：主句在现在或过去，从句的事在它之前、同时、之后，陈述式和虚拟式各用哪个时态。
// 对应关系照《Nueva gramática》24.1：
//   creo que llega / llegará      → no creo que llegue
//   creo que ha / habrá llegado   → no creo que haya llegado
//   creía que llegaba / llegaría  → no creía que llegara
//   creía que había / habría llegado → no creía que hubiera llegado
import { AXIS_PHRASES, AXIS_VERB_TABLE, type AxisPhrase } from '../../data/axisVerbs';
import { alternatives, formAt, parseVerbData, tenseById, type TenseId, type VerbObj } from './verbs';

export type AxisBase = 'now' | 'past';
export type Mood = 'ind' | 'sub';

export interface AxisStop {
  id: string;
  label: string;
  /** 西语、中文句子里的时间 */
  es: string;
  cn: string;
  rel: 'before' | 'same' | 'after';
  ind: TenseId;
  sub: TenseId;
  /** 轴上并排给出的另一个时态（昨天的事：简单过去时 / 过去未完成时） */
  also?: TenseId;
  /** 也说得通的时态，练习时算对 */
  ok?: { ind?: TenseId; sub?: TenseId };
  /** 到某时为止已经做完：只配会“做完”的动词，动词前加 ya */
  by?: boolean;
}

export const AXIS: Record<AxisBase, AxisStop[]> = {
  now: [
    { id: 'n1', label: '昨天', es: 'ayer', cn: '昨天', rel: 'before', ind: 'preterite', also: 'imperfect', sub: 'subjImperfect', ok: { ind: 'imperfect', sub: 'subjPerfect' } },
    { id: 'n2', label: '今天上午', es: 'esta mañana', cn: '今天上午', rel: 'before', ind: 'perfect', sub: 'subjPerfect', ok: { ind: 'preterite', sub: 'subjImperfect' } },
    { id: 'n3', label: '现在', es: 'ahora', cn: '现在', rel: 'same', ind: 'indicative', sub: 'subjunctive' },
    { id: 'n4', label: '明天', es: 'mañana', cn: '明天', rel: 'after', ind: 'futureImperfect', sub: 'subjunctive', ok: { ind: 'indicative' } },
    { id: 'n5', label: '周一前', es: 'para el lunes', cn: '周一前', rel: 'after', ind: 'futurePerfect', sub: 'subjPerfect', ok: { ind: 'futureImperfect', sub: 'subjunctive' }, by: true },
  ],
  past: [
    { id: 'p1', label: '前一天', es: 'el día anterior', cn: '前一天', rel: 'before', ind: 'pluperfect', sub: 'subjPluperfect', ok: { ind: 'preterite', sub: 'subjImperfect' } },
    { id: 'p2', label: '那时候', es: 'en ese momento', cn: '那会儿', rel: 'same', ind: 'imperfect', sub: 'subjImperfect' },
    { id: 'p3', label: '第二天', es: 'al día siguiente', cn: '第二天', rel: 'after', ind: 'conditional', sub: 'subjImperfect', ok: { ind: 'imperfect' } },
    { id: 'p4', label: '下周一前', es: 'para el lunes siguiente', cn: '下周一前', rel: 'after', ind: 'conditionalPerfect', sub: 'subjPluperfect', ok: { ind: 'conditional', sub: 'subjImperfect' }, by: true },
  ],
};

export interface AxisTrigger {
  id: string;
  mood: Mood;
  es: Record<AxisBase, string>;
  cn: Record<AxisBase, string>;
  /** 中文里的“会 / 能”，空 = 不加 */
  modal: string;
  /** 只管以后的事 */
  later?: boolean;
  /** 不配“……前”那一站 */
  noBy?: boolean;
  /** 主句是“我”，从句不能还是“我” */
  other?: boolean;
}

export const TRIGGERS: AxisTrigger[] = [
  { id: 'creer', mood: 'ind', es: { now: 'Creo que', past: 'Creía que' }, cn: { now: '我觉得', past: '我当时觉得' }, modal: '会' },
  { id: 'saber', mood: 'ind', es: { now: 'Sé que', past: 'Sabía que' }, cn: { now: '我知道', past: '我当时知道' }, modal: '会' },
  { id: 'decir', mood: 'ind', es: { now: 'Dicen que', past: 'Dijeron que' }, cn: { now: '他们说', past: '他们当时说' }, modal: '会' },
  { id: 'noCreer', mood: 'sub', es: { now: 'No creo que', past: 'No creía que' }, cn: { now: '我不觉得', past: '我当时不觉得' }, modal: '会' },
  { id: 'dudar', mood: 'sub', es: { now: 'Dudo que', past: 'Dudaba que' }, cn: { now: '我不太相信', past: '我当时不太相信' }, modal: '会' },
  { id: 'alegrarse', mood: 'sub', es: { now: 'Me alegro de que', past: 'Me alegraba de que' }, cn: { now: '我很高兴', past: '我当时很高兴' }, modal: '会', noBy: true, other: true },
  { id: 'esperar', mood: 'sub', es: { now: 'Espero que', past: 'Esperaba que' }, cn: { now: '我希望', past: '我当时希望' }, modal: '能', later: true, other: true },
  { id: 'querer', mood: 'sub', es: { now: 'Quiero que', past: 'Quería que' }, cn: { now: '我想让', past: '我当时想让' }, modal: '', later: true, other: true },
];
export const triggerById = (id: string) => TRIGGERS.find((t) => t.id === id)!;

/** 从句的主语：句子里写什么、中文怎么说、控件上写什么 */
export const PERSONS = [
  { es: 'yo', cn: '我', label: 'yo' },
  { es: '', cn: '你', label: 'tú' },
  { es: 'Ana', cn: 'Ana', label: 'él / ella' },
  { es: '', cn: '我们', label: 'nosotros' },
  { es: '', cn: '你们', label: 'vosotros' },
  { es: 'mis padres', cn: '我父母', label: 'ellos' },
];

const table = parseVerbData(AXIS_VERB_TABLE);
export const axisVerb = (verb: string): VerbObj | undefined => table.find((v) => v.verb === verb);
export const phraseOf = (verb: string): AxisPhrase | undefined => AXIS_PHRASES.find((p) => p.verb === verb);
/** 轴上能放的动词：六个人称齐全，形式里带的不是与格代词（gustar、ocurrirse 这类除外） */
export const fitsAxis = (v: VerbObj) => !v.isVerbPhrase && !v.derived && v.indicative.length >= 6 && v.subjunctive.length >= 6 && v.preterite.length >= 6 && new Set(v.indicative.map((f) => f.split(' ').pop())).size > 2;

/** 一格里写哪个形式：两种写法的取前一种（-ra） */
export const axisForm = (v: VerbObj, t: TenseId, p: number) => alternatives(formAt(v, t, p))[0] || '';

/** 汉字和西语之间空一格 */
const space = (s: string) => s.replace(/([\u4e00-\u9fff])([A-Za-z])/g, '$1 $2').replace(/([A-Za-z])([\u4e00-\u9fff])/g, '$1 $2');

export interface AxisSentence {
  /** 变位前后的句子 */
  pre: string;
  post: string;
  zh: string;
}

/** 造句。没有配好短语的动词（词库里别的词）只给句子骨架，zh 为空 */
export const axisSentence = (o: { base: AxisBase; stop: AxisStop; trigger: AxisTrigger; verb: VerbObj; p: number }): AxisSentence => {
  const { base, stop, trigger, verb, p } = o;
  // “到周一已经在家了”不像话：没有“做完”这一说的动词，这一站只给骨架
  const found = phraseOf(verb.verb);
  const ph = stop.by && !found?.done ? undefined : found;
  const who = PERSONS[p];
  // yo 和 él 同形时把 yo 写出来，不然分不清是谁
  const t = trigger.mood === 'ind' ? stop.ind : stop.sub;
  const subject = p === 0 && axisForm(verb, t, 0) !== axisForm(verb, t, 2) ? '' : who.es;
  const pre = [trigger.es[base], subject, stop.by ? 'ya' : ''].filter(Boolean).join(' ');
  const plural = p >= 3;
  const post = `${ph ? `${plural && ph.pl ? ph.pl : ph.es} ` : '… '}${stop.es}.`;
  if (!ph) return { pre, post, zh: '' };
  const later = (s: string) => s.replace('~', trigger.modal);
  const vp = stop.by ? later(ph.done!) : stop.rel === 'after' ? later(ph.cn) : stop.rel === 'same' ? ph.now : ph.past;
  return { pre, post, zh: space(`${trigger.cn[base]}${who.cn}${stop.cn}${vp}。`) };
};

/** “主句在现在，从句的事在后 → 虚拟式现在时”里的前半句 */
export const REL_LABEL: Record<AxisStop['rel'], string> = { before: '更早', same: '同时', after: '更晚' };

// ---------------------------------------------------------------- 练习

/** 题目里带的位置信息；存进没做完的那一组，改字段要兼容旧的 */
export interface AxisCue extends AxisSentence {
  base: AxisBase;
  stop: string;
  mood: Mood;
  /** 也算对的写法 */
  accept?: string;
}

export interface AxisItem {
  verb: VerbObj;
  typeId: TenseId;
  pIndex: number;
  correct: string;
  cue: AxisCue;
}

const pickOne = <T,>(list: T[], rnd: () => number): T => list[Math.min(list.length - 1, Math.floor(rnd() * list.length))];

/** 按位置出一题；这个位置配不出来（没有合适的动词）返回 null */
export const makeAxisItem = (
  base: AxisBase,
  stop: AxisStop,
  mood: Mood,
  o: { rnd?: () => number; verb?: string; p?: number; avoid?: Set<string> } = {},
): AxisItem | null => {
  const rnd = o.rnd || Math.random;
  let phrases = AXIS_PHRASES.filter((x) => (!o.verb || x.verb === o.verb) && (!stop.by || x.done) && !(x.habit && stop.rel === 'same' && !o.verb));
  const fresh = phrases.filter((x) => !o.avoid?.has(x.verb));
  if (fresh.length) phrases = fresh;
  if (!phrases.length) return null;
  const phrase = pickOne(phrases, rnd);
  const verb = axisVerb(phrase.verb)!;
  const all = TRIGGERS.filter(
    (t) => t.mood === mood && (!t.later || stop.rel === 'after') && !(t.noBy && stop.by) && t.id !== phrase.verb && !(t.id === 'querer' && phrase.verb === 'poder'),
  );
  // 从句的主语是“我”：“我不觉得我那会儿在看电影”不像话，只留“他们说我……”和说以后的事
  const forMe = (t: AxisTrigger) => t.id === 'decir' || (stop.rel === 'after' && !t.other && t.id !== 'saber');
  const p = o.p ?? (all.some(forMe) ? Math.floor(rnd() * 6) : 1 + Math.floor(rnd() * 5));
  const fits = all.filter((t) => (p === 0 ? forMe(t) : !(t.id === 'querer' && p === 3)));
  const trigger = pickOne(fits.length ? fits : all.filter((t) => !t.other), rnd);
  const typeId = mood === 'ind' ? stop.ind : stop.sub;
  const alt = stop.ok?.[mood];
  const accept = alt ? formAt(verb, alt, p) : '';
  return {
    verb,
    typeId,
    pIndex: p,
    correct: formAt(verb, typeId, p),
    cue: { ...axisSentence({ base, stop, trigger, verb, p }), base, stop: stop.id, mood, ...(accept ? { accept } : {}) },
  };
};

export interface AxisPlan {
  count: number;
  mood: 'mix' | 'sub';
  /** 只练这一个位置 */
  only?: { base: AxisBase; stop: string };
  /** 各时态的正确率，低的多出一点 */
  acc?: Partial<Record<TenseId, number | null>>;
  rnd?: () => number;
}

/** 一组题：每个位置轮着来，正确率低的时态多占一份；相邻的题不用同一个动词 */
export const planAxis = (o: AxisPlan): AxisItem[] => {
  const rnd = o.rnd || Math.random;
  const spots: { base: AxisBase; stop: AxisStop; mood: Mood }[] = [];
  for (const base of ['now', 'past'] as const)
    for (const stop of AXIS[base]) {
      if (o.only && (o.only.base !== base || o.only.stop !== stop.id)) continue;
      for (const mood of o.mood === 'sub' ? (['sub'] as const) : (['ind', 'sub'] as const)) spots.push({ base, stop, mood });
    }
  const mix = <T,>(list: T[]) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const weak = spots.filter((s) => {
    const pct = o.acc?.[s.mood === 'ind' ? s.stop.ind : s.stop.sub];
    return pct != null && pct < 70;
  });
  const out: AxisItem[] = [];
  const seen = new Set<string>();
  let recent: string[] = [];
  let queue: typeof spots = [];
  for (let guard = 0; out.length < o.count && guard < o.count * 20; guard++) {
    if (!queue.length) queue = mix([...spots, ...weak]);
    const s = queue.pop()!;
    const item = makeAxisItem(s.base, s.stop, s.mood, { rnd, avoid: new Set(recent) });
    if (!item) continue;
    const key = `${item.cue.pre}|${item.verb.verb}|${item.pIndex}|${item.cue.stop}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    recent = [...recent, item.verb.verb].slice(-8);
  }
  return out;
};

/** 重练：同一个动词、时态、人称，换一句话问 */
export const axisItemFor = (verb: string, typeId: TenseId, p: number, rnd: () => number = Math.random): AxisItem | null => {
  if (!phraseOf(verb)) return null;
  const spots = (['now', 'past'] as const).flatMap((base) =>
    AXIS[base].flatMap((stop) => (['ind', 'sub'] as const).filter((m) => (m === 'ind' ? stop.ind : stop.sub) === typeId && (!stop.by || !!phraseOf(verb)!.done)).map((mood) => ({ base, stop, mood }))),
  );
  if (!spots.length) return null;
  const s = pickOne(spots, rnd);
  return makeAxisItem(s.base, s.stop, s.mood, { rnd, verb, p });
};

export const stopOf = (cue: Pick<AxisCue, 'base' | 'stop'>): AxisStop => AXIS[cue.base].find((s) => s.id === cue.stop) || AXIS[cue.base][0];

/** 虚拟式那一行：相邻两站同一个时态就并成一格 */
export const mergeStops = (base: AxisBase, mood: Mood): { from: number; span: number; tense: TenseId }[] => {
  const out: { from: number; span: number; tense: TenseId }[] = [];
  AXIS[base].forEach((s, i) => {
    const tense = mood === 'ind' ? s.ind : s.sub;
    const last = out[out.length - 1];
    if (last && last.tense === tense && last.from + last.span === i) last.span++;
    else out.push({ from: i, span: 1, tense });
  });
  return out;
};

/** 轴上的短名字：陈述式、虚拟式已经分行写了，不重复 */
export const shortTense = (id: TenseId) =>
  (({ indicative: '现在时', preterite: '简单过去时', imperfect: '过去未完成时', futureImperfect: '将来时', conditional: '条件式', perfect: '现在完成时', pluperfect: '过去完成时', futurePerfect: '将来完成时', conditionalPerfect: '复合条件式', subjunctive: '现在时', subjImperfect: '过去时', subjPerfect: '现在完成时', subjPluperfect: '过去完成时' }) as Partial<Record<TenseId, string>>)[id] ||
  tenseById(id)?.fullLabel ||
  id;
