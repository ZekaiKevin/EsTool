// 听力：模型输出 → 题目内容（校验 + 程序过滤），以及给 TTS 的文字规整。
import { JsonObjectStream, splitThinking } from '../ai/questions';
import { LETTERS, MC_KEYS, plainText, segmentText, wordCount, type ListenQ, type Segment, type Speaker, type TaskContent, type TaskSpec, type Turn, type Variety } from './model';

// ------------------------------------------------------------------ 数字 → 西语单词（提示词已要求写成单词，这里兜底）

const UNITS = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const HUNDREDS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

const below1000 = (n: number): string => {
  if (n < 30) return UNITS[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` y ${UNITS[n % 10]}` : '');
  if (n === 100) return 'cien';
  return HUNDREDS[Math.floor(n / 100)] + (n % 100 ? ` ${below1000(n % 100)}` : '');
};

/** uno → un（mil / millones 前） */
const short = (words: string) => words.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');

/** 0–999 999 999 的西语读法（“uno” 不变成 “un”，由调用方按语境处理） */
export const numberToEs = (n: number): string => {
  if (!Number.isFinite(n) || n < 0 || n > 999_999_999) return String(n);
  n = Math.floor(n);
  if (n < 1000) return below1000(n);
  const [size, one, many] = n < 1_000_000 ? [1000, 'mil', 'mil'] : [1_000_000, 'un millón', 'millones'];
  const head = Math.floor(n / size);
  const rest = n % size;
  return (head === 1 ? one : `${short(numberToEs(head))} ${many}`) + (rest ? ` ${numberToEs(rest)}` : '');
};

/** 数字后面不是它修饰的名词：uno 不变 */
const NOT_NOUN = /^(de|del|al?|y|e|o|u|en|es|son|por|para|con|sin|que|hasta|desde|entre|más|menos|como|cuando|pero|si|no|se|me|te|le|nos)$/i;
/** 阴性名词：按词尾认，-ma、-ta 这类阳性或两可的除外 */
const FEM = /(?:a|as|ción|ciones|sión|siones|dad|dades|tad|tades|tud|tudes|umbre|umbres|ez|eces)$|^(?:noche|tarde|clase|calle|llave|nube|parte|serie|sede|base|frase|gente|leche|mujer(?:es)?|flor(?:es)?|red(?:es)?|luz|luces|voz|voces|ley(?:es)?|razón|razones|imagen|imágenes|habitación)s?$/i;
const MASC = /(?:ma|mas|ta|tas)$|^(?:días?|mapas?|sofás?|planetas?|pijamas?|tranvías?|guías?|policías?|colegas?|curas?)$/i;
const FEM_TA = /^(?:puerta|carta|visita|planta|tarta|falta|oferta|receta|maleta|tarjeta|camiseta|galleta|bicicleta|pregunta|respuesta|vuelta|fiesta|cuenta|nota|ruta|cama|llama|firma|forma|norma|crema|semana)s?$/i;
const isFem = (noun: string) => FEM_TA.test(noun) || (FEM.test(noun) && !MASC.test(noun));

/** 数字和后面的名词一致：un libro、una botella、doscientas personas、veintiuna alumnas */
const agree = (n: number, next: string) => {
  const words = numberToEs(n);
  if (!next || NOT_NOUN.test(next)) return words;
  // 1 后面是单数，别的后面是复数；不是复数的（En 1998 nació）不是它修饰的名词
  if (n !== 1 && !/s$/i.test(next)) return words;
  return isFem(next) ? words.replace(/uno$/, 'una').replace(/cientos\b/g, 'cientas').replace(/quinientos\b/g, 'quinientas') : short(words);
};
const hour = (h: number) => numberToEs(h).replace(/uno$/, 'una');
const decimal = (a: string, b: string) => `${numberToEs(+a)} coma ${/^0/.test(b) ? [...b].map((x) => UNITS[+x]).join(' ') : numberToEs(+b)}`;
const ORDINALS = ['', 'primer', 'segund', 'tercer', 'cuart', 'quint', 'sext', 'séptim', 'octav', 'noven', 'décim'];
const ordinal = (n: number, fem: boolean, beforeNoun: boolean) => (!ORDINALS[n] ? numberToEs(n) : fem ? `${ORDINALS[n]}a` : beforeNoun && (n === 1 || n === 3) ? ORDINALS[n] : `${ORDINALS[n]}o`);
const euros = (n: number) => `${short(numberToEs(n))} ${n === 1 ? 'euro' : 'euros'}`;

