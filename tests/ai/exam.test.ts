// 模拟考试：卷面结构、篇章校验、短文空 → 单句题、判分、篇章审题解析、篇章空位调度。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAPERS, gradeExam, numberQuestions, paperTotals, passageSizes, type PaperContent } from '../../src/lib/ai/exam';
import { checkGap, gapToItem, normalizePassage } from '../../src/lib/ai/item';
import { passageSlots } from '../../src/lib/ai/scheduler';
import { buildPassagePrompt, buildPassageRepairPrompt, buildPassageVerifyPrompt, parsePassageVerify, PASSAGE_MARKER, PASSAGE_REPAIR_MARKER, PASSAGE_VERIFY_MARKER } from '../../src/lib/ai/prompt';
import { passageFlags } from '../../src/lib/ai/filters';
import { skillById } from '../../src/lib/ai/skills';
import type { Item, Slot } from '../../src/lib/ai/model';

test('卷面：专四 56 题 33 分；专八 30 题、不设分值', () => {
  assert.deepEqual(paperTotals(PAPERS[4]), { count: 56, points: 33 });
  assert.deepEqual(paperTotals(PAPERS[8]), { count: 30, points: null });
  assert.deepEqual(passageSizes(PAPERS[4].sections[2]), [10, 10, 10]);
  assert.deepEqual(passageSizes(PAPERS[4].sections[1]), [16]);
});

test('篇章空位：按比例分配、只用卷面规定的考点，整篇一个场景', () => {
  const sec = PAPERS[4].sections[2];
  let seed = 7;
  const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const { slots, scene } = passageSlots(sec.pool!, 4, 10, 'fill', undefined, rand);
  assert.equal(slots.length, 10);
  assert.ok(scene);
  for (const s of slots) {
    assert.ok(Object.keys(sec.pool!).includes(s.skill), s.skill);
    assert.equal(s.format, 'fill');
    assert.equal(s.recipe, undefined);
  }
  const choice = passageSlots(PAPERS[4].sections[1].pool!, 4, 16, 'choice', undefined, rand).slots;
  assert.equal(choice.length, 16);
  assert.ok(choice.every((s) => ['article', 'prep', 'regimen'].includes(s.skill)));
});

const slots3: Slot[] = [
  { skill: 'prep', format: 'choice', trigger: 't1' },
  { skill: 'article', format: 'choice' },
  { skill: 'regimen', format: 'choice' },
];
const rawChoice = {
  text: 'El verano pasado fui ___ Granada con mis padres. Llegamos tarde y fuimos directamente ___ hotel. Nunca olvidaré ___ aquel viaje.',
  gaps: [
    { slot: 2, answer: 'a', options: ['a', 'en', 'de', 'por'], why: '方向' },
    { slot: 1, answer: 'al', options: ['al', 'a', 'en el', 'el'], why: '缩合' },
    { answer: '-', options: ['-', 'a', 'el', 'de'], why: '直接宾语是事物' },
  ],
};

test('篇章校验：空数、选项、slot 对应考点；没写 slot 的按顺序补', () => {
  const p = normalizePassage(rawChoice, slots3, 'choice', 4)!;
  assert.ok(p);
  assert.equal(p.gaps.length, 3);
  assert.deepEqual(
    p.gaps.map((g) => g.skill),
    ['article', 'prep', 'regimen'],
  );
  assert.equal(p.gaps[1].trigger, 't1');
  assert.equal(p.gaps[2].answer, '-');
  for (const g of p.gaps) assert.equal(g.options!.length, 4);
  // 空数不对 / 答案不在选项里 → 不合格
  assert.equal(normalizePassage({ ...rawChoice, text: rawChoice.text.replace('___ Granada', 'a Granada') }, slots3, 'choice', 4), null);
  assert.equal(normalizePassage({ ...rawChoice, gaps: [{ ...rawChoice.gaps[0], answer: 'hacia' }, ...rawChoice.gaps.slice(1)] }, slots3, 'choice', 4), null);
});

const slots2: Slot[] = [
  { skill: 'past', format: 'fill' },
  { skill: 'subj-noun', format: 'fill' },
];
const rawFill = {
  text: 'Cuando yo ___ (ser) niño, vivía en un pueblo. Mi abuela me dijo que no ___ miedo.',
  gaps: [
    { slot: 1, answer: 'era', why: '背景' },
    { slot: 2, answer: 'tuviera / tuviese', base: 'tener', why: '过去的要求' },
  ],
};

test('篇章校验（变位）：缺 (原形) 的空补上；/ 分隔的写法进 alts', () => {
  const p = normalizePassage(rawFill, slots2, 'fill', 4)!;
  assert.ok(p);
  assert.match(p.text, /no ___ \(tener\) miedo/);
  assert.deepEqual(p.gaps[1].alts, ['tuviese']);
});

