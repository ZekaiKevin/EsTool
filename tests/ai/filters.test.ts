// 程序过滤：选项长度泄露、防抄袭。用真实的题对校准阈值：
//   同一触发结构、不同情节 → 不算雷同；只换了人名 / 照搬示范题 → 雷同。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLONE_THRESHOLD, CloneCorpus, cloneScore, contentWords, isClone, optionLengthLeak, optionsLeak, passageCloneScore, passageWords, raSeClash } from '../../src/lib/ai/filters';
import type { Item } from '../../src/lib/ai/model';
import { SKILLS } from '../../src/lib/ai/skills';

const choice = (answer: string, others: string[], text = 'x ___ y'): Item => ({
  id: `choice::${text}`,
  skill: 'connector',
  level: 4,
  format: 'choice',
  text,
  gaps: [{ answer, alts: [], options: [answer, ...others] }],
  hint: '',
  expl: '',
  trans: '',
});
const fill = (text: string, answer: string): Item => ({ id: `fill::${text}`, skill: 'past', level: 4, format: 'fill', text, gaps: [{ answer, alts: [] }], hint: '', expl: '', trans: '' });

test('选项长度：多词选项里正确选项明显更长 → 泄露', () => {
  assert.equal(optionLengthLeak(choice('se lo devolví a su dueño enseguida', ['le lo devolví', 'se le devolví', 'lo le devolví'])), true);
  assert.equal(optionLengthLeak(choice('para que pudiera descansar un rato', ['para descansar', 'que descanse', 'por descansar'])), true);
  // 长度相近的多词选项
  assert.equal(optionLengthLeak(choice('se lo di', ['le lo di', 'se le di', 'lo le di'])), false);
  // 复合时态：只有一两个多词选项，不比较
  assert.equal(optionLengthLeak(choice('había salido', ['salió', 'salía', 'ha salido'])), false);
  assert.equal(optionLengthLeak(choice('habría llegado', ['llegaría', 'llegara', 'llegó'])), false);
  // 单词选项从不比较
  assert.equal(optionLengthLeak(choice('desafortunadamente', ['pero', 'sino', 'y'])), false);
  // 非单选不比较
  assert.equal(optionLengthLeak({ ...fill('Ayer ___ tarde.', 'llegué muy tarde a casa'), format: 'fill' }), false);
});

test('选项形式：正确项是一长串、错误项都是单词 → 泄露（旧规则会漏掉）', () => {
  assert.equal(optionsLeak(['no hubiera querido venir nunca', 'vino', 'viene', 'vendrá'], 'no hubiera querido venir nunca'), true);
  // 反过来：只有正确项是单词，其余都是长短语
  assert.equal(optionsLeak(['sino', 'a pesar de que', 'en cambio de lo', 'por lo tanto ya'], 'sino'), true);
  // 只有正确项带逗号
  assert.equal(optionsLeak(['es decir,', 'sin embargo', 'por eso', 'o sea'], 'es decir,'), true);
  // 复合时态和单词形式混排：差一个词，不算
  assert.equal(optionsLeak(['había salido', 'salió', 'salía', 'ha salido'], 'había salido'), false);
  assert.equal(optionsLeak(['sin embargo', 'pero', 'sino', 'aunque'], 'sin embargo'), false);
});

test('-ra / -se 同现：两个选项都对', () => {
  assert.equal(raSeClash(['hablara', 'hablase', 'hable', 'hablaba']), true);
  assert.equal(raSeClash(['hubiéramos ido', 'hubiésemos ido', 'habríamos ido', 'hemos ido']), true);
  assert.equal(raSeClash(['fueran', 'fuesen', 'sean', 'son']), true);
  assert.equal(raSeClash(['hablara', 'hable', 'hablaba', 'hablaría']), false);
  // para / pase 不是虚拟式的两种写法
  assert.equal(raSeClash(['para', 'por', 'pase', 'en']), false);
});

test('实义词：去掉停用词、高频考试词、选项；大写词统一成 NAME', () => {
  assert.deepEqual(contentWords('Es posible que Marta ___ mañana a la reunión.'), ['NAME', 'reunion']);
  assert.deepEqual(contentWords('Ayer Ana María compró un abrigo rojo en el mercado.'), ['NAME', 'compro', 'abrigo', 'rojo', 'mercado']);
  // 句首的大写实义词也当作 NAME（分不清是不是人名）；句首的停用词照常去掉
  assert.deepEqual(contentWords('Compró un abrigo. Luego Pedro volvió.'), ['NAME', 'abrigo', 'NAME', 'volvio']);
  // 改错原文、选项去掉
  assert.deepEqual(contentWords('Óscar escribía de su familia todo el día.', ['de', 'en']), ['NAME', 'escribia', 'familia']);
});

// 同一触发结构（cuando + 将来 → 虚拟式现在）的不同题：互相不能判成雷同
const sameTrigger = [
  'Cuando ___ a Sevilla, te mandaré una postal desde la Giralda.',
  'Cuando termines el informe, avísame y saldremos a tomar algo.',
  'En cuanto el técnico ___ la caldera, podremos ducharnos con agua caliente.',
  'Cuando la cosecha ___ lista, los vecinos del pueblo organizarán una fiesta.',
  'Llámame cuando ___ del aeropuerto, que te recojo con el coche.',
  'Cuando ___ las notas del examen final, sabremos si tenemos que repetir la asignatura.',
];
// 同一触发结构（querer que + 虚拟式）
const sameTrigger2 = [
  'Mis padres quieren que ___ medicina, pero a mí me encanta el diseño.',
  'El entrenador quiere que todos ___ al campo antes de las ocho.',
  'La directora quiere que ___ el proyecto de reciclaje en la feria de ciencias.',
  'Mi abuela quiere que le ___ a usar el móvil para hacer videollamadas.',
];

