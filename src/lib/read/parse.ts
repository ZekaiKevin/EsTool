// 阅读：模型输出 → 题目内容（校验 + 程序过滤）。不合格抛 ReadInvalid，由运行时决定重出。
import { JsonObjectStream, splitThinking } from '../ai/questions';
import { LETTERS, wordCount, type QType, type ReadContent, type ReadQ, type ReadTaskSpec, type ReadText, type TextSource } from './model';
import { choiceIndex } from './prompt';

export type ReadReject = 'format' | 'count' | 'length' | 'answers' | 'copy' | 'locate' | 'blind' | 'verify';
export const READ_REJECT_LABEL: Record<ReadReject, string> = {
  format: '格式不合格',
  count: '篇数或题数不符',
  length: '长度不符',
  answers: '答案分布不合格',
  copy: '正确项照抄原文',
  locate: '原文中找不到',
  blind: '不读文章也能答对',
  verify: '复核未通过',
};
export class ReadInvalid extends Error {
  constructor(
    public code: ReadReject,
    message: string,
  ) {
    super(message);
  }
}

export const readObject = (text: string): Record<string, unknown> | null => {
  const { answer } = splitThinking(text);
  const objs = new JsonObjectStream().push(answer.replace(/```(?:json)?/gi, ''));
  const hits = objs.filter((o) => !!o && typeof o === 'object' && ['questions', 'statements', 'removed', 'gaps'].some((k) => Array.isArray((o as Record<string, unknown>)[k])));
  return (hits[hits.length - 1] as Record<string, unknown>) || null;
};

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim();
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const ws = (t: string) => t.replace(/\s+/g, ' ').trim();
const fold = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[“”«»"'‘’]/g, '"');

const QTYPES: QType[] = ['detalle', 'inferencia', 'idea', 'vocabulario', 'referencia', 'interpretacion', 'cohesion', 'gramatica'];
const qtypeOf = (v: unknown, fallback: QType): QType => {
  const s = fold(str(v)).replace(/[^a-z]/g, '');
  if (!s) return fallback;
  const hit = QTYPES.find((q) => s.startsWith(q.slice(0, 5)));
  if (hit) return hit;
  if (/^(main|tema|princip|titul)/.test(s)) return 'idea';
  if (/^(infer|deduc)/.test(s)) return 'inferencia';
  if (/^(lexic|vocab|signif)/.test(s)) return 'vocabulario';
  return fallback;
};

// 停用词：比较字面重合时去掉
const STOP = new Set('el la los las un una unos unas lo al del de a en con por para sin sobre entre hasta desde y o u e ni que se su sus mi mis tu tus es son ha han fue era muy mas más no si sí le les me te nos os como pero porque cuando donde este esta estos estas ese esa eso aquel ya también hay ser estar tener hacer'.split(' '));
/** 实义词的“词干”（前 5 个字母），专有名词（大写开头）不算 */
const stems = (t: string) =>
  t
    // 句首大写不算专有名词
    .replace(/(^|[.!?¿¡]\s*)([A-ZÁÉÍÓÚÑ])/g, (_m, a: string, b: string) => a + b.toLowerCase())
    .split(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/)
    .filter((w) => w && !/^[A-ZÁÉÍÓÚÑ]/.test(w))
    .map((w) => fold(w))
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.slice(0, 5));
const overlap = (opt: string, evidence: string) => {
  const o = stems(opt);
  if (!o.length) return 0;
  const e = new Set(stems(evidence));
  return o.filter((x) => e.has(x)).length / o.length;
};
/** 正确项实义词 ≥ 4、和证据句词干重合 > 75% 且高于所有干扰项：能靠找相同词做对 */
export const copiesEvidence = (choices: string[], answer: number, evidence: string) => {
  if (!evidence || stems(choices[answer]).length < 4) return false;
  const r = overlap(choices[answer], evidence);
  return r > 0.75 && choices.every((c, i) => i === answer || overlap(c, evidence) < r);
};

/** 在原文里找一段话（忽略空白差异）；返回字符区间 */
const locate = (body: string, piece: string, from = 0): [number, number] | null => {
  const p = ws(piece);
  if (p.length < 4) return null;
  // 先精确找，再按“空白任意”找
  const i = body.indexOf(p, from);
  if (i >= 0) return [i, i + p.length];
  const re = new RegExp(p.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
  const m = re.exec(body.slice(from));
  return m ? [from + m.index, from + m.index + m[0].length] : null;
};

/** 证据句在哪篇文章里（找不到时按开头几个词再找） */
const evidenceText = (texts: ReadText[], evidence: string, fallback: number) => {
  const e = fold(ws(evidence));
  if (e.length < 8) return fallback;
  const bodies = texts.map((t) => fold(ws(t.body.replace(/⟦m:\d+:([^⟧]*)⟧/g, '$1'))));
  let i = bodies.findIndex((b) => b.includes(e));
  if (i < 0) {
    const head = e.split(' ').slice(0, 6).join(' ');
    i = bodies.findIndex((b) => head.length > 12 && b.includes(head));
  }
  return i >= 0 ? i : fallback;
};

const LOOKS = ['plain', 'poster', 'note', 'email', 'ad'] as const;

/** 给定的真实文章，或模型写的文章 */
const textsOf = (obj: Record<string, unknown>, spec: ReadTaskSpec, given: ReadText[] | undefined, prefix: string): ReadText[] => {
  if (given?.length) return given;
  if (spec.kind === 'gapped' || spec.kind === 'cloze') {
    const body = str(obj.text);
    if (!body) throw new ReadInvalid('format', '没有文章正文');
    return [{ id: `${prefix}t1`, title: str(obj.title), body: body.replace(/\r\n?/g, '\n'), look: 'plain' }];
  }
  const raw = arr(obj.texts);
  if (raw.length !== spec.texts) throw new ReadInvalid('count', `应有 ${spec.texts} 篇，实际 ${raw.length} 篇`);
  return raw.map((r, i) => {
    const x = (r || {}) as Record<string, unknown>;
    const body = str(x.text).replace(/\r\n?/g, '\n');
    if (!body) throw new ReadInvalid('format', `第 ${i + 1} 篇没有正文`);
    const lk = str(x.look) as (typeof LOOKS)[number];
    return { id: `${prefix}t${i + 1}`, title: str(x.title), body, look: LOOKS.includes(lk) ? lk : 'plain' };
  });
};

const checkLength = (spec: ReadTaskSpec, texts: ReadText[]) => {
  const [lo, hi] = spec.words;
  texts.forEach((t, i) => {
    const n = wordCount(t.body);
    if (n < lo * 0.7 || n > hi * 1.35) throw new ReadInvalid('length', `${texts.length > 1 ? `第 ${i + 1} 篇` : '文章'} ${n} 词（要求 ${lo}–${hi}）`);
  });
};

const options = (raw: unknown, n: number, i: number) => {
  const o = arr(raw).map((x) => str(x).replace(/^[a-dA-D][).]\s*/, ''));
  if (o.length !== n || o.some((x) => !x) || new Set(o.map((x) => fold(x))).size !== n) throw new ReadInvalid('format', `第 ${i + 1} 题不是 ${n} 个不同的选项`);
  return o;
};

/**
 * 模型输出 → 题目内容。
 * given：真实文章（来自语料库），已经截好长度；没有时文章由模型写，要检查长度。
 */
export const normalizeRead = (obj: Record<string, unknown> | null, spec: ReadTaskSpec, given: { text: string; title?: string; src?: TextSource } | null, prefix: string): ReadContent => {
  if (!obj) throw new ReadInvalid('format', '没有找到 JSON');
  const corpus = !!given;
  const givenTexts = given ? [{ id: `${prefix}t1`, title: given.title || '', body: given.text, look: 'plain' as const, src: given.src }] : undefined;
  let texts = textsOf(obj, spec, givenTexts, prefix);
  if (!corpus && spec.kind !== 'cloze') checkLength(spec, texts);
  const pts = (ref: boolean) => (ref ? (spec.points?.ref ?? 1) : (spec.points?.other ?? 1));
  let qs: ReadQ[] = [];

  if (spec.kind === 'passage') {
    // 专四指代题：在原文里找到这些词，换成 ⟦m:n:词⟧（原文本身不改）
    if (spec.refs) {
      const marks = arr(obj.marks).map((m) => ({ n: Number((m as { n?: unknown })?.n), word: str((m as { word?: unknown })?.word), context: str((m as { context?: unknown })?.context) }));
      if (marks.length !== spec.refs) throw new ReadInvalid('count', `应标 ${spec.refs} 个斜体词，实际 ${marks.length} 个`);
      let body = texts[0].body;
      const spots: { at: number; len: number; n: number; word: string }[] = [];
      for (const m of marks) {
        const ctx = locate(body, m.context);
        if (!ctx || !m.word) throw new ReadInvalid('locate', `斜体词「${m.word}」的上下文在原文里找不到`);
        const inner = body.slice(ctx[0], ctx[1]);
        const re = new RegExp(`(^|[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ])(${m.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![A-Za-zÁÉÍÓÚÜÑáéíóúüñ])`, 'i');
        const hit = re.exec(inner);
        if (!hit) throw new ReadInvalid('locate', `上下文里没有「${m.word}」`);
        const at = ctx[0] + hit.index + hit[1].length;
        if (spots.some((s) => s.at === at)) throw new ReadInvalid('format', '两个斜体词标在同一处');
        spots.push({ at, len: hit[2].length, n: m.n, word: hit[2] });
      }
      // 按出现先后重新编号 1..refs，题目里的 mark 跟着换
      spots.sort((a, b) => a.at - b.at);
      const renum = new Map(spots.map((s, i) => [s.n, i + 1]));
      for (const s of [...spots].sort((a, b) => b.at - a.at)) body = `${body.slice(0, s.at)}⟦m:${renum.get(s.n)}:${s.word}⟧${body.slice(s.at + s.len)}`;
      texts = [{ ...texts[0], body }];
      const rawQs = arr(obj.questions);
      if (rawQs.length !== spec.questions) throw new ReadInvalid('count', `应有 ${spec.questions} 题，实际 ${rawQs.length} 题`);
      const refQs = rawQs.slice(0, spec.refs).map((r, i) => {
        const x = (r || {}) as Record<string, unknown>;
        const n = renum.get(Number(x.mark)) ?? i + 1;
        const ch = options(x.options, spec.options, i);
        const answer = choiceIndex(x.answer, ch);
        if (answer < 0) throw new ReadInvalid('format', `第 ${i + 1} 题答案不对`);
        return { n, q: { id: `${prefix}q`, type: 'referencia' as QType, stem: str(x.stem), choices: ch, answer, evidence: str(x.evidence), why: str(x.why), text: 0, points: pts(true) } };
      });
      refQs.sort((a, b) => a.n - b.n);
      qs = refQs.map((x) => x.q);
      obj = { ...obj, questions: rawQs.slice(spec.refs) };
    }
    const rest = arr(obj.questions);
    const want = spec.questions - qs.length;
    if (rest.length !== want) throw new ReadInvalid('count', `应有 ${spec.questions} 题，实际 ${rest.length + qs.length} 题`);
    rest.forEach((r, k) => {
      const i = qs.length;
      const x = (r || {}) as Record<string, unknown>;
      const ch = options(x.options, spec.options, i);
      const answer = choiceIndex(x.answer, ch);
      if (answer < 0) throw new ReadInvalid('format', `第 ${i + 1} 题答案不对`);
      const evidence = str(x.evidence);
      if (copiesEvidence(ch, answer, evidence)) throw new ReadInvalid('copy', `第 ${i + 1} 题正确项照抄原文`);
      const text = spec.perText ? Math.min(texts.length - 1, Math.max(0, (Number(x.text) || k + 1) - 1)) : evidenceText(texts, evidence, 0);
      qs.push({ id: '', type: qtypeOf(x.type, spec.qtypes?.[k] || 'detalle'), stem: str(x.stem), choices: ch, answer, evidence, why: str(x.why), text, points: pts(false) });
    });
    if (qs.some((q) => !q.stem)) throw new ReadInvalid('format', '有题目没有题干');
  } else if (spec.kind === 'match') {
    const raw = arr(obj.statements);
    if (raw.length !== spec.questions) throw new ReadInvalid('count', `应有 ${spec.questions} 句，实际 ${raw.length} 句`);
    const choices = texts.map((t, i) => (t.title ? `${LETTERS[i]} · ${t.title}` : LETTERS[i]));
    qs = raw.map((r, i) => {
      const x = (r || {}) as Record<string, unknown>;
      const answer = choiceIndex(x.answer, choices.map((_, k) => LETTERS[k]));
      if (answer < 0) throw new ReadInvalid('format', `第 ${i + 1} 句答案不对`);
      if (!str(x.text)) throw new ReadInvalid('format', `第 ${i + 1} 句是空的`);
      return { id: '', type: 'detalle', stem: str(x.text), choices, answer, evidence: str(x.evidence), why: str(x.why), text: answer, points: pts(false) };
    });
    const used = new Set(qs.map((q) => q.answer));
    if (spec.reuse ? used.size < texts.length : used.size !== qs.length) throw new ReadInvalid('answers', spec.reuse ? '有短文一句都没配上' : '两句配了同一篇短文');
  } else if (spec.kind === 'gapped') {
    const removed = arr(obj.removed).map(str);
    const distractors = arr(obj.distractors).map(str).filter(Boolean);
    const whys = arr(obj.why).map(str);
    const nFrag = spec.fragments || 8;
    if (removed.length !== spec.questions) throw new ReadInvalid('count', `应挖 ${spec.questions} 句，实际 ${removed.length} 句`);
    if (distractors.length !== nFrag - spec.questions) throw new ReadInvalid('count', `应有 ${nFrag - spec.questions} 个干扰片段，实际 ${distractors.length} 个`);
    let body = texts[0].body;
    const spots: [number, number][] = [];
    let from = 0;
    for (const [i, s] of removed.entries()) {
      const at = locate(body, s, from);
      if (!at) throw new ReadInvalid('locate', `第 ${i + 1} 句在原文里找不到（必须一字不差）`);
      spots.push(at);
      from = at[1];
    }
    for (let i = spots.length - 1; i >= 0; i--) body = `${body.slice(0, spots[i][0])}⟦g:${i + 1}⟧${body.slice(spots[i][1])}`;
    texts = [{ ...texts[0], body }];
    if (!corpus) checkLength(spec, [{ ...texts[0], body: texts[0].body.replace(/⟦g:\d+⟧/g, (m) => removed[Number(m.slice(3, -1)) - 1]) }]);
    // 片段打乱（按内容排序，结果稳定）
    const frags = [...removed, ...distractors].map((x) => ws(x));
    const order = frags.map((f, i) => ({ f, k: `${(f.length * 7919 + i * 104729) % 1000}` })).sort((a, b) => Number(a.k) - Number(b.k)).map((x) => x.f);
    qs = removed.map((s, i) => ({ id: '', type: 'cohesion', stem: '', choices: order, answer: order.indexOf(ws(s)), evidence: ws(s), why: whys[i] || '', text: 0, points: pts(false) }));
  } else {
    const raw = arr(obj.gaps);
    if (raw.length !== spec.questions) throw new ReadInvalid('count', `应有 ${spec.questions} 空，实际 ${raw.length} 空`);
    let n = 0;
    const body = texts[0].body.replace(/\(\s*(\d+)\s*\)\s*_{2,}|_{3,}\s*\(\s*(\d+)\s*\)/g, () => `⟦g:${++n}⟧`);
    if (n !== spec.questions) throw new ReadInvalid('count', `文中有 ${n} 个空，应为 ${spec.questions}`);
    texts = [{ ...texts[0], body }];
    if (!corpus) checkLength(spec, texts);
    qs = raw.map((r, i) => {
      const x = (r || {}) as Record<string, unknown>;
      const ch = options(x.options, spec.options, i);
      const answer = choiceIndex(x.answer, ch);
      if (answer < 0) throw new ReadInvalid('format', `第 ${i + 1} 空答案不在选项里`);
      return { id: '', type: 'gramatica', stem: '', choices: ch, answer, evidence: '', why: str(x.why), text: 0, points: pts(false) };
    });
  }
  qs = qs.map((q, i) => ({ ...q, id: `${prefix}q${i + 1}` }));
  return { texts, qs, origin: corpus ? 'corpus' : 'ai' };
};
