// 出题位调度（docs/grammar.md §4）：考点分配、触发结构 LRU、同组指纹不重复、难度过滤、配方与题型、语境种子。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintOf, type Item, type Level, type Slot } from '../../src/lib/ai/model';
import { SKILLS, skillById } from '../../src/lib/ai/skills';
import { allocate, planSlots, recipesFor, triggersFor } from '../../src/lib/ai/scheduler';

/** 可复现的随机数（mulberry32） */
const seeded = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const hasTriggers = SKILLS.some((s) => (s.triggers ?? []).length > 0);
const needContent = hasTriggers ? false : 'skills.ts 还没有触发结构';
const fps = (slots: Slot[]) => slots.map((s) => fingerprintOf(s));
const triggerById = (skill: string, id?: string) => (skillById(skill)?.triggers ?? []).find((t) => t.id === id);

test('最大余数法：总数正确，每项与精确值相差不到 1', () => {
  const w = [14, 10, 7, 5, 3, 1];
  for (const n of [1, 5, 10, 20, 30]) {
    const a = allocate(w, n, seeded(n));
    assert.equal(a.reduce((x, y) => x + y, 0), n);
    const total = w.reduce((x, y) => x + y, 0);
    a.forEach((k, i) => assert.ok(Math.abs(k - (n * w[i]) / total) < 1, `n=${n} 第 ${i} 项分到 ${k}`));
  }
  assert.deepEqual(allocate([0, 0], 5), [0, 0]);
});

test('考试特训：全是单选、按 weight 分配、只出该级别的考点', () => {
  for (const level of [4, 8] as const) {
    for (const count of [10, 20, 30]) {
      const slots = planSlots({ kind: 'exam', level, count }, undefined, seeded(count + level));
      assert.equal(slots.length, count);
      assert.ok(slots.every((s) => s.format === 'choice'));
      const pool = SKILLS.filter((s) => s.weight[level] > 0 && s.formats.includes('choice'));
      const total = pool.reduce((n, s) => n + s.weight[level], 0);
      for (const sk of pool) {
        const got = slots.filter((s) => s.skill === sk.id).length;
        assert.ok(Math.abs(got - (count * sk.weight[level]) / total) < 1, `${sk.id} 分到 ${got} 题`);
      }
      assert.ok(slots.every((s) => pool.some((p) => p.id === s.skill)));
    }
  }
});

test('考试特训：同组指纹不重复（可用触发结构够用时）', { skip: needContent }, () => {
  for (const level of [4, 8] as const) {
    for (let seed = 1; seed <= 20; seed++) {
      const slots = planSlots({ kind: 'exam', level, count: 30 }, undefined, seeded(seed));
      const bySkill = new Map<string, Slot[]>();
      slots.forEach((s) => bySkill.set(s.skill, [...(bySkill.get(s.skill) || []), s]));
      for (const [id, list] of bySkill) {
        const avail = triggersFor(skillById(id)!, level).length;
        if (!avail) continue;
        const distinct = new Set(fps(list)).size;
        assert.equal(distinct, Math.min(list.length, avail), `${id}：${list.length} 题只用了 ${distinct} 个触发结构（可用 ${avail}）`);
      }
    }
  }
});

test('难度：专四只用专四的触发结构；专八可以用专八的', { skip: needContent }, () => {
  for (let seed = 1; seed <= 20; seed++) {
    for (const s of planSlots({ kind: 'exam', level: 4, count: 30 }, undefined, seeded(seed))) {
      const t = triggerById(s.skill, s.trigger);
      if (t) assert.equal(t.level, 4, `${s.skill}/${t.id} 是专八触发结构`);
    }
  }
  const with8 = SKILLS.find((s) => s.weight[8] > 0 && (s.triggers ?? []).some((t) => t.level === 8) && (s.triggers ?? []).some((t) => t.level === 4));
  if (with8) {
    const n = triggersFor(with8, 8).length;
    const slots = planSlots({ kind: 'skills', level: 8, skills: [with8.id], formats: [with8.formats[0]], count: n }, undefined, seeded(3));
    assert.ok(slots.some((s) => triggerById(s.skill, s.trigger)?.level === 8));
    const slots4 = planSlots({ kind: 'skills', level: 4, skills: [with8.id], formats: [with8.formats[0]], count: n }, undefined, seeded(3));
    assert.ok(slots4.every((s) => triggerById(s.skill, s.trigger)?.level === 4));
  }
});