test('短文空 → 单句题：取所在句子，其他空填上答案', () => {
  const p = normalizePassage(rawChoice, slots3, 'choice', 4)!;
  const it = gapToItem(p, 1);
  assert.equal(it.format, 'choice');
  assert.equal(it.text, 'Llegamos tarde y fuimos directamente ___ hotel.');
  assert.equal(it.skill, 'prep');
  const it3 = gapToItem(p, 2);
  assert.equal(it3.text, 'Nunca olvidaré ___ aquel viaje.');
  const f = normalizePassage(rawFill, slots2, 'fill', 4)!;
  const v = gapToItem(f, 1);
  assert.equal(v.format, 'fill');
  assert.equal(v.text, 'Mi abuela me dijo que no ___ (tener) miedo.');
  assert.equal(v.gaps[0].base, 'tener');
});

test('判分：选择空严格；变位空只差重音记 accent；分歧空两种答案都给分', () => {
  const p = normalizePassage(rawFill, slots2, 'fill', 4)!;
  assert.equal(checkGap(p.gaps[0], 'era', 'fill'), 'right');
  assert.equal(checkGap(p.gaps[1], 'tuvíera', 'fill'), 'accent');
  assert.equal(checkGap(p.gaps[1], 'tenga', 'fill'), 'wrong');
  assert.equal(checkGap({ ...p.gaps[1], disputed: 'tenga' }, 'tenga', 'fill'), 'right');
  const c = normalizePassage(rawChoice, slots3, 'choice', 4)!;
  assert.equal(checkGap(c.gaps[2], '（不填）', 'choice'), 'right', '复核时模型会照抄选项上显示的字');
  assert.equal(checkGap(c.gaps[2], '-', 'choice'), 'right');
});

const single = (n: number): Item => ({
  id: `choice::s${n}`,
  skill: 'past',
  level: 4,
  format: 'choice',
  text: `Frase ${n} con ___ hueco.`,
  gaps: [{ answer: 'a', alts: [], options: ['a', 'b', 'c', 'd'] }],
  hint: '',
  expl: 'e',
  trans: '',
});

test('交卷判分：题号连续、按部分算分、没出好的短文占位不打乱题号', () => {
  const choice = normalizePassage(rawChoice, slots3, 'choice', 4)!;
  const spec = PAPERS[4];
  const content: PaperContent = {
    paper: 4,
    sections: [
      { spec: { ...spec.sections[0], count: 2 }, items: [single(1), single(2)], passages: [] },
      { spec: { ...spec.sections[1], count: 3 }, items: [], passages: [choice] },
      { spec: { ...spec.sections[2], count: 4, passages: 2 }, items: [], passages: [normalizePassage(rawFill, slots2, 'fill', 4)!, null] },
    ],
  };
  const { ready, slots } = numberQuestions(content);
  assert.equal(slots.length, 9);
  assert.equal(ready.length, 7);
  assert.deepEqual(
    ready.map((q) => q.no),
    [1, 2, 3, 4, 5, 6, 7],
  );
  const r = gradeExam(content, { 'single:0': 'a', 'single:1': 'b', 'prep:0:0': 'a', 'prep:0:1': 'al', 'prep:0:2': 'el', 'verb:0:0': 'era' });
  assert.equal(r.unit, '分');
  assert.deepEqual(
    r.parts.map((p) => [p.got, p.max]),
    [
      [1, 2],
      [1, 1.5],
      [0.5, 1],
    ],
  );
  assert.equal(r.score, 2.5);
  assert.equal(r.right, 4);
  assert.equal(r.total, 7);
  assert.equal(r.qs.find((q) => q.key === 'prep:0:2')!.answer, '（不填）');
  // 最弱的考点在前
  assert.equal(r.skills[0].got / r.skills[0].n <= r.skills[r.skills.length - 1].got / r.skills[r.skills.length - 1].n, true);
});

