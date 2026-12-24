// 统一题目格式：校验模型输出、判分、旧题转换，以及界面常用的拆分 / 展示小工具。
// 所有题都是“一段文字 + 若干空”：choice / fill 一个 ___，cloze 3–5 个 ___ (原形)，fix 没有 ___ 而是一处错误。
import { checkStrictMatch, normalizeAnswer, shuffle, type CheckResult } from '../spanish/text';
import { LEGACY_TOPIC_TO_SKILL, SKILL_IDS, type Answer, type Format, type Gap, type Item, type ItemCheck, type Level, type Passage, type PassageGap, type RawItem, type Slot } from './model';
import { skillById } from './skills';

// ---------------------------------------------------------------------------
// 文本归一化
// ---------------------------------------------------------------------------

/** 折叠空白并去掉首尾空格 */
export const normField = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

/** 题干归一化：连续下划线（含全角）统一成 ___，“___(原形)” 补一个空格 */
export const normText = (value: unknown): string =>
  normField(value)
    .replace(/[_＿]{2,}/g, '___')
    .replace(/___\s*[(（]\s*([^)）]*?)\s*[)）]/g, '___ ($1)');

const BLANK = /___/g;
export const countBlanks = (text: string): number => (text.match(BLANK) || []).length;

// 不收 nada / ninguno / ninguna：它们本身就是常考的答案（No tengo ___ problema → ningún）
const NO_FILL = new Set(['-', '—', '–', '－', '/', '／', '（不填）', '(不填)', '不填', '无', '不用填', '无需填写', '空', 'ø', '∅']);
/** 介词题“不填”的各种写法统一成 "-" */
export const normNoFill = (value: unknown): string => {
  const raw = normField(value);
  return NO_FILL.has(raw.toLowerCase()) ? '-' : raw;
};

/** 把 "a / b；c" 拆成多个可接受答案；单独一个 "/" 是不填 */
export const splitVariants = (value: unknown): string[] => {
  const raw = normNoFill(value);
  if (raw === '-') return [raw];
  return raw
    .split(/\s*(?:\/|；|;|\|)\s*/)
    .map((v) => normNoFill(v))
    .filter(Boolean);
};

/** 带重音的严格相等（用于选项去重、选项对应答案） */
const sameStrict = (a: unknown, b: unknown): boolean => {
  const na = normNoFill(a);
  const nb = normNoFill(b);
  if (na === '-' || nb === '-') return na === nb;
  return normalizeAnswer(na) === normalizeAnswer(nb);
};
/** 忽略重音的相等 */
const sameLoose = (a: unknown, b: unknown): boolean => {
  const na = normNoFill(a);
  const nb = normNoFill(b);
  if (na === '-' || nb === '-') return na === nb;
  return normalizeAnswer(na, { keepAccents: false }) === normalizeAnswer(nb, { keepAccents: false });
};

