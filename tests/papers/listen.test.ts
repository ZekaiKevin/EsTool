import test from 'node:test';
import assert from 'node:assert/strict';
import { TASKS, totalQuestions, plainText, type TaskSpec } from '../../src/lib/listen/model';
import { cleanLine, normalizeTask, numberToEs, spellNumbers, taskObject, TaskInvalid } from '../../src/lib/listen/parse';
import { buildListenPrompt, buildListenVerifyPrompt, parseListenVerify, LISTEN_MARKER, LISTEN_VERIFY_MARKER } from '../../src/lib/listen/prompt';
import { planTask, ttsRequestFor, voiceCaster } from '../../src/lib/listen/plan';
import { gradeListen, qKey } from '../../src/lib/listen/grade';
// @ts-expect-error 纯 JS 的模拟脚本
import { mockListenTask, mockListenVerify } from '../e2e/listen-mock.mjs';

const seeded = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

test('卷面：A2 4 个任务 25 题，B1 5 个任务 30 题（官方考纲）', () => {
  assert.equal(TASKS.A2.length, 4);
  assert.equal(totalQuestions('A2'), 25);
  assert.equal(TASKS.B1.length, 5);
  assert.equal(totalQuestions('B1'), 30);
  assert.deepEqual(TASKS.A2.find((t) => t.no === 'T4')!.bank, 10);
  assert.deepEqual(TASKS.B1.find((t) => t.no === 'T4')!.bank, 9);
  assert.deepEqual(TASKS.B1.find((t) => t.no === 'T2')!.words, [400, 450]);
});

test('数字写成西语单词', () => {
  assert.equal(numberToEs(21), 'veintiuno');
  assert.equal(numberToEs(100), 'cien');
  assert.equal(numberToEs(1500), 'mil quinientos');
  assert.equal(numberToEs(21000), 'veintiún mil');
  assert.equal(numberToEs(31000), 'treinta y un mil');
  assert.equal(spellNumbers('Cuesta 25 € y abre a las 17:30.'), 'Cuesta veinticinco euros y abre a las diecisiete treinta.');
  assert.equal(spellNumbers('Tiene 21 años y 1 hora libre.'), 'Tiene veintiún años y una hora libre.');
  assert.equal(spellNumbers('Un descuento del 20 %.'), 'Un descuento del veinte por ciento.');
  assert.equal(spellNumbers('Solo 2,50 €.'), 'Solo dos euros con cincuenta.');
});