test('防抄袭：同一触发结构、不同情节 → 不算雷同', () => {
  for (const list of [sameTrigger, sameTrigger2]) {
    for (let i = 0; i < list.length; i++) {
      const others = list.filter((_, j) => j !== i);
      const s = cloneScore(fill(list[i], 'x'), others);
      assert.ok(s < CLONE_THRESHOLD, `误判雷同（${s.toFixed(2)}）：${list[i]}`);
    }
  }
});

test('防抄袭：只换了人名 → 雷同', () => {
  const old = ['Es posible que Marta ___ mañana a la reunión del departamento.', 'Cuando Lucía ___ a Sevilla, te mandará una postal desde la Giralda.'];
  assert.ok(isClone(fill('Es posible que Jorge ___ mañana a la reunión del departamento.', 'venga'), old));
  assert.ok(isClone(fill('Cuando Pablo ___ a Sevilla, te mandará una postal desde la Giralda.', 'llegue'), old));
  // 换了名字又换了一两个虚词，也算
  assert.ok(isClone(fill('Es probable que Jorge Ruiz ___ mañana a esa reunión del departamento.', 'venga'), old));
});

test('防抄袭：照搬示范题 → 雷同；只借用结构的新句子 → 不算', () => {
  const examples = [
    'Cuando era pequeña, mi abuela me ___ cuentos todas las noches.',
    'No sé por qué Juan no ha llegado todavía; ___ mucho tráfico en el centro.',
    'Mis padres quieren que ___ medicina, pero a mí me encanta el diseño.',
  ];
  const corpus = new CloneCorpus(examples);
  assert.ok(isClone(fill('Cuando era pequeña, mi abuela me ___ cuentos todas las noches.', 'contaba'), corpus));
  assert.ok(isClone(fill('No sé por qué Lucía no ha llegado todavía; ___ mucho tráfico en el centro.', 'habrá'), corpus));
  assert.ok(isClone(fill('Mis padres quieren que ___ medicina, pero a mí me encanta el diseño de moda.', 'estudie'), corpus));
  // 句首人名也能认出来
  assert.ok(isClone(fill('Marta se casó ___ un ingeniero mexicano.', 'con'), ['Lucía se casó ___ un ingeniero mexicano.']));
  // 同结构、新内容
  assert.ok(!isClone(fill('Cuando vivíamos en Valencia, mi padre nos ___ a la playa cada domingo.', 'llevaba'), corpus));
  assert.ok(!isClone(fill('No contesta al teléfono; ___ en el gimnasio, como todos los martes.', 'estará'), corpus));
  assert.ok(!isClone(fill('Mi jefe quiere que ___ el presupuesto antes de la reunión con los clientes.', 'revise'), corpus));
});

test('防抄袭：篇章里抄了一句不算整题雷同；短句不判', () => {
  const corpus = new CloneCorpus(['Mis padres quieren que ___ medicina, pero a mí me encanta el diseño.']);
  const cloze = fill(
    'El verano pasado ___ (viajar) con mis primos a Asturias. Mis padres querían que ___ (estudiar) medicina, pero a mí me encantaba el diseño. Al final ___ (decidir) seguir mi vocación y hoy trabajo en una editorial de Oviedo.',
    'x',
  );
  assert.ok(!isClone(cloze, corpus));
  assert.equal(cloneScore(fill('Ojalá ___ mañana.', 'llueva'), ['Ojalá ___ pronto.']), 0);
});

test('防抄袭校准：各考点的示范题（同考点不同情节）互相都不算雷同', () => {
  const exs = SKILLS.flatMap((s) => s.examples.map((e) => ({ id: s.id, text: e.text, drop: e.gaps.flatMap((g) => [g.answer, ...(g.options || []), g.wrong || '']) })));
  for (let i = 0; i < exs.length; i++) {
    const corpus = new CloneCorpus();
    exs.forEach((x, j) => j !== i && corpus.add(x.text, x.drop));
    const s = corpus.score(exs[i].text, exs[i].drop);
    assert.ok(s < CLONE_THRESHOLD, `${exs[i].id} 的示范题被判雷同（${s.toFixed(2)}）：${exs[i].text}`);
  }
});

test('选项泄露：代词式复合时态不误杀；多词长短语对单字词要拦', () => {
  assert.equal(optionsLeak(['se había ido', 'fue', 'iba', 'salió'], 'se había ido'), false);
  assert.equal(optionsLeak(['se había ido', 'se fue', 'se va', 'se iba'], 'se había ido'), false);
  assert.equal(optionsLeak(['se habían marchado', 'marcharon', 'marchaban', 'marchan'], 'se habían marchado'), false);
  assert.equal(optionsLeak(['independientemente de', 'pero', 'sino', 'pues'], 'independientemente de'), true);
});

test('防抄袭：短文里整句照抄题库里的一句，按句比对能拦住', () => {
  const corpus = new CloneCorpus(['Cuando era pequeña, mi abuela me ___ cuentos todas las noches antes de dormir.']);
  const text = `El verano pasado ___ con mis primos a Asturias y pasamos dos semanas en un pueblo de la costa. Cuando era pequeña, mi abuela me ___ cuentos todas las noches antes de dormir. ${'Hoy trabajo en una editorial de Oviedo y escribo libros para niños. '.repeat(6)}`;
  const p = { text, gaps: [{ answer: 'viajé', alts: [] }, { answer: 'contaba', alts: [] }] } as never;
  assert.ok(passageCloneScore(p, corpus) >= CLONE_THRESHOLD);
  assert.ok(passageWords(text) > 60);
});
