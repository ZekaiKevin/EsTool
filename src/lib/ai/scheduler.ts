// 出题位调度（docs/grammar-v2.md §4）：程序决定每道题“考什么、怎么设干扰、在什么语境里”。
//   考试特训：按 weight 分配考点（最大余数法），考点内按“最近最少考过的指纹”挑触发结构，同组不重复
//   专项练习：考点固定，考点内轮换细项 / 触发结构（同样 LRU），配方轮换（同考点相邻两题不同）
//   错题变式：沿用原题的考点、细项、触发结构、配方和题型，只换场景和名词
// 每个出题位都带一个场景 + 一个背景名词（seeds.ts）。
import { MAX_ITEMS, fingerprintOf, type Format, type Level, type Plan, type Recipe, type Skill, type Slot, type SlotHistory, type Trigger } from './model';
import { SKILLS, skillById } from './skills';
import { pickAnchor, pickScene, type Anchor, type Scene } from './seeds';

export type Rand = () => number;

const clampCount = (n: number) => Math.max(0, Math.min(MAX_ITEMS, Math.floor(Number(n) || 0)));

const shuffleWith = <T>(list: T[], rand: Rand): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// ---------------------------------------------------------------------------
// 语境种子
// ---------------------------------------------------------------------------

const sceneText = (s: Scene | undefined): string => s?.name ?? '';
/** 背景名词统一写成 “la aduana（海关）” */
const anchorText = (a: Anchor | undefined): string => (!a?.es ? '' : a.zh ? `${a.es}（${a.zh}）` : a.es);

/** 给一组出题位配场景和背景名词：同组尽量不重复 */
const seeder = (level: Level, rand: Rand) => {
  const scenes = new Set<string>();
  const anchors = new Set<string>();
  return (): { scene?: string; anchor?: string } => {
    let scene = '';
    let anchor = '';
    for (let tries = 0; tries < 6; tries++) {
      const raw = pickScene(level, rand);
      scene = sceneText(raw);
      if (!scenes.has(scene) || tries === 5) {
        anchor = anchorText(pickAnchor(level, raw, rand));
        for (let k = 0; k < 4 && anchors.has(anchor); k++) anchor = anchorText(pickAnchor(level, raw, rand));
        break;
      }
    }
    if (scene) scenes.add(scene);
    if (anchor) anchors.add(anchor);
    const out: { scene?: string; anchor?: string } = {};
    if (scene) out.scene = scene;
    if (anchor) out.anchor = anchor;
    return out;
  };
};

/** 作废重出时换一组语境（考点、触发结构、配方不变） */
export const reseedSlot = (slot: Slot, level: Level, rand: Rand = Math.random): Slot => ({ ...slot, ...seeder(level, rand)() });

// ---------------------------------------------------------------------------
// 触发结构 / 配方
// ---------------------------------------------------------------------------

/** 该难度可用的触发结构：专四只用 level 4；专八全部可用（按 EEE8_HARD_SHARE 分层抽）。专四下练专八考点（没有专四触发结构）时退回全部。 */
export const triggersFor = (skill: Skill, level: Level): Trigger[] => {
  const all = (skill.triggers ?? []).filter((t) => t && t.id);
  const ok = all.filter((t) => level === 8 || t.level !== 8);
  return ok.length ? ok : all;
};

/** 支持该题型的配方 */
export const recipesFor = (skill: Skill, format: Format, sub?: string): Recipe[] => {
  const byFormat = (skill.recipes ?? []).filter((r) => r && r.id && (!r.formats?.length || r.formats.includes(format)));
  // 配方限定了细项时，只配给这些细项；没有相配的专用配方就用通用配方
  const fit = byFormat.filter((r) => !r.subs?.length || (!!sub && r.subs.includes(sub)));
  return fit.length ? fit : byFormat.filter((r) => !r.subs?.length);
};

/** 指纹最近一次出现的位置（越大越久远；没出现过 = Infinity） */
const ageOf = (history: SlotHistory | undefined) => {
  const at = new Map<string, number>();
  (history?.fingerprints ?? []).forEach((fp, i) => {
    if (!at.has(fp)) at.set(fp, i);
  });
  return (fp: string) => (at.has(fp) ? at.get(fp)! : Number.POSITIVE_INFINITY);
};