test('LRU：优先出没考过的触发结构，其次最久没考的', { skip: needContent }, () => {
  const sk = SKILLS.filter((s) => s.weight[4] > 0).find((s) => triggersFor(s, 4).length >= 3)!;
  assert.ok(sk, '需要一个至少 3 个触发结构的专四考点');
  const ts = triggersFor(sk, 4);
  const fp = (id: string) => fingerprintOf({ skill: sk.id, trigger: id });
  const plan = { kind: 'skills' as const, level: 4 as Level, skills: [sk.id], formats: [sk.formats[0]], count: 1 };
  // 只有一个没考过 → 一定选它
  for (let seed = 1; seed <= 10; seed++) {
    const fresh = ts[seed % ts.length];
    const history = { fingerprints: ts.filter((t) => t !== fresh).map((t) => fp(t.id)) };
    assert.equal(planSlots(plan, history, seeded(seed))[0].trigger, fresh.id);
  }
  // 全考过 → 选最久没考的（history 新的在前，最后一个最旧）
  for (let seed = 1; seed <= 10; seed++) {
    const r = seeded(seed);
    const order = [...ts].sort(() => r() - 0.5);
    const history = { fingerprints: [...order.map((t) => fp(t.id)), 'other|x'] };
    assert.equal(planSlots(plan, history, seeded(seed))[0].trigger, order[order.length - 1].id);
  }
  // 出两题：按“久远程度”取前两个
  const history = { fingerprints: ts.map((t) => fp(t.id)) };
  const two = planSlots({ ...plan, count: 2 }, history, seeded(7)).map((s) => s.trigger);
  assert.deepEqual(two, [ts[ts.length - 1].id, ts[ts.length - 2].id]);
});

test('专项练习：考点内轮换触发结构；配方支持该题型，同考点相邻两题不同', { skip: needContent }, () => {
  for (let seed = 1; seed <= 20; seed++) {
    const ids = SKILLS.filter((s) => s.level === 4).map((s) => s.id).slice(seed % 5, (seed % 5) + 3);
    const slots = planSlots({ kind: 'skills', level: 4, skills: ids, formats: ['choice', 'fill', 'fix', 'cloze'], count: 18 }, undefined, seeded(seed));
    assert.equal(slots.length, 18);
    for (const id of ids) {
      const sk = skillById(id)!;
      const list = slots.filter((s) => s.skill === id);
      const avail = triggersFor(sk, 4).length;
      if (avail) assert.equal(new Set(list.map((s) => s.trigger)).size, Math.min(list.length, avail), `${id} 的触发结构没有轮换`);
      let prev = '';
      for (const s of list) {
        assert.ok(sk.formats.includes(s.format));
        if (s.recipe) {
          const r = (sk.recipes ?? []).find((x) => x.id === s.recipe)!;
          assert.ok(r, `${id} 没有配方 ${s.recipe}`);
          assert.ok(!r.formats?.length || r.formats.includes(s.format), `${id}/${r.id} 不支持 ${s.format}`);
          if (prev && recipesFor(sk, s.format).length > 1) assert.notEqual(s.recipe, prev, `${id} 相邻两题用了同一种配方`);
          prev = s.recipe;
        } else {
          assert.equal(recipesFor(sk, s.format).length, 0, `${id} 有 ${s.format} 配方却没分配`);
        }
        const t = triggerById(id, s.trigger);
        if (t) assert.equal(s.sub, t.sub, '细项跟着触发结构走');
      }
    }
  }
});

test('语境种子：每个出题位都有场景和背景名词，名词带中文', () => {
  const slots = planSlots({ kind: 'exam', level: 8, count: 20 }, undefined, seeded(11));
  for (const s of slots) {
    assert.ok(s.scene && s.scene.length > 1, '缺场景');
    assert.ok(s.anchor && /（.+）$/.test(s.anchor), `背景名词格式不对：${s.anchor}`);
  }
  assert.ok(new Set(slots.map((s) => s.anchor)).size >= 15, '同组背景名词应基本不重复');
});

test('错题变式：沿用考点 / 细项 / 触发结构 / 配方 / 题型，只换场景和名词', () => {
  const ref: Item = {
    id: 'choice::x',
    skill: 'subj-adv',
    sub: 'cuando + 将来动作',
    trigger: 't1',
    recipe: 'r1',
    level: 4,
    format: 'choice',
    text: 'x ___',
    gaps: [{ answer: 'a', alts: [], options: ['a', 'b', 'c', 'd'] }],
    hint: '',
    expl: '',
    trans: '',
  };
  const slots = planSlots({ kind: 'variants', level: 4, from: [ref, ref] }, undefined, seeded(5));
  assert.equal(slots.length, 2);
  for (const s of slots) {
    assert.equal(s.ref, ref);
    assert.deepEqual([s.skill, s.sub, s.trigger, s.recipe, s.format], ['subj-adv', 'cuando + 将来动作', 't1', 'r1', 'choice']);
    assert.ok(s.scene && s.anchor);
  }
});

test('配方与细项相配：限定了细项的配方只派给这些细项', () => {

  for (let k = 0; k < 20; k++) {
    for (const s of planSlots({ kind: 'skills', level: 8, skills: ['prep', 'synonym', 'regimen', 'nonfinite', 'comparison'], formats: ['choice', 'fix'], count: 30 })) {
      if (!s.recipe) continue;
      const r = skillById(s.skill)!.recipes.find((x) => x.id === s.recipe)!;
      if (r.subs?.length) assert.ok(r.subs.includes(s.sub!), `${s.skill} 的配方 ${r.id}（${r.name}）被派给了细项「${s.sub}」`);
    }
  }
});