/** 题目 id：题型 + 归一化后的题干（小写），用于去重、错题本主键 */
export const itemId = (format: Format, text: string): string => `${format}::${normText(text).toLowerCase()}`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 按词边界查找片段（不区分大小写），返回所有出现位置 */
const findFragment = (text: string, frag: string): { index: number; match: string }[] => {
  if (!frag) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(frag)}(?![\\p{L}\\p{N}])`, 'giu');
  const out: { index: number; match: string }[] = [];
  for (const m of text.matchAll(re)) out.push({ index: m.index ?? 0, match: m[0] });
  return out;
};

/** 按词边界替换片段的第一次出现（避免 "de" 命中 "desde" 里的 de） */
export const replaceFragment = (text: string, frag: string, to: string): string => {
  const hit = findFragment(text, frag)[0];
  return hit ? text.slice(0, hit.index) + to + text.slice(hit.index + hit.match.length) : text;
};

/** 根据原始结构猜题型（示范题、旧数据用） */
export const guessFormat = (raw: Pick<RawItem, 'gaps'>): Format => {
  const gaps = Array.isArray(raw?.gaps) ? raw.gaps : [];
  if (gaps.length >= 3) return 'cloze';
  if (gaps[0]?.wrong) return 'fix';
  if (Array.isArray(gaps[0]?.options) && gaps[0].options!.length) return 'choice';
  return 'fill';
};

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
/** 兼容模型偶尔把答案写在顶层（answer / options / blanks）的情况 */
const rawGaps = (raw: any): any[] => {
  if (Array.isArray(raw.gaps) && raw.gaps.length) return raw.gaps;
  if (Array.isArray(raw.blanks) && raw.blanks.length) return raw.blanks.map((b: any) => ({ answer: b?.answer, base: b?.base ?? b?.infinitive, why: b?.why ?? b?.expl }));
  if (raw.answer != null || raw.wrong != null) return [{ answer: raw.answer, options: raw.options, wrong: raw.wrong, base: raw.base }];
  return [];
};

/** 每个 ___ 后括号里的原形（没有就是 ''） */
const blankBases = (text: string): string[] => [...text.matchAll(/___(?:\s*\(([^)]*)\))?/g)].map((m) => normField(m[1] ?? ''));

const baseGap = (g: any): Gap | null => {
  const variants = splitVariants(g?.answer);
  if (!variants.length) return null;
  const extra = Array.isArray(g?.alts) ? g.alts.flatMap((a: unknown) => splitVariants(a)) : [];
  const alts: string[] = [];
  for (const v of [...variants.slice(1), ...extra]) if (!sameStrict(v, variants[0]) && !alts.some((a) => sameStrict(a, v))) alts.push(v);
  const gap: Gap = { answer: variants[0], alts };
  const base = normField(g?.base);
  if (base) gap.base = base;
  const why = normField(g?.why);
  if (why) gap.why = why;
  return gap;
};

/**
 * 校验并规范一道模型输出的题。不合格返回 null（流水线会丢弃并补题）。
 * 考点 / 题型由出题位（slot）决定，不看模型自己写的标签。
 * minOptions：单选至少几个选项（AI 出题要 4 个；导入的真题卷有三选一）。
 */
export const normalizeItem = (raw: unknown, slot: Slot, level: Level, minOptions = 4): Item | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as any;
  const format = slot.format;
  let text = normText(r.text);
  if (!text) return null;
  const gapsIn = rawGaps(r);
  const blanks = countBlanks(text);
  let gaps: Gap[] = [];
  let distractors: Record<string, string> | undefined;

  if (format === 'choice' || format === 'fill') {
    if (blanks !== 1 || gapsIn.length < 1) return null;
    const g = baseGap(gapsIn[0]);
    if (!g) return null;
    if (!g.base) {
      const b = blankBases(text)[0];
      if (b) g.base = b;
    }
    if (format === 'choice') {
      const opts: string[] = (Array.isArray(gapsIn[0].options) ? gapsIn[0].options : Array.isArray(r.options) ? r.options : []).map(normNoFill).filter(Boolean);
      // 答案必须是选项之一（带重音严格比较；不行再忽略重音且只能匹配到一个）
      let canonical = opts.find((o) => sameStrict(o, g.answer));
      if (!canonical) {
        const loose = opts.filter((o) => sameLoose(o, g.answer));
        if (loose.length === 1) canonical = loose[0];
      }
      if (!canonical) return null;
      const unique: string[] = [canonical];
      for (const o of opts) if (!unique.some((u) => sameStrict(u, o))) unique.push(o);
      if (unique.length < minOptions) return null;
      const options = unique.slice(0, 4);
      // 其他可接受写法不能恰好是某个错误选项（否则两个选项都对）
      if (g.alts.some((a) => options.slice(1).some((o) => sameStrict(o, a)))) return null;
      g.answer = canonical;
      g.alts = [];
      g.options = shuffle([...options]);
      const notes = r.distractors && typeof r.distractors === 'object' ? (r.distractors as Record<string, unknown>) : null;
      if (notes) {
        const d: Record<string, string> = {};
        for (const [k, v] of Object.entries(notes)) {
          const note = normField(v);
          if (!note) continue;
          const opt = options.slice(1).find((o) => sameStrict(o, k)) || options.slice(1).find((o) => sameLoose(o, k));
          if (opt && !d[opt]) d[opt] = note;
        }
        if (Object.keys(d).length) distractors = d;
      }
    }
    gaps = [g];
  } else if (format === 'cloze') {
    if (blanks < 3 || blanks > 5 || gapsIn.length !== blanks) return null;
    const bases = blankBases(text);
    for (let i = 0; i < blanks; i++) {
      const g = baseGap(gapsIn[i]);
      if (!g) return null;
      if (!g.base) g.base = bases[i];
      if (!g.base) return null;
      gaps.push(g);
    }
    // 题干里缺 (原形) 的空补上，保证界面能显示提示
    if (bases.some((b) => !b)) {
      let i = 0;
      text = text.replace(/___(?:\s*\(([^)]*)\))?/g, (m, b) => {
        const g = gaps[i++];
        return b ? m : `___ (${g.base})`;
      });
    }
  } else {
    // fix：没有 ___，恰好一处错误
    if (blanks !== 0 || gapsIn.length < 1) return null;
    const g0 = gapsIn[0];
    const wrongRaw = normField(g0?.wrong);
    if (!wrongRaw || wrongRaw.split(' ').length > 4) return null;
    const hits = findFragment(text, wrongRaw);
    if (hits.length !== 1) return null;
    const g = baseGap(g0);
    if (!g || g.answer === '-') return null;
    if (sameStrict(g.answer, hits[0].match)) return null;
    g.wrong = hits[0].match; // 用题干里的原文（大小写一致）
    g.alts = g.alts.filter((a) => a !== '-' && !sameStrict(a, g.wrong));
    gaps = [g];
  }

  const skill = skillById(slot.skill);
  const rawSub = normField(r.sub);
  const sub = slot.sub || (skill && skill.subs.includes(rawSub) ? rawSub : undefined);
  const item: Item = {
    id: itemId(format, text),
    skill: slot.skill,
    level,
    format,
    text,
    gaps,
    hint: normField(r.hint),
    expl: normField(r.expl),
    trans: normField(r.trans),
  };
  if (sub) item.sub = sub;
  if (slot.trigger) item.trigger = slot.trigger;
  if (slot.recipe) item.recipe = slot.recipe;
  if (slot.ref) item.ref = slot.ref.ref || slot.ref.id;
  if (distractors) item.distractors = distractors;
  return item;
};

// ---------------------------------------------------------------------------
// 篇章（模拟考试）
// ---------------------------------------------------------------------------

/** 选择空：选项去重、答案必须是选项之一，返回打乱后的 4 个选项；不合格返回 null */
const choiceOptions = (g: Gap, rawOpts: unknown): string[] | null => {
  const opts: string[] = (Array.isArray(rawOpts) ? rawOpts : []).map(normNoFill).filter(Boolean);
  let canonical = opts.find((o) => sameStrict(o, g.answer));
  if (!canonical) {
    const loose = opts.filter((o) => sameLoose(o, g.answer));
    if (loose.length === 1) canonical = loose[0];
  }
  if (!canonical) return null;
  const unique: string[] = [canonical];
  for (const o of opts) if (!unique.some((u) => sameStrict(u, o))) unique.push(o);
  if (unique.length < 4) return null;
  g.answer = canonical;
  g.alts = [];
  return shuffle(unique.slice(0, 4));
};

/**
 * 校验一篇短文。slots：每个空的指派（考点 / 触发结构），模型在每个空上写 "slot" 指明对应哪一条；
 * 没写或写重了就按顺序补给还没用过的指派。空数必须正好等于指派数。
 */
export const normalizePassage = (raw: unknown, slots: Slot[], format: 'choice' | 'fill', level: Level): Passage | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as any;
  let text = normText(r.text);
  const n = slots.length;
  if (!text || !n || countBlanks(text) !== n) return null;
  const gapsIn: any[] = Array.isArray(r.gaps) ? r.gaps : [];
  if (gapsIn.length !== n) return null;
  const bases = blankBases(text);
  const used = new Set<number>();
  const want: (number | null)[] = gapsIn.map((g) => {
    const k = Number(g?.slot);
    if (Number.isInteger(k) && k >= 1 && k <= n && !used.has(k - 1)) {
      used.add(k - 1);
      return k - 1;
    }
    return null;
  });
  const free = slots.map((_, i) => i).filter((i) => !used.has(i));
  const gaps: PassageGap[] = [];
  for (let i = 0; i < n; i++) {
    const g = baseGap(gapsIn[i]);
    if (!g) return null;
    if (format === 'choice') {
      const options = choiceOptions(g, gapsIn[i]?.options);
      if (!options) return null;
      g.options = options;
    } else {
      if (!g.base) g.base = bases[i];
      if (!g.base || g.answer === '-') return null;
    }
    const si = want[i] ?? free.shift()!;
    const slot = slots[si];
    const pg: PassageGap = { ...g, skill: slot.skill, slot: si + 1 };
    if (slot.sub) pg.sub = slot.sub;
    if (slot.trigger) pg.trigger = slot.trigger;
    if (slot.recipe) pg.recipe = slot.recipe;
    gaps.push(pg);
  }
  if (format === 'fill' && bases.some((b) => !b)) {
    let i = 0;
    text = text.replace(/___(?:\s*\(([^)]*)\))?/g, (m, b) => {
      const g = gaps[i++];
      return b ? m : `___ (${g.base})`;
    });
  }
  return { id: `passage::${format}::${text.toLowerCase().slice(0, 160)}`, format, level, text, gaps };
};

/** 真实文章挖空：把答案填回去，和原文逐字比对（空白、引号写法不计） */
export const restoresOriginal = (p: Pick<Passage, 'text' | 'gaps'>, original: string): boolean => {
  let i = 0;
  const filled = p.text.replace(/___(?:\s*\([^)]*\))?/g, () => {
    const a = p.gaps[i++]?.answer ?? '';
    return a === '-' ? '' : a;
  });
  const norm = (t: string) =>
    t
      .normalize('NFC')
      .replace(/[«»“”„]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;:!?)»])/g, '$1')
      .trim();
  return norm(filled) === norm(original);
};

const SENT_END = /[.!?…]["»”’)]*/g;

/**
 * 短文里的一空 → 一道单句题（进错题本、记日志用）：取这一空所在的句子（太短就连上前一句），
 * 其他空填上正确答案。
 */
export const gapToItem = (p: Passage, index: number): Item => {
  const MARK = '\u0000';
  const gap = p.gaps[index];
  let full = '';
  for (const part of textParts({ format: 'cloze', text: p.text, gaps: p.gaps })) {
    if (part.type === 'text') full += part.text;
    else if (part.index === index) full += MARK;
    else {
      const a = p.gaps[part.index]?.answer ?? '';
      full += a === '-' ? '' : a;
    }
  }
  const at = full.indexOf(MARK);
  const ends: number[] = [];
  for (const m of full.matchAll(SENT_END)) ends.push((m.index ?? 0) + m[0].length);
  for (let i = 0; i < full.length; i++) if (full[i] === '\n') ends.push(i + 1);
  ends.sort((a, b) => a - b);
  const before = ends.filter((e) => e <= at);
  let start = before.length ? before[before.length - 1] : 0;
  const end = ends.find((e) => e > at) ?? full.length;
  if (full.slice(start, end).trim().split(/\s+/).length < 5 && before.length) start = before.length > 1 ? before[before.length - 2] : 0;
  let sentence = full
    .slice(start, end)
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  sentence = sentence.replace(MARK, p.format === 'fill' && gap.base ? `___ (${gap.base})` : '___');
  const format: Format = p.format === 'choice' ? 'choice' : 'fill';
  const g: Gap = { answer: gap.answer, alts: format === 'fill' && gap.disputed ? [...gap.alts, gap.disputed] : [...gap.alts] };
  if (gap.options) g.options = [...gap.options];
  if (gap.base) g.base = gap.base;
  if (gap.why) g.why = gap.why;
  const item: Item = { id: itemId(format, sentence), skill: gap.skill, level: p.level, format, text: normText(sentence), gaps: [g], hint: '', expl: gap.why || '', trans: '' };
  if (gap.sub) item.sub = gap.sub;
  if (gap.trigger) item.trigger = gap.trigger;
  if (gap.recipe) item.recipe = gap.recipe;
  if (p.verified !== undefined) item.verified = !!p.verified && !gap.disputed;
  return item;
};

// ---------------------------------------------------------------------------
// 判分
// ---------------------------------------------------------------------------

/** 一空的判分：标准答案或任一 alt 完全一致 → 对；只差重音 → fuzzy */
const checkGapValue = (user: string, gap: Gap): CheckResult => {
  let best: CheckResult = { isCorrect: false };
  for (const cand of [gap.answer, ...gap.alts]) {
    const nu = normNoFill(user);
    const nc = normNoFill(cand);
    let r: CheckResult;
    if (nu === '-' || nc === '-') r = { isCorrect: nu === nc && nu === '-', isFuzzy: false };
    else r = checkStrictMatch(nu, nc);
    if (r.isCorrect) return { isCorrect: true, isFuzzy: false, matchedAnswer: cand };
    if (r.isFuzzy && !best.isFuzzy) best = { ...r, matchedAnswer: cand };
  }
  return best;
};

const verdictOf = (gs: { isCorrect: boolean; isFuzzy: boolean }[]): ItemCheck['verdict'] =>
  gs.length && gs.every((g) => g.isCorrect) ? 'right' : gs.length && gs.every((g) => g.isCorrect || g.isFuzzy) ? 'accent' : 'wrong';

/** 改错题：把用户选中的片段替换成用户的改法，和“标准改法”得到的句子比较 */
const checkFix = (item: Item, answer: Answer): ItemCheck => {
  const gap = item.gaps[0];
  const frag = normField(answer[0]);
  const fix = normField(answer[1]);
  const display = { user: frag || fix ? `${frag} → ${fix}` : '', answer: `${gap.wrong} → ${gap.answer}` };
  if (!frag || !fix) return { verdict: 'wrong', gaps: [{ isCorrect: false, isFuzzy: false, ...display }] };
  const expected = [gap.answer, ...gap.alts].map((a) => replaceFragment(item.text, gap.wrong!, a));
  const wrongWords = gap.wrong!.split(' ').length;
  let fuzzy = false;
  // 选中的片段可以比错误部分多一两个词（比如连带选了相邻的词），只要改完的整句一致就算对
  if (frag.split(' ').length <= wrongWords + 2) {
    for (const hit of findFragment(item.text, frag)) {
      const candidate = item.text.slice(0, hit.index) + fix + item.text.slice(hit.index + hit.match.length);
      for (const exp of expected) {
        const r = checkStrictMatch(candidate, exp);
        if (r.isCorrect) return { verdict: 'right', gaps: [{ isCorrect: true, isFuzzy: false, ...display }] };
        if (r.isFuzzy) fuzzy = true;
      }
    }
  }
  // 兜底：片段与错误部分一致（忽略大小写 / 重音 / 标点），只比较改法
  if (!fuzzy && sameLoose(frag, gap.wrong)) {
    const r = checkGapValue(fix, gap);
    if (r.isCorrect) return { verdict: 'right', gaps: [{ isCorrect: true, isFuzzy: false, ...display }] };
    if (r.isFuzzy) fuzzy = true;
  }
  return { verdict: fuzzy ? 'accent' : 'wrong', gaps: [{ isCorrect: false, isFuzzy: fuzzy, ...display }] };
};

/**
 * 判分。choice：必须正好选中正确选项（选项之间可能只差重音，所以不放宽）；
 * fill / cloze：西语按重音宽松，只差重音记 accent；fix：answer = [选中的错误片段, 改正后的写法]。
 */
export const checkItem = (item: Item, answer: Answer): ItemCheck => {
  const ans = Array.isArray(answer) ? answer.map((a) => String(a ?? '')) : [];
  if (item.format === 'fix') return checkFix(item, ans);
  if (item.format === 'choice') {
    const gap = item.gaps[0];
    const user = normField(ans[0]);
    const ok = !!user && sameStrict(user, gap.answer);
    const g = { isCorrect: ok, isFuzzy: false, user, answer: gap.answer };
    return { verdict: ok ? 'right' : 'wrong', gaps: [g] };
  }
  const gaps = item.gaps.map((gap, i) => {
    const user = normField(ans[i]);
    const r = user ? checkGapValue(user, gap) : { isCorrect: false, isFuzzy: false };
    return { isCorrect: !!r.isCorrect, isFuzzy: !r.isCorrect && !!r.isFuzzy, user, answer: gap.answer };
  });
  return { verdict: verdictOf(gaps), gaps };
};

/** 模拟考试的一空：选择空必须选中答案（或审题给出的另一答案）；填空按重音宽松，只差重音 → accent */
export const checkGap = (gap: Gap & { disputed?: string }, user: string, format: 'choice' | 'fill'): ItemCheck['verdict'] => {
  const u = normField(user);
  if (!u) return 'wrong';
  if (format === 'choice') return [gap.answer, gap.disputed].some((a) => !!a && sameStrict(u, a)) ? 'right' : 'wrong';
  const r = checkGapValue(u, gap.disputed ? { ...gap, alts: [...gap.alts, gap.disputed] } : gap);
  return r.isCorrect ? 'right' : r.isFuzzy ? 'accent' : 'wrong';
};

// ---------------------------------------------------------------------------
// 旧题转换
// ---------------------------------------------------------------------------

/** 旧版 AiQuestion（choice / fill / verb_context，中文考点名）→ 新格式 */
export const legacyToItem = (q: unknown): Item | null => {
  if (!q || typeof q !== 'object') return null;
  const o = q as any;
  if (!o.text) return null;
  const type = String(o.type || '').toLowerCase();
  const topic = normField(o.topic);
  const ids = SKILL_IDS as readonly string[];
  let skill: string = LEGACY_TOPIC_TO_SKILL[topic] ?? (ids.includes(topic) ? topic : 'past');
  let format: Format;
  let raw: any;
  const common = { text: o.text, hint: o.hint, expl: o.expl, trans: o.trans };
  if (type === 'verb_context' && Array.isArray(o.blanks)) {
    skill = 'past';
    format = 'cloze';
    raw = { ...common, gaps: o.blanks.map((b: any) => ({ answer: b?.answer, base: b?.infinitive, why: b?.expl || b?.hint })) };
  } else if (type === 'choice' && Array.isArray(o.options) && o.options.length >= 4) {
    format = 'choice';
    raw = { ...common, gaps: [{ answer: o.answer, options: o.options }] };
  } else {
    format = 'fill';
    raw = { ...common, gaps: [{ answer: o.answer }] };
  }
  const level: Level = skillById(skill)?.level ?? 4;
  const strict = normalizeItem(raw, { skill, format }, level);
  if (strict) return strict;
  // 选项不合格的旧选择题退化成填空，尽量保住错题本里的题
  if (format === 'choice') return normalizeItem({ ...raw, gaps: [{ answer: o.answer }] }, { skill, format: 'fill' }, level);
  return null;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// 展示小工具（界面 / 错题本 / 答疑共用）
// ---------------------------------------------------------------------------

export type TextPart = { type: 'text'; text: string } | { type: 'gap'; index: number; base?: string };

/** 把题干拆成文字段和空格（空格后的 “(原形)” 并入空格的 base，不再出现在文字里）。fix 题返回整句。 */
export const textParts = (item: Pick<Item, 'format' | 'text' | 'gaps'>): TextPart[] => {
  if (item.format === 'fix') return [{ type: 'text', text: item.text }];
  const out: TextPart[] = [];
  let last = 0;
  let i = 0;
  for (const m of item.text.matchAll(/___(?:\s*\(([^)]*)\))?/g)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: 'text', text: item.text.slice(last, at) });
    const base = normField(m[1] ?? '') || item.gaps[i]?.base;
    out.push(base ? { type: 'gap', index: i, base } : { type: 'gap', index: i });
    i++;
    last = at + m[0].length;
  }
  if (last < item.text.length) out.push({ type: 'text', text: item.text.slice(last) });
  return out;
};

/** 改错题点词用：按词切分，保留所有字符（拼回去等于原文） */
export const tokenize = (text: string): { text: string; word: boolean }[] =>
  text
    .split(/([\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*)/u)
    .filter((t) => t !== '')
    .map((t) => ({ text: t, word: /^[\p{L}\p{N}]/u.test(t) }));

const showAnswer = (a: string) => (a === '-' ? '（不填）' : a);

/** 标准答案的简短写法：choice / fill → 答案；cloze → 各空用 “ / ” 连接；fix → “错误 → 改正” */
export const answerSummary = (item: Pick<Item, 'format' | 'gaps'>): string => {
  if (item.format === 'fix') return `${item.gaps[0]?.wrong ?? ''} → ${item.gaps[0]?.answer ?? ''}`;
  return item.gaps.map((g) => showAnswer(g.answer)).join(' / ');
};

/** 填好答案（或改好错误）的完整句子 */
export const filledText = (item: Pick<Item, 'format' | 'text' | 'gaps'>): string => {
  if (item.format === 'fix') return replaceFragment(item.text, item.gaps[0]?.wrong ?? '', item.gaps[0]?.answer ?? '');
  let i = 0;
  return item.text
    .replace(/___(?:\s*\(([^)]*)\))?/g, () => {
      const a = item.gaps[i++]?.answer ?? '';
      return a === '-' ? '' : a;
    })
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

/** 用户作答的简短写法（答疑、结果页、错题本 lastInput 用） */
export const answerText = (item: Pick<Item, 'format'>, answer: Answer): string =>
  item.format === 'fix' ? `${normField(answer[0])} → ${normField(answer[1])}` : answer.map((a) => normField(a) || '（空）').join(' / ');