/**
 * 考点内的触发结构队列：最近最少考过的在前（同样久远的随机），
 * 同一档里尽量让相邻两项属于不同细项。用完一轮再从头。
 */
/** 专八：考点有专八触发结构时，这个比例的出题位用专八结构（其余用基础结构，提示词里要求加难） */
export const EEE8_HARD_SHARE = 0.75;

const triggerQueue = (skill: Skill, level: Level, age: (fp: string) => number, rand: Rand) => {
  const list = triggersFor(skill, level);
  const hard = level === 8 ? list.filter((t) => t.level === 8) : [];
  const basic = list.filter((t) => t.level !== 8);
  // 专八分两层轮换：以前专八“全部可用”时基础结构占多数，抽到的大多还是专四的考法，难的只有词汇
  if (hard.length && basic.length) {
    const qh = lruQueue(skill, hard, age, rand);
    const qb = lruQueue(skill, basic, age, rand);
    return (): Trigger | undefined => (rand() < EEE8_HARD_SHARE ? qh() : qb());
  }
  return lruQueue(skill, list, age, rand);
};

const lruQueue = (skill: Skill, list: Trigger[], age: (fp: string) => number, rand: Rand) => {
  const ranked = shuffleWith(list, rand)
    .map((t) => ({ t, a: age(fingerprintOf({ skill: skill.id, trigger: t.id })) }))
    .sort((x, y) => y.a - x.a);
  const order: Trigger[] = [];
  let lastSub = '';
  while (ranked.length) {
    const top = ranked[0].a;
    let k = ranked.findIndex((r) => r.a === top && r.t.sub !== lastSub);
    if (k < 0) k = 0;
    const [r] = ranked.splice(k, 1);
    order.push(r.t);
    lastSub = r.t.sub;
  }
  let i = 0;
  return (): Trigger | undefined => (order.length ? order[i++ % order.length] : undefined);
};

/** 配方轮换：同一考点连续两题尽量不用同一种配方 */
const recipeRotor = (skill: Skill, rand: Rand) => {
  let last = '';
  const offset = Math.floor(rand() * 97);
  let n = 0;
  return (format: Format, sub?: string): Recipe | undefined => {
    const list = recipesFor(skill, format, sub);
    if (!list.length) return undefined;
    let pick = list[(offset + n++) % list.length];
    if (pick.id === last && list.length > 1) pick = list[(offset + n++) % list.length];
    last = pick.id;
    return pick;
  };
};

/** 细项轮换（考点没有触发结构时的退路） */
const subRotor = (skill: Skill, rand: Rand) => {
  const start = Math.floor(rand() * Math.max(1, skill.subs.length));
  let n = 0;
  return () => (skill.subs.length ? skill.subs[(start + n++) % skill.subs.length] : undefined);
};

const makeSlot = (skill: Skill, format: Format, trigger: Trigger | undefined, pickRecipe: (format: Format, sub?: string) => Recipe | undefined, sub: string | undefined): Slot => {
  const slot: Slot = { skill: skill.id, format };
  const s = trigger?.sub || sub;
  const recipe = pickRecipe(format, s);
  if (s) slot.sub = s;
  if (trigger) slot.trigger = trigger.id;
  if (recipe) slot.recipe = recipe.id;
  return slot;
};

// ---------------------------------------------------------------------------
// 三种计划
// ---------------------------------------------------------------------------

/** 最大余数法：整数部分直接分，余下名额给小数部分最大的（并列随机） */
export const allocate = (weights: number[], n: number, rand: Rand = Math.random): number[] => {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!n || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (n * w) / total);
  const alloc = exact.map(Math.floor);
  let left = n - alloc.reduce((a, b) => a + b, 0);
  const order = shuffleWith(
    exact.map((e, i) => ({ i, f: e - alloc[i] })),
    rand,
  ).sort((a, b) => b.f - a.f);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) alloc[order[k].i]++;
  return alloc;
};

