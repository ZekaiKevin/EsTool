// 期末模拟听力（Español III）：一套 = 听力理解（两段录音 · 单选）+ 听译（3 句中文录音 → 西语）+ 听写（1 段短文）。
// 题目从导入文件来（题库 kind = final，id `f:`），录音第一次做时现合成，存回题库。
// 录音段 id：听力理解用各段自己的 id；听译 `ty-<题号>`；听写 `dc-full`（通读）和 `dc-1`…`dc-N`（逐段）。
import { VOICES, type TtsRequest } from '../tts/gemini';
import { VARIETY_VOICE, type ListenQ, type Segment, type TaskContent, type Variety } from '../listen/model';

export type FinalPart = 'mc' | 'ty' | 'dc';
export type FinalMode = 'exam' | 'practice';

export interface FinalTy {
  /** 卷面题号（63–65） */
  n: number;
  zh: string;
  ref: string;
  alts: string[];
  /** 考点 */
  point: string;
  /** 评分要点（2 分怎么给） */
  rule: string;
}

export interface FinalChunk {
  words: string;
  /** 读出来的标点名称，如 "coma"、"punto y seguido"；没有就空 */
  punct: string;
}

/** 听写扣分（每处） */
export interface FinalDeduct {
  spell: number;
  missing: number;
  extra: number;
  accent: number;
  punct: number;
  case: number;
  para: number;
  /** 数字没用字母写 */
  num: number;
}
export const DEFAULT_DEDUCT: FinalDeduct = { spell: 0.5, missing: 0.5, extra: 0.5, accent: 0.25, punct: 0.25, case: 0.25, para: 0.25, num: 0.5 };

export interface FinalDictado {
  title: string;
  /** 原文，段落之间空一行 */
  text: string;
  zh: string;
  chunks: FinalChunk[];
  /** 本卷扣分细则（原文） */
  rule: string;
  /** 和默认扣分不同的项（如未分段扣 0.5） */
  deduct?: Partial<FinalDeduct>;
}

export interface FinalContent {
  /** 听力理解：两段录音，题目的 seg 指向段的下标 */
  mc: TaskContent;
  /** 每段录音的西语标题（和 mc.segments 一一对应） */
  titles?: string[];
  ty: FinalTy[];
  dc: FinalDictado;
}

export interface FinalPartSpec {
  id: FinalPart;
  no: string;
  name: string;
  form: string;
}
export const PARTS: FinalPartSpec[] = [
  { id: 'mc', no: 'I', name: '听力理解', form: '单选' },
  { id: 'ty', no: 'VI', name: '听译', form: '中译西' },
  { id: 'dc', no: 'VII', name: '听写', form: '短文' },
];
export const partSpec = (id: FinalPart) => PARTS.find((p) => p.id === id)!;
export const TY_POINTS = 2;
export const DC_POINTS = 10;

/** 各部分满分 */
export const pointsOf = (c: FinalContent, part: FinalPart) => (part === 'mc' ? c.mc.qs.length : part === 'ty' ? c.ty.length * TY_POINTS : DC_POINTS);
export const formOf = (c: FinalContent, part: FinalPart) => (part === 'mc' ? `单选 · ${c.mc.qs.length} 题` : part === 'ty' ? `中译西 · ${c.ty.length} 题` : '短文 · 1 题');
/** 听写的卷面题号：听译最后一题的下一个 */
export const dcNo = (c: FinalContent) => (c.ty.length ? Math.max(...c.ty.map((t) => t.n)) + 1 : 1);

// ------------------------------------------------------------------ 录音段

export const tyClip = (n: number) => `ty-${n}`;
export const DC_FULL = 'dc-full';
export const dcClip = (k: number) => `dc-${k + 1}`;

export const clipsOf = (c: FinalContent, part: FinalPart): string[] =>
  part === 'mc' ? c.mc.segments.map((s) => s.id) : part === 'ty' ? c.ty.map((t) => tyClip(t.n)) : [DC_FULL, ...c.dc.chunks.map((_, k) => dcClip(k))];