test('篇章提示词带标记和每条指派；审题不给答案；审题解析找出分歧的空', () => {
  const prompt = buildPassagePrompt({ section: '冠词与介词', format: 'choice', level: 4, slots: slots3, words: '220–300', scene: '旅行与交通', anchor: 'la aduana（海关）' });
  assert.ok(prompt.includes(PASSAGE_MARKER));
  assert.equal((prompt.match(/^\d+\. 考点「/gm) || []).length, 3);
  const p = normalizePassage(rawChoice, slots3, 'choice', 4)!;
  const vp = buildPassageVerifyPrompt(p, '冠词与介词');
  assert.ok(vp.includes(PASSAGE_VERIFY_MARKER));
  assert.ok(vp.includes('(1)___'));
  assert.ok(!vp.includes('方向'));
  const defenseOf = (i: number, also: string[] = []) => Object.fromEntries(p.gaps[i].options!.filter((o) => o !== p.gaps[i].answer).map((o) => [o, also.includes(o)]));
  const full = [0, 1, 2].map((i) => defenseOf(i));
  const ok = parsePassageVerify(JSON.stringify({ answers: ['a', 'al', '-'], defense: full, ambiguous: [], natural: 5, reason: '无' }), p);
  assert.deepEqual(ok.failed, []);
  // 选择空的反方辩护漏写 → 这一空算没审过；判“也成立” → 有歧义
  const lazy = parsePassageVerify(JSON.stringify({ answers: ['a', 'al', '-'], defense: [full[0], {}, full[2]], ambiguous: [], natural: 5 }), p);
  assert.deepEqual(lazy.failed, [1]);
  assert.match(lazy.notes[1], /没有逐个检查/);
  const also = parsePassageVerify(JSON.stringify({ answers: ['a', 'al', '-'], defense: [defenseOf(0, ['en']), full[1], full[2]], ambiguous: [], natural: 5 }), p);
  assert.deepEqual(also.failed, [0]);
  assert.match(also.notes[0], /en/);
  const k = p.gaps[1].options!.findIndex((o) => o !== 'al');
  const letter = 'ABCD'[k];
  const bad = parsePassageVerify(JSON.stringify({ answers: ['a', letter, '-'], defense: full, ambiguous: [3], natural: 5 }), p);
  assert.deepEqual(bad.failed, [1, 2]);
  assert.equal(bad.alt[1], p.gaps[1].options![k]);
  assert.equal(parsePassageVerify('乱码', p).parsed, false);
  // 返修：只改有问题的空，带上原来的 slot
  const rp = buildPassageRepairPrompt(p, '冠词与介词', { 1: '「a」也说得通' });
  assert.ok(rp.includes(PASSAGE_REPAIR_MARKER));
  assert.ok(rp.includes('第 2 空：「a」也说得通'));
  assert.ok(rp.includes('"slot":1'));
});

test('篇章审题附上每个空的规则卡（不含答案）', () => {
  const sk = skillById('prep')!;
  const t = sk.triggers[0];
  const p = normalizePassage(rawChoice, [{ skill: 'prep', format: 'choice', trigger: t.id }, slots3[1], slots3[2]], 'choice', 4)!;
  const vp = buildPassageVerifyPrompt(p, '冠词与介词');
  assert.ok(vp.includes('判断依据'));
  assert.ok(vp.includes(t.rule));
});

test('短文选择空的程序检查：-ra / -se 同现、选项不平行', () => {
  const p = normalizePassage(
    {
      text: 'Ojalá ___ más tiempo. Mi hermano ___ cada día. Fui ___ casa.',
      gaps: [
        { answer: 'tuviera', options: ['tuviera', 'tuviese', 'tenga', 'tenía'] },
        { answer: 'no se habría levantado nunca tan tarde', options: ['no se habría levantado nunca tan tarde', 'llega', 'sale', 'come'] },
        { answer: 'a', options: ['a', 'en', 'de', 'por'] },
      ],
    },
    slots3,
    'choice',
    4,
  )!;
  const flags = passageFlags(p);
  assert.deepEqual(Object.keys(flags).map(Number), [0, 1]);
  assert.match(flags[0], /-ra/);
});

test('实验“先构思再出题”：开关决定提示词；按开 / 关统计句式重复度和作废率', async () => {
  const { buildGenPrompt, RED_LINES } = await import('../../src/lib/ai/prompt');
  const { brainstormStats } = await import('../../src/lib/db/stats');
  const slots: Slot[] = [{ skill: 'past', format: 'choice' }];
  assert.ok(buildGenPrompt(slots, 4, [], { brainstorm: true }).includes('"ideas"'));
  assert.ok(!buildGenPrompt(slots, 4, []).includes('"ideas"'));
  // 所有题的红线都在出题提示词里
  for (const r of RED_LINES) assert.ok(buildGenPrompt(slots, 4, []).includes(r));
  const sess = (brainstorm: boolean, prompts: string[], rejected: number) => ({
    id: String(Math.random()),
    t: Date.now(),
    kind: 'ai' as const,
    title: '',
    subtitle: '',
    total: prompts.length,
    right: 0,
    accent: 0,
    durationMs: 0,
    bestStreak: 0,
    compareKey: '',
    items: prompts.map((prompt) => ({ prompt, answer: '', user: '', verdict: 'right' as const, tag: '' })),
    rejected: { ambiguous: rejected },
    brainstorm,
  });
  const st = brainstormStats([
    sess(true, ['Ayer Marta compró un abrigo rojo en el mercado de abastos.', 'El tren nocturno llegó a Sevilla con dos horas de retraso.'], 1),
    sess(false, ['Ayer Marta compró un abrigo rojo en el mercado de abastos.', 'Ayer Pedro compró un abrigo rojo en el mercado de abastos.'], 4),
  ]);
  assert.equal(st.on.n, 1);
  assert.equal(st.off.n, 1);
  assert.ok(st.off.repeat! > st.on.repeat!, '只换了人名的一组重复度更高');
  assert.equal(st.on.rejectPer10, 5);
  assert.equal(st.off.rejectPer10, 20);
});