const examSlots = (level: Level, count: number, history: SlotHistory | undefined, rand: Rand): Slot[] => {
  const n = clampCount(count);
  const pool = SKILLS.filter((s) => s.weight[level] > 0 && s.formats.includes('choice'));
  if (!n || !pool.length) return [];
  const alloc = allocate(
    pool.map((s) => s.weight[level]),
    n,
    rand,
  );
  const age = ageOf(history);
  const slots: Slot[] = [];
  pool.forEach((s, i) => {
    if (!alloc[i]) return;
    const nextTrigger = triggerQueue(s, level, age, rand);
    const nextRecipe = recipeRotor(s, rand);
    const nextSub = subRotor(s, rand);
    for (let k = 0; k < alloc[i]; k++) slots.push(makeSlot(s, 'choice', nextTrigger(), nextRecipe, nextSub()));
  });
  return shuffleWith(slots, rand);
};

/** 按考点练：考点 × 题型轮流平均分配；考点不支持所选题型时用它的第一个题型 */
const skillSlots = (level: Level, ids: string[], formats: Format[], count: number, history: SlotHistory | undefined, rand: Rand): Slot[] => {
  const n = clampCount(count);
  const seen = new Set<string>();
  const list = ids.map(skillById).filter((s): s is Skill => !!s && !seen.has(s.id) && !!seen.add(s.id));
  if (!n || !list.length) return [];
  const age = ageOf(history);
  const state = list.map((s) => {
    const fs = s.formats.filter((f) => formats.includes(f));
    return { s, fs: fs.length ? fs : [s.formats[0]], trigger: triggerQueue(s, level, age, rand), recipe: recipeRotor(s, rand), sub: subRotor(s, rand) };
  });
  const slots: Slot[] = [];
  for (let round = 0; slots.length < n; round++) {
    for (let i = 0; i < state.length && slots.length < n; i++) {
      const st = state[i];
      const format = st.fs[(round + i) % st.fs.length];
      slots.push(makeSlot(st.s, format, st.trigger(), st.recipe, st.sub()));
    }
  }
  return slots;
};

const variantSlots = (from: Plan & { kind: 'variants' }): Slot[] =>
  from.from.slice(0, MAX_ITEMS).map((ref) => {
    const slot: Slot = { skill: ref.skill, format: ref.format, ref };
    if (ref.sub) slot.sub = ref.sub;
    if (ref.trigger) slot.trigger = ref.trigger;
    if (ref.recipe) slot.recipe = ref.recipe;
    return slot;
  });

/**
 * 篇章（模拟考试）的空位分配：pool = 考点 → 比例。按比例分配空数，考点内按 LRU 挑触发结构、轮换配方。
 * 整篇共用一个场景 + 背景名词（返回的 seed），每个空不再单独配语境。顺序打乱，模型可以按情节自由安排。
 */
export const passageSlots = (
  pool: Record<string, number>,
  level: Level,
  n: number,
  format: Format,
  history?: SlotHistory,
  rand: Rand = Math.random,
): { slots: Slot[]; scene?: string; anchor?: string } => {
  const skills = Object.keys(pool)
    .map(skillById)
    .filter((s): s is Skill => !!s && pool[s.id] > 0);
  if (!n || !skills.length) return { slots: [] };
  const alloc = allocate(
    skills.map((s) => pool[s.id]),
    n,
    rand,
  );
  const age = ageOf(history);
  const slots: Slot[] = [];
  skills.forEach((s, i) => {
    if (!alloc[i]) return;
    const nextTrigger = triggerQueue(s, level, age, rand);
    const nextRecipe = recipeRotor(s, rand);
    const nextSub = subRotor(s, rand);
    // 篇章里的选择空用单选配方；变位空没有配方
    for (let k = 0; k < alloc[i]; k++) slots.push(makeSlot(s, format, nextTrigger(), format === 'choice' ? nextRecipe : () => undefined, nextSub()));
  });
  return { slots: shuffleWith(slots, rand), ...seeder(level, rand)() };
};

/**
 * 出题位分配。history：最近出过的指纹（新的在前），由 run.ts 从作答日志取。
 * rand 只在测试里替换。
 */
export const planSlots = (plan: Plan, history?: SlotHistory, rand: Rand = Math.random): Slot[] => {
  const slots =
    plan.kind === 'exam'
      ? examSlots(plan.level, plan.count, history, rand)
      : plan.kind === 'skills'
        ? skillSlots(plan.level, plan.skills, plan.formats, plan.count, history, rand)
        : variantSlots(plan);
  const seed = seeder(plan.level, rand);
  return slots.map((s) => ({ ...s, ...seed() }));
};