/** 逐段听写时读的文字：词 + 标点名称 */
export const chunkSpeech = (ch: FinalChunk) => {
  const w = ch.words.trim();
  const p = ch.punct.replace(/\s*\+\s*/g, ', ').trim();
  return w ? (p ? `${w}… ${p}.` : `${w}…`) : `${p}.`;
};

const VOICE_F = VOICES.female;
const VOICE_M = VOICES.male;
/** 听译固定一个女声，听写固定一个男声（同一套每次一样，换套也一样） */
const TY_VOICE = VOICE_F[2];
const DC_VOICE = VOICE_M[2];

const segVoices = (seg: Segment) => {
  const n = { m: 0, f: 0 };
  return seg.speakers.map((sp) => (sp.gender === 'm' ? VOICE_M[n.m++ % VOICE_M.length] : VOICE_F[n.f++ % VOICE_F.length]));
};

/** 一段录音的合成请求 */
/** 接口偶尔只回一小截（或空白）：按字数估个下限（每秒 6 个词已经很快了），比这还短算失败 */
export const clipTooShort = (req: TtsRequest, seconds: number) => {
  const words = req.turns.reduce((n, t) => n + t.text.split(/\s+/).filter(Boolean).length, 0);
  return seconds < Math.max(0.5, words / 6);
};

export const finalTtsRequest = (c: FinalContent, clipId: string): TtsRequest => {
  const seg = c.mc.segments.find((s) => s.id === clipId);
  if (seg) {
    const style = `clear studio recording for a listening exam, natural pace, ${VARIETY_VOICE[seg.variety]} accent`;
    const voices = segVoices(seg);
    if (seg.speakers.length < 2) return { voice: voices[0] || VOICE_F[0], turns: seg.turns.map((t) => ({ text: t.text, style })) };
    const code = new Map(seg.speakers.map((sp, i) => [sp.name, `S${i + 1}`]));
    const voice: Record<string, string> = {};
    seg.speakers.forEach((sp, i) => (voice[`S${i + 1}`] = voices[i]));
    return { voice, turns: seg.turns.map((t) => ({ speaker: code.get(t.s) || 'S1', text: t.text, style })) };
  }
  const ty = c.ty.find((t) => tyClip(t.n) === clipId);
  if (ty) return { voice: TY_VOICE, turns: [{ text: ty.zh, style: 'standard Mandarin Chinese, clear and calm, moderate pace' }] };
  const accent = VARIETY_VOICE['es-ES'];
  if (clipId === DC_FULL) {
    return { voice: DC_VOICE, turns: [{ text: c.dc.text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).join('\n'), style: `reading a short text aloud for a dictation, slow and clear, ${accent} accent` }] };
  }
  const k = c.dc.chunks.findIndex((_, i) => dcClip(i) === clipId);
  if (k >= 0) return { voice: DC_VOICE, turns: [{ text: chunkSpeech(c.dc.chunks[k]), style: `dictating word by word, slow and very clear, ${accent} accent` }] };
  throw new Error(`没有这段录音：${clipId}`);
};

// ------------------------------------------------------------------ 导入校验

const VARIETIES: Variety[] = ['es-ES', 'es-MX', 'es-AR', 'es-CO'];
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const fail = (msg: string): never => {
  throw new Error(msg);
};

