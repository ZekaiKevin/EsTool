import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AXIS_PHRASES, AXIS_VERB_TABLE } from '../../src/data/axisVerbs';
import { AXIS, TRIGGERS, axisForm, axisItemFor, axisSentence, axisVerb, fitsAxis, makeAxisItem, mergeStops, planAxis, stopOf, triggerById } from '../../src/lib/spanish/tenseAxis';
import { alternatives, diagnoseVerbAnswer, parseVerbData } from '../../src/lib/spanish/verbs';

const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const say = (base: 'now' | 'past', stop: string, trigger: string, verb: string, p: number) => {
  const st = AXIS[base].find((s) => s.id === stop)!;
  const t = triggerById(trigger);
  const v = axisVerb(verb)!;
  const s = axisSentence({ base, stop: st, trigger: t, verb: v, p });
  return `${s.pre} ${axisForm(v, t.mood === 'ind' ? st.ind : st.sub, p)} ${s.post}`;
};

test('陈述式和虚拟式一一对上（NGLE 24.1）', () => {
  const pairs = (base: 'now' | 'past') => AXIS[base].map((s) => [s.ind, s.sub]);
  assert.deepEqual(pairs('now'), [
    ['preterite', 'subjImperfect'],
    ['perfect', 'subjPerfect'],
    ['indicative', 'subjunctive'],
    ['futureImperfect', 'subjunctive'],
    ['futurePerfect', 'subjPerfect'],
  ]);
  assert.deepEqual(pairs('past'), [
    ['pluperfect', 'subjPluperfect'],
    ['imperfect', 'subjImperfect'],
    ['conditional', 'subjImperfect'],
    ['conditionalPerfect', 'subjPluperfect'],
  ]);
});

test('句子', () => {
  assert.equal(say('now', 'n4', 'creer', 'estar', 2), 'Creo que Ana estará en casa mañana.');
  assert.equal(say('now', 'n4', 'noCreer', 'estar', 2), 'No creo que Ana esté en casa mañana.');
  assert.equal(say('now', 'n1', 'noCreer', 'venir', 5), 'No creo que mis padres vinieran a clase ayer.');
  assert.equal(say('now', 'n5', 'noCreer', 'terminar', 3), 'No creo que ya hayamos terminado el trabajo para el lunes.');
  assert.equal(say('past', 'p1', 'noCreer', 'hacer', 1), 'No creía que hubieras hecho los deberes el día anterior.');
  assert.equal(say('past', 'p3', 'creer', 'salir', 4), 'Creía que saldríais de viaje al día siguiente.');
  // yo 和 él 同形时写出 yo，不同形时不写；复数主语用复数形容词
  assert.equal(say('past', 'p3', 'creer', 'ser', 0), 'Creía que yo sería puntual al día siguiente.');
  assert.equal(say('now', 'n3', 'creer', 'ser', 0), 'Creo que soy puntual ahora.');
  assert.equal(say('now', 'n3', 'noCreer', 'ser', 5), 'No creo que mis padres sean puntuales ahora.');
  assert.equal(say('now', 'n3', 'noCreer', 'levantarse', 2), 'No creo que Ana se levante temprano ahora.');
});

test('中文跟着位置和主句变', () => {
  const zh = (base: 'now' | 'past', stop: string, trigger: string, verb: string, p: number) =>
    axisSentence({ base, stop: AXIS[base].find((s) => s.id === stop)!, trigger: triggerById(trigger), verb: axisVerb(verb)!, p }).zh;
  assert.equal(zh('now', 'n4', 'noCreer', 'estar', 2), '我不觉得 Ana 明天会在家。');
  assert.equal(zh('now', 'n3', 'creer', 'hacer', 1), '我觉得你现在在做作业。');
  assert.equal(zh('now', 'n4', 'querer', 'estar', 2), '我想让 Ana 明天在家。');
  assert.equal(zh('now', 'n4', 'esperar', 'seguir', 2), '我希望 Ana 明天还能在马德里。');
  assert.equal(zh('now', 'n4', 'creer', 'poder', 2), '我觉得 Ana 明天能来。');
  assert.equal(zh('past', 'p4', 'creer', 'leer', 5), '我当时觉得我父母下周一前会看完那本书。');
});

test('虚拟式里现在和将来并成一格', () => {
  assert.deepEqual(mergeStops('now', 'sub').map((x) => x.span), [1, 1, 2, 1]);
  assert.deepEqual(mergeStops('past', 'sub').map((x) => x.span), [1, 2, 1]);
  assert.ok(mergeStops('now', 'ind').every((x) => x.span === 1));
});