/** 文本里的数字、钟点、价格、百分比都写成西语单词，TTS 才不会念错，原文和录音也一致 */
export const spellNumbers = (text: string): string => {
  let t = text;
  // 电话：逐组念
  t = t.replace(/\b(?:\d{3}(?: \d{3}){2}|\d{3}(?: \d{2}){3}|[6789]\d{8})\b/g, (m) =>
    (m.includes(' ') ? m.split(' ') : m.match(/\d{3}/g)!).map((g) => (g[0] === '0' ? [...g].map((x) => UNITS[+x]).join(' ') : numberToEs(+g))).join(', '),
  );
  // 千分位：1.500、1 500、1.500.000
  t = t.replace(/\b\d{1,3}(?:[., ]\d{3})+\b/g, (m) => m.replace(/\D/g, ''));
  // 温度、百分比、价格
  t = t.replace(/(^|\s)[-−](?=\d)/g, '$1menos ');
  t = t.replace(/(\d+)\s*(?:[º°]\s*C\b|°)/g, (_, a) => `${short(numberToEs(+a))} ${+a === 1 ? 'grado' : 'grados'}`);
  t = t.replace(/(\d+)[.,](\d{2})\s*(?:€|euros?\b)/gi, (_, a, b) => (+a ? `${euros(+a)} con ${numberToEs(+b)}` : `${numberToEs(+b)} céntimos`));
  t = t.replace(/(\d+)\s*€/g, (_, a) => euros(+a));
  t = t.replace(/(\d+)[.,](\d{1,2})\s*%/g, (_, a, b) => `${decimal(a, b)} por ciento`);
  t = t.replace(/(\d+)\s*%/g, (_, a) => `${numberToEs(+a)} por ciento`);
  // 17:30 / 9.15 h → diecisiete treinta / nueve quince
  t = t.replace(/\b([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)\s*(?:h\b)?/g, (_, h, m) => `${hour(+h)}${+m === 0 ? ' en punto' : +m < 10 ? ` y ${numberToEs(+m)}` : ` ${numberToEs(+m)}`}`);
  t = t.replace(/\b(las?) (\d{1,2})\b(?!\s*[ºª])/gi, (m, art, h) => (+h <= 24 && (+h === 1) === /^la$/i.test(art) ? `${art} ${hour(+h)}` : m));
  t = t.replace(/(\d+)[.,](\d{1,2})(?!\d)/g, (_, a, b) => decimal(a, b));
  // 3º piso、2.ª planta
  t = t.replace(/(\d+)\.?\s*([ºª])(\s+[a-zñáéíóú])?/gi, (_, a, o, next) => `${ordinal(+a, o === 'ª', !!next)}${next || ''}`);
  t = t.replace(/(\d+)\s*[-–]\s*(\d+)/g, '$1 a $2');
  // 剩下的整数
  t = t.replace(/(?<![\p{L}\d])(\d+)(\s+)?(\p{L}+)?/gu, (m, a, gap = '', next = '') => {
    if (!gap && next) return m;
    const n = +a;
    const words = agree(n, next);
    return `${words}${next && !NOT_NOUN.test(next) && /mill(?:ón|ones)$/.test(words) ? ' de' : ''}${gap}${next}`;
  });
  return t;
};

const ALLOWED_TAGS = /^<(short pause|long pause|laugh|sigh|breath|cough)>$/i;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 一句台词：去掉说话人前缀（只认说话人的名字和“Hombre / Locutora”这类标签，“Atención:” 不动）、舞台说明、不支持的标签、markdown；数字写成单词 */
export const cleanLine = (raw: string, names: string[] = []): string => {
  let t = String(raw || '').normalize('NFC');
  const who = ['Hombre', 'Mujer', 'Locutora?', 'Narradora?', 'Persona \\d+', 'Speaker ?\\d', 'S\\d', ...names.filter(Boolean).map(escapeRe)].join('|');
  t = t.replace(new RegExp(`^\\s*(?:${who})\\s*[:：]\\s*`, 'i'), '');
  t = t.replace(/\([^)]{0,80}\)|\[[^\]]{0,80}\]|（[^）]{0,80}）/g, ' ');
  t = t.replace(/<[^>]{1,30}>/g, (m) => (ALLOWED_TAGS.test(m) ? m.toLowerCase() : ' '));
  t = t.replace(/[*_#`~]+/g, '');
  t = spellNumbers(t);
  return t.replace(/\s+/g, ' ').replace(/\s+([,.;:!?…»])/g, '$1').trim();
};

// ------------------------------------------------------------------ 解析

/** 从模型输出里找最后一个像任务内容的 JSON 对象 */
export const taskObject = (text: string): Record<string, unknown> | null => {
  const { answer } = splitThinking(text);
  const objs = new JsonObjectStream().push(answer.replace(/```(?:json)?/gi, ''));
  const hits = objs.filter((o) => !!o && typeof o === 'object' && Array.isArray((o as { segments?: unknown }).segments));
  return (hits[hits.length - 1] as Record<string, unknown>) || null;
};

export type ListenReject = 'format' | 'count' | 'length' | 'speakers' | 'answers' | 'copy' | 'verify';
export const LISTEN_REJECT_LABEL: Record<ListenReject, string> = {
  format: '格式不合格',
  count: '段数或题数不符',
  length: '长度不符',
  speakers: '说话人不符',
  answers: '答案分布不合格',
  copy: '正确项照抄原文',
  verify: '复核未通过',
};

export class TaskInvalid extends Error {
  constructor(
    public code: ListenReject,
    message: string,
  ) {
    super(message);
  }
}

/** 出题时程序给每段指派的东西 */
export interface TaskPlan {
  topics: string[];
  varieties: Variety[];
  /** bank 任务：整组的共同话题（B1 T4） */
  theme?: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim();
const norm = (t: string) =>
  plainText(t)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zñ0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** a / b / c、A–J、1–N 或选项原文 → 下标 */
const letterIndex = (v: unknown, n: number, options?: string[]): number => {
  const s = str(v).replace(/[).]$/, '');
  if (options) {
    const hit = options.findIndex((o) => norm(o) === norm(s));
    if (hit >= 0) return hit;
  }
  if (/^[A-Ja-j]$/.test(s)) {
    const i = s.toUpperCase().charCodeAt(0) - 65;
    return i < n ? i : -1;
  }
  if (/^\d+$/.test(s)) {
    const i = Number(s) - 1;
    return i >= 0 && i < n ? i : -1;
  }
  return -1;
};

const speakersOf = (raw: unknown, turns: { s: string }[]): Speaker[] => {
  const list: Speaker[] = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    const name = str((x as { name?: unknown })?.name);
    if (!name || list.some((s) => s.name === name)) continue;
    const g = str((x as { gender?: unknown })?.gender).toLowerCase();
    list.push({ name, gender: /^(f|female|mujer|woman)/.test(g) ? 'f' : 'm' });
  }
  for (const t of turns) if (t.s && !list.some((s) => s.name === t.s)) list.push({ name: t.s, gender: list.length % 2 ? 'f' : 'm' });
  return list;
};

/** 在哪一段里找到证据句；找不到返回 -1 */
const findEvidence = (segments: Segment[], evidence: string): number => {
  const e = norm(evidence);
  if (e.length < 6) return -1;
  const texts = segments.map((s) => norm(segmentText(s)));
  let at = texts.findIndex((t) => t.includes(e));
  if (at >= 0) return at;
  // 模型常把证据句稍作改动：取前 6 个词再找一次
  const head = e.split(' ').slice(0, 6).join(' ');
  at = texts.findIndex((t) => head.length >= 12 && t.includes(head));
  return at;
};

/** 模型输出 → 题目内容。不合格抛 TaskInvalid（带作废原因），由运行时决定重出。 */
export const normalizeTask = (obj: Record<string, unknown> | null, spec: TaskSpec, plan: TaskPlan, idPrefix: string): TaskContent => {
  if (!obj) throw new TaskInvalid('format', '没有找到 JSON');
  const rawSegs = Array.isArray(obj.segments) ? obj.segments : [];
  if (rawSegs.length !== spec.segments) throw new TaskInvalid('count', `应有 ${spec.segments} 段，实际 ${rawSegs.length} 段`);

  const segments: Segment[] = rawSegs.map((rs, i) => {
    const r = (rs || {}) as Record<string, unknown>;
    const rawTurns = Array.isArray(r.turns) ? r.turns : [];
    const names = [...(Array.isArray(r.speakers) ? r.speakers : []).map((x) => str((x as { name?: unknown })?.name)), ...rawTurns.map((t) => str((t as Turn)?.s))];
    const turns: Turn[] = rawTurns.map((t) => ({ s: str((t as Turn)?.s), text: cleanLine(str((t as Turn)?.text), names), zh: str((t as Turn)?.zh) })).filter((t) => t.text);
    if (!turns.length) throw new TaskInvalid('format', `第 ${i + 1} 段没有台词`);
    let speakers = speakersOf(r.speakers, turns);
    if (!speakers.length) speakers = [{ name: 'Locutor', gender: 'm' }];
    if (speakers.length === 1) turns.forEach((t) => (t.s = speakers[0].name));
    const used = speakers.filter((sp) => turns.some((t) => t.s === sp.name));
    speakers = used.length ? used : speakers.slice(0, 1);
    turns.forEach((t) => {
      if (!speakers.some((sp) => sp.name === t.s)) t.s = speakers[0].name;
    });
    if (speakers.length > 2) throw new TaskInvalid('speakers', `第 ${i + 1} 段有 ${speakers.length} 个人说话（最多 2 个）`);
    if (spec.speakers === 1 && speakers.length !== 1) throw new TaskInvalid('speakers', `第 ${i + 1} 段应该只有一个人说话`);
    if (spec.speakers === 2 && speakers.length !== 2) throw new TaskInvalid('speakers', `第 ${i + 1} 段应该是两个人对话`);
    return { id: `${idPrefix}s${i + 1}`, speakers, turns, variety: plan.varieties[i] || 'es-ES' };
  });

  // 长度：each 按每段算，whole 按整篇算；放宽一些，只拦明显不对的
  const [lo, hi] = spec.words;
  if (spec.play === 'each') {
    segments.forEach((s, i) => {
      const n = wordCount(segmentText(s));
      if (n < lo * 0.65 || n > hi * 1.4) throw new TaskInvalid('length', `第 ${i + 1} 段 ${n} 词（要求 ${lo}–${hi}）`);
    });
  } else {
    const n = segments.reduce((a, s) => a + wordCount(segmentText(s)), 0);
    if (n < lo * 0.7 || n > hi * 1.35) throw new TaskInvalid('length', `全文 ${n} 词（要求 ${lo}–${hi}）`);
  }

  const rawQs = Array.isArray(obj.questions) ? obj.questions : [];
  if (rawQs.length !== spec.questions) throw new TaskInvalid('count', `应有 ${spec.questions} 题，实际 ${rawQs.length} 题`);
  const transcript = norm(segments.map(segmentText).join(' '));
  let pair: [Speaker, Speaker] | undefined;
  let bank: string[] = [];

  if (spec.kind === 'speaker') {
    const sp = segments[0].speakers;
    const man = sp.find((s) => s.gender === 'm');
    const woman = sp.find((s) => s.gender === 'f');
    if (!man || !woman) throw new TaskInvalid('speakers', '对话应该是一男一女');
    pair = [man, woman];
  }
  if (spec.kind === 'bank') {
    bank = (Array.isArray(obj.statements) ? obj.statements : []).map((x) => cleanLine(str(x))).filter(Boolean);
    if (bank.length !== spec.bank) throw new TaskInvalid('count', `应有 ${spec.bank} 个句子，实际 ${bank.length} 个`);
    if (new Set(bank.map(norm)).size !== bank.length) throw new TaskInvalid('format', '句子有重复');
  }

  const qs: ListenQ[] = rawQs.map((rq, i) => {
    const r = (rq || {}) as Record<string, unknown>;
    const evidence = plainText(str(r.evidence));
    const why = str(r.why);
    const id = `${idPrefix}q${i + 1}`;
    if (spec.kind === 'mc') {
      const options = (Array.isArray(r.options) ? r.options : []).map((o) => plainText(cleanLine(str(o)).replace(/^[a-cA-C][).]\s*/, '')));
      if (options.length !== 3 || options.some((o) => !o) || new Set(options.map(norm)).size !== 3) throw new TaskInvalid('format', `第 ${i + 1} 题选项不是 3 个不同的选项`);
      const answer = letterIndex(r.answer, 3, options);
      if (answer < 0) throw new TaskInvalid('format', `第 ${i + 1} 题答案不对`);
      const right = norm(options[answer]);
      if (right.split(' ').length >= 5 && transcript.includes(right)) throw new TaskInvalid('copy', `第 ${i + 1} 题正确项和录音一字不差`);
      let seg = spec.play === 'each' ? i : Number(r.seg) - 1;
      if (!(seg >= 0 && seg < segments.length)) seg = Math.max(0, findEvidence(segments, evidence));
      return { id, seg, stem: plainText(cleanLine(str(r.stem))), choices: options, answer, evidence, why };
    }
    if (spec.kind === 'speaker') {
      const answer = letterIndex(r.answer, 3);
      if (answer < 0) throw new TaskInvalid('format', `第 ${i + 1} 句答案不是 A / B / C`);
      const stem = plainText(cleanLine(str(r.stem ?? r.text)));
      if (!stem) throw new TaskInvalid('format', `第 ${i + 1} 句是空的`);
      return { id, seg: 0, stem, choices: ['A', 'B', 'C'], answer, evidence, why };
    }
    const answer = letterIndex(r.answer, bank.length, bank);
    if (answer < 0) throw new TaskInvalid('format', `第 ${i + 1} 段的答案不在句子里`);
    return { id, seg: i, stem: '', choices: bank, answer, evidence, why };
  });

  if (spec.kind === 'speaker' && new Set(qs.map((q) => q.answer)).size < 3) throw new TaskInvalid('answers', '男 / 女 / 都不是 三种答案没有都出现');
  if (spec.kind === 'bank') {
    if (new Set(qs.map((q) => q.answer)).size !== qs.length) throw new TaskInvalid('answers', '两段配了同一个句子');
    for (const q of qs) {
      const right = norm(bank[q.answer]);
      if (right.split(' ').length >= 5 && transcript.includes(right)) throw new TaskInvalid('copy', '有句子和录音一字不差');
    }
  }
  return pair ? { segments, qs, pair } : { segments, qs };
};

/** 答案显示：三选一 a) …；配对 A · 名字；句子 D) … */
export const choiceLabel = (spec: Pick<TaskSpec, 'kind'>, q: Pick<ListenQ, 'choices'>, i: number, pair?: [Speaker, Speaker]): string => {
  if (spec.kind === 'mc') return `${MC_KEYS[i]}) ${q.choices[i]}`;
  if (spec.kind === 'speaker') return i === 0 ? `A · ${pair?.[0].name || '男'}` : i === 1 ? `B · ${pair?.[1].name || '女'}` : 'C · Ninguno';
  return `${LETTERS[i]}) ${q.choices[i]}`;
};