/** 导入文件里的一套 → 干净的内容；有问题就抛错（说明哪里不对） */
export const normalizeFinalContent = (raw: unknown): FinalContent => {
  const r = (raw && typeof raw === 'object' ? raw : fail('没有内容')) as Record<string, unknown>;
  const mcRaw = (r.mc && typeof r.mc === 'object' ? r.mc : fail('缺少听力理解')) as Record<string, unknown>;
  const segsRaw = Array.isArray(mcRaw.segments) ? mcRaw.segments : fail('听力理解没有录音段');
  const segments: Segment[] = segsRaw.map((s, i) => {
    const o = (s || {}) as Record<string, unknown>;
    const id = str(o.id) || fail(`第 ${i + 1} 段缺少 id`);
    const speakers = (Array.isArray(o.speakers) ? o.speakers : []).map((p) => {
      const q = (p || {}) as Record<string, unknown>;
      return { name: str(q.name) || fail(`${id} 的说话人缺少名字`), gender: q.gender === 'm' ? ('m' as const) : ('f' as const) };
    });
    if (!speakers.length || speakers.length > 2) fail(`${id} 的说话人应为 1–2 个`);
    const turns = (Array.isArray(o.turns) ? o.turns : []).map((t) => {
      const q = (t || {}) as Record<string, unknown>;
      const s2 = str(q.s);
      if (!speakers.some((p) => p.name === s2)) fail(`${id} 有一句的说话人不在名单里`);
      return { s: s2, text: str(q.text) || fail(`${id} 有空句`), zh: str(q.zh) };
    });
    if (!turns.length) fail(`${id} 没有录音稿`);
    const variety = VARIETIES.includes(o.variety as Variety) ? (o.variety as Variety) : fail(`${id} 的口音不认识`);
    return { id, speakers, turns, variety };
  });
  if (new Set(segments.map((s) => s.id)).size !== segments.length) fail('录音段 id 重复');
  const qs: ListenQ[] = (Array.isArray(mcRaw.qs) ? mcRaw.qs : fail('听力理解没有题')).map((q, i) => {
    const o = (q || {}) as Record<string, unknown>;
    const choices = (Array.isArray(o.choices) ? o.choices : []).map(str);
    if (choices.length < 2 || choices.some((c) => !c)) fail(`第 ${i + 1} 题选项不全`);
    const answer = Number(o.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length) fail(`第 ${i + 1} 题答案不对`);
    const seg = Number(o.seg);
    if (!Number.isInteger(seg) || seg < 0 || seg >= segments.length) fail(`第 ${i + 1} 题没有对应的录音段`);
    return { id: str(o.id) || `q${i + 1}`, seg, stem: str(o.stem) || fail(`第 ${i + 1} 题没有题干`), choices, answer, evidence: str(o.evidence), why: str(o.why) };
  });
  const ty: FinalTy[] = (Array.isArray(r.ty) ? r.ty : fail('缺少听译')).map((t, i) => {
    const o = (t || {}) as Record<string, unknown>;
    const n = Number(o.n);
    if (!Number.isInteger(n) || n <= 0) fail(`听译第 ${i + 1} 句没有题号`);
    return { n, zh: str(o.zh) || fail(`听译 ${n} 没有原句`), ref: str(o.ref) || fail(`听译 ${n} 没有参考译文`), alts: (Array.isArray(o.alts) ? o.alts : []).map(str).filter(Boolean), point: str(o.point), rule: str(o.rule) };
  });
  const d = (r.dc && typeof r.dc === 'object' ? r.dc : fail('缺少听写')) as Record<string, unknown>;
  const chunks = (Array.isArray(d.chunks) ? d.chunks : []).map((c) => {
    const o = (c || {}) as Record<string, unknown>;
    return { words: str(o.words), punct: str(o.punct) };
  });
  if (!chunks.length || chunks.some((c) => !c.words && !c.punct)) fail('听写的分段不对');
  const dc: FinalDictado = { title: str(d.title), text: (typeof d.text === 'string' ? d.text : '').replace(/\r/g, '').trim() || fail('听写没有原文'), zh: str(d.zh), chunks, rule: str(d.rule) };
  if (d.deduct && typeof d.deduct === 'object') {
    const ded: Partial<FinalDeduct> = {};
    for (const k of Object.keys(DEFAULT_DEDUCT) as (keyof FinalDeduct)[]) {
      const v = Number((d.deduct as Record<string, unknown>)[k]);
      if (Number.isFinite(v) && v >= 0 && v <= 10) ded[k] = v;
    }
    if (Object.keys(ded).length) dc.deduct = ded;
  }
  const out: FinalContent = { mc: { segments, qs }, ty, dc };
  if (Array.isArray(r.titles) && r.titles.length === segments.length && r.titles.every((t) => typeof t === 'string')) out.titles = (r.titles as string[]).map((t) => t.trim());
  return out;
};