test('动词表：形式齐全，短语都有动词', () => {
  const verbs = parseVerbData(AXIS_VERB_TABLE);
  assert.equal(verbs.length, AXIS_VERB_TABLE.split('\n').length);
  for (const v of verbs) {
    assert.ok(fitsAxis(v), v.verb);
    for (const s of [...AXIS.now, ...AXIS.past])
      for (const t of [s.ind, s.sub, s.also].filter((x) => !!x)) for (let p = 0; p < 6; p++) assert.ok(axisForm(v, t!, p), `${v.verb} ${t} ${p}`);
  }
  for (const p of AXIS_PHRASES) assert.ok(axisVerb(p.verb), p.verb);
  assert.equal(new Set(AXIS_PHRASES.map((p) => p.verb)).size, AXIS_PHRASES.length);
});

test('出一组：数量够、不重复、答案填进去判对、位置都练到', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const items = planAxis({ count: 20, mood: 'mix', rnd: rng(seed) });
    assert.equal(items.length, 20);
    assert.ok(new Set(items.map((x) => `${x.cue.base}${x.cue.stop}${x.cue.mood}`)).size >= 17);
    for (const [i, x] of items.entries()) {
      const st = stopOf(x.cue);
      assert.equal(x.typeId, x.cue.mood === 'ind' ? st.ind : st.sub);
      assert.ok(diagnoseVerbAnswer(alternatives(x.correct)[0], { correct: x.correct, typeId: x.typeId, pIndex: x.pIndex, verbObj: x.verb }).isCorrect);
      if (i) assert.notEqual(x.verb.verb, items[i - 1].verb.verb);
      assert.ok(x.cue.zh.endsWith('。') && !x.cue.zh.includes('~'), x.cue.zh);
      assert.ok(!/  /.test(`${x.cue.pre} ${x.correct} ${x.cue.post}`));
      if (st.by) assert.match(x.cue.pre, / ya$/);
      // 主句是“我想 / 我希望 / 我很高兴”，从句不能还是“我”
      if (x.pIndex === 0) assert.doesNotMatch(x.cue.pre, /^(Quiero|Quería|Espero|Esperaba|Me alegr)/);
      // 想要、希望只管以后的事
      if (/^(Quiero|Quería|Espero|Esperaba)/.test(x.cue.pre)) assert.equal(st.rel, 'after');
    }
  }
  const sub = planAxis({ count: 10, mood: 'sub', rnd: rng(3) });
  assert.ok(sub.every((x) => x.cue.mood === 'sub'));
  const one = planAxis({ count: 10, mood: 'mix', only: { base: 'past', stop: 'p3' }, rnd: rng(4) });
  assert.equal(one.length, 10);
  assert.ok(one.every((x) => x.cue.base === 'past' && x.cue.stop === 'p3'));
});

test('正确率低的时态多出一些', () => {
  const n = (acc?: Record<string, number>) => {
    let k = 0;
    for (let seed = 1; seed <= 40; seed++) k += planAxis({ count: 20, mood: 'mix', acc, rnd: rng(seed) }).filter((x) => x.typeId === 'subjPluperfect').length;
    return k;
  };
  assert.ok(n({ subjPluperfect: 40 }) > n() * 1.3);
});

test('也说得通的写法记在题里', () => {
  const v = makeAxisItem('now', AXIS.now[3], 'ind', { verb: 'venir', p: 2, rnd: rng(1) })!;
  assert.equal(v.correct, 'vendrá');
  assert.equal(v.cue.accept, 'viene');
  const s = makeAxisItem('now', AXIS.now[3], 'sub', { verb: 'venir', p: 2, rnd: rng(1) })!;
  assert.equal(s.correct, 'venga');
  assert.equal(s.cue.accept, undefined);
  // 今天上午、前一天的事：过去未完成时也说得通（estaba en casa esta mañana）
  assert.equal(makeAxisItem('now', AXIS.now[1], 'ind', { verb: 'estar', p: 2, rnd: rng(1) })!.cue.accept, 'estuvo / estaba');
  assert.equal(makeAxisItem('past', AXIS.past[0], 'ind', { verb: 'tener', p: 2, rnd: rng(1) })!.cue.accept, 'tuvo / tenía');
});

test('重练：同一个动词、时态、人称换一句', () => {
  const x = axisItemFor('hacer', 'subjPerfect', 2, rng(2))!;
  assert.equal(x.correct, 'haya hecho');
  assert.equal(x.pIndex, 2);
  assert.equal(axisItemFor('hacer', 'gerund', 0), null);
  assert.equal(axisItemFor('fabricar', 'subjPerfect', 2), null);
  // 睡觉没有“做完”，只能出在“今天上午”
  assert.equal(axisItemFor('dormir', 'futurePerfect', 2), null);
});

test('主句都有现在、过去两种写法', () => {
  for (const t of TRIGGERS) for (const b of ['now', 'past'] as const) assert.ok(t.es[b].endsWith('que') && t.cn[b]);
});