test('数字写成单词：性数一致、日期、钟点、千分位、小数、序数、电话', () => {
  const cases: Record<string, string> = {
    'Vinieron 200 personas y 500 niños.': 'Vinieron doscientas personas y quinientos niños.',
    'Hay 21 alumnas, 21 alumnos y 31 problemas.': 'Hay veintiuna alumnas, veintiún alumnos y treinta y un problemas.',
    'Compré 1 botella y 1 libro; queda 1.': 'Compré una botella y un libro; queda uno.',
    'El plazo termina el 31 de diciembre.': 'El plazo termina el treinta y uno de diciembre.',
    'Quedamos a la 1 de la tarde o a las 21:05.': 'Quedamos a la una de la tarde o a las veintiuna y cinco.',
    'Cuesta 1.200 libras.': 'Cuesta mil doscientas libras.',
    'Ha costado 1.500.000 euros.': 'Ha costado un millón quinientos mil euros.',
    'Tiene 2.000.000 habitantes.': 'Tiene dos millones de habitantes.',
    'Subirá un 2,5 % este año.': 'Subirá un dos coma cinco por ciento este año.',
    'Cuesta 1 €, no 0,80 €.': 'Cuesta un euro, no ochenta céntimos.',
    'Vivo en el 3.º piso, no en la 2ª planta.': 'Vivo en el tercer piso, no en la segunda planta.',
    'Llegaremos a los 25 °C.': 'Llegaremos a los veinticinco grados.',
    'En 1998 viajaba mucho.': 'En mil novecientos noventa y ocho viajaba mucho.',
    'Llame al 612 345 678.': 'Llame al seiscientos doce, trescientos cuarenta y cinco, seiscientos setenta y ocho.',
    'El vuelo IB3412 sale ya.': 'El vuelo IB3412 sale ya.',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(spellNumbers(from), to);
});

test('台词清理：说话人前缀、舞台说明、不支持的标签', () => {
  assert.equal(cleanLine('Carlos: (riendo) Hola <short pause> ¿qué tal? [suspira]', ['Carlos']), 'Hola <short pause> ¿qué tal?');
  assert.equal(cleanLine('Atención: el tren sale <whisper>ya</whisper>.'), 'Atención: el tren sale ya.');
  assert.equal(cleanLine('Mujer: **Vale**, nos vemos.'), 'Vale, nos vemos.');
  assert.equal(plainText('Oye <short pause> ¿vienes?'), 'Oye ¿vienes?');
});

const parseMock = (spec: TaskSpec) => {
  const plan = planTask(spec, 'mix', seeded(3));
  const prompt = buildListenPrompt(spec, plan);
  assert.ok(prompt.startsWith(LISTEN_MARKER));
  return { content: normalizeTask(taskObject(mockListenTask(prompt)), spec, plan, `${spec.id}-`), plan };
};

test('每个任务的模拟输出都能解析成合格的题目', () => {
  for (const spec of [...TASKS.A2, ...TASKS.B1]) {
    const { content } = parseMock(spec);
    assert.equal(content.segments.length, spec.segments, spec.id);
    assert.equal(content.qs.length, spec.questions, spec.id);
    if (spec.kind === 'speaker') assert.ok(content.pair && content.pair[0].gender === 'm' && content.pair[1].gender === 'f');
    if (spec.kind === 'bank') assert.equal(content.qs[0].choices.length, spec.bank);
    for (const s of content.segments) assert.ok(s.speakers.length >= 1 && s.speakers.length <= 2);
  }
});

test('不合格的输出被拦下，并给出作废原因', () => {
  const spec = TASKS.A2[0];
  const plan = planTask(spec, 'es');
  const good = JSON.parse(mockListenTask(buildListenPrompt(spec, plan)));
  const bad = (mut: (o: typeof good) => void) => {
    const o = JSON.parse(JSON.stringify(good));
    mut(o);
    try {
      normalizeTask(o, spec, plan, 'x');
      return 'ok';
    } catch (e) {
      return (e as TaskInvalid).code;
    }
  };
  assert.equal(bad(() => {}), 'ok');
  assert.equal(bad((o) => o.segments.pop()), 'count');
  assert.equal(bad((o) => (o.questions[0].options = ['a', 'a', 'b'])), 'format');
  assert.equal(bad((o) => (o.segments[0].turns = [o.segments[0].turns[0], { ...o.segments[0].turns[1], text: 'Vale.' }].map((t, k) => (k ? t : { ...t, text: 'Hola.' })))), 'length');
  assert.equal(
    bad((o) => {
      o.questions[0].options = ['La verdad es que esta semana ha sido bastante tranquila', 'Otra cosa distinta aquí ahora', 'Una tercera opción también distinta'];
      o.questions[0].answer = 'a';
    }),
    'copy',
  );
  const speaker = TASKS.A2[2];
  const sp = planTask(speaker, 'es');
  const so = JSON.parse(mockListenTask(buildListenPrompt(speaker, sp)));
  so.questions.forEach((q: { answer: string }) => (q.answer = 'A'));
  assert.throws(() => normalizeTask(so, speaker, sp, 'x'), (e: unknown) => (e as TaskInvalid).code === 'answers');
});

test('审题：照答案作答就通过；选了别的答案记成问题并带上另一个答案', () => {
  const spec = TASKS.B1[0];
  const { content } = parseMock(spec);
  const vp = buildListenVerifyPrompt(spec, content);
  assert.ok(vp.startsWith(LISTEN_VERIFY_MARKER));
  assert.ok(!vp.includes('"answer":"' + 'abc'[content.qs[0].answer]), '审题提示词不能带答案');
  const ok = parseListenVerify(mockListenVerify(vp), content)!;
  assert.deepEqual(ok.problems, []);
  const wrong = JSON.parse(mockListenVerify(vp));
  wrong.answers[2].answer = 'abc'[(content.qs[2].answer + 1) % 3];
  wrong.answers[4].also = ['abc'[(content.qs[4].answer + 2) % 3]];
  const v = parseListenVerify(JSON.stringify(wrong), content)!;
  assert.deepEqual(
    v.problems.map((p) => [p.q, p.alt]),
    [
      [2, (content.qs[2].answer + 1) % 3],
      [4, (content.qs[4].answer + 2) % 3],
    ],
  );
  assert.equal(parseListenVerify('没有 JSON', content), null);
});

test('口音与话题：A2 全是西班牙；B1 拉美混合时独白整篇一个口音、短段轮换', () => {
  for (const spec of TASKS.A2) assert.ok(planTask(spec, 'mix').varieties.every((v) => v === 'es-ES'));
  const t1 = planTask(TASKS.B1[0], 'mix', seeded(9));
  assert.ok(t1.varieties.some((v) => v === 'es-ES') && t1.varieties.some((v) => v !== 'es-ES'));
  assert.equal(new Set(t1.topics).size, 6);
  const t2 = planTask(TASKS.B1[1], 'mix', seeded(5));
  assert.equal(new Set(t2.varieties).size, 1);
  assert.ok(planTask(TASKS.B1[3], 'es').theme);
  assert.ok(planTask(TASKS.B1[3], 'es', seeded(2)).varieties.every((v) => v === 'es-ES'));
});

test('合成请求：单人直接给声线；两人用 S1 / S2，同名同声', () => {
  const { content } = parseMock(TASKS.A2[0]);
  const cast = voiceCaster(seeded(1))(content.segments);
  const req = ttsRequestFor(TASKS.A2[0], content.segments[0], cast[0]);
  assert.equal(typeof req.voice, 'object');
  assert.deepEqual(Object.keys(req.voice as object).sort(), ['S1', 'S2']);
  assert.ok(req.turns.every((t) => t.speaker === 'S1' || t.speaker === 'S2'));
  assert.match(req.turns[0].style!, /slowly/);
  assert.notEqual((req.voice as Record<string, string>).S1, (req.voice as Record<string, string>).S2);
  const b2 = parseMock(TASKS.B1[1]).content;
  const castB = voiceCaster(seeded(2))(b2.segments);
  assert.equal(castB[0][b2.segments[0].speakers[0].name], castB[1][b2.segments[1].speakers[0].name], '同一个人前后两段同一个声音');
  assert.equal(typeof ttsRequestFor(TASKS.B1[1], b2.segments[0], castB[0]).voice, 'string');
});

test('判分：没答算错，审题分歧的另一个答案也给分，没出好的任务不计分', () => {
  const a = parseMock(TASKS.A2[0]).content;
  const c = parseMock(TASKS.A2[2]).content;
  a.qs[1].alt = (a.qs[1].answer + 1) % 3;
  const answers = { [qKey('A2-T1', 0)]: a.qs[0].answer, [qKey('A2-T1', 1)]: a.qs[1].alt!, [qKey('A2-T1', 2)]: (a.qs[2].answer + 1) % 3, [qKey('A2-T3', 0)]: c.qs[0].answer };
  const r = gradeListen({
    level: 'A2',
    mode: 'exam',
    accent: 'es',
    tasks: [
      { id: 'A2-T1', content: a },
      { id: 'A2-T2', content: null },
      { id: 'A2-T3', content: c },
    ],
    answers,
    gen: { rejected: 0, resynth: 0, clips: 7 },
  });
  assert.equal(r.total, 12);
  assert.equal(r.right, 3);
  assert.deepEqual(r.tasks.map((t) => [t.no, t.right, t.total]), [
    ['T1', 2, 6],
    ['T3', 1, 6],
  ]);
  assert.equal(r.qs.find((q) => q.taskId === 'A2-T3')!.no, 13, '没出好的任务也占题号');
});
