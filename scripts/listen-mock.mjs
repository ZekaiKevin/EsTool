// 听力出题 / 审题的模拟回复（e2e 和单元测试共用）。
// 出题：按提示词里的“DELE A2 听力 · Tarea N”生成格式正确的 JSON；审题：照登记的答案作答。
const SPECS = {
  'A2-1': { kind: 'mc', segs: 6, qs: 6, speakers: 2, words: [50, 80], each: true },
  'A2-2': { kind: 'mc', segs: 6, qs: 6, speakers: 1, words: [40, 60], each: true },
  'A2-3': { kind: 'speaker', segs: 1, qs: 6, speakers: 2, words: [225, 275], each: false },
  'A2-4': { kind: 'bank', segs: 7, qs: 7, bank: 10, speakers: 1, words: [30, 50], each: true },
  'B1-1': { kind: 'mc', segs: 6, qs: 6, speakers: 1, words: [40, 60], each: true },
  'B1-2': { kind: 'mc', segs: 2, qs: 6, speakers: 1, words: [400, 450], each: false },
  'B1-3': { kind: 'mc', segs: 6, qs: 6, speakers: 1, words: [350, 400], each: false },
  'B1-4': { kind: 'bank', segs: 6, qs: 6, bank: 9, speakers: 1, words: [50, 70], each: true },
  'B1-5': { kind: 'speaker', segs: 1, qs: 6, speakers: 2, words: [250, 300], each: false },
};

const MEN = ['Carlos', 'Javier', 'Manuel', 'Pablo', 'Andrés', 'Diego', 'Luis', 'Sergio'];
const WOMEN = ['Lucía', 'Olga', 'Marta', 'Elena', 'Aurora', 'Carmen', 'Isabel', 'Paula'];
const FILL = [
  'Bueno, pues mira, la verdad es que esta semana ha sido bastante tranquila para mí.',
  'Al principio pensaba ir en coche, pero al final decidí tomar el tren de la mañana.',
  'Es que el sábado tengo que trabajar, así que mejor quedamos otro día, ¿vale?',
  'Mi hermana vive cerca del centro y siempre me recomienda ese restaurante pequeño.',
  'Oye, ¿te acuerdas de aquella tienda de la esquina? Ahora venden libros de segunda mano.',
  'Claro, a mí también me gusta mucho caminar por el parque cuando hace buen tiempo.',
  'Pensaba que la clase empezaba a las cinco, pero resulta que empieza a las seis y media.',
  'La verdad es que no me apetece nada salir hoy, prefiero quedarme en casa leyendo.',
];
const OPTIONS = [
  ['El sábado.', 'El domingo.', 'El viernes.'],
  ['En tren.', 'En coche.', 'En autobús.'],
  ['Un libro.', 'Una camiseta.', 'Un pastel.'],
  ['A las seis.', 'A las cinco.', 'A las siete.'],
  ['En el parque.', 'En casa.', 'En el centro.'],
  ['Con su hermana.', 'Con su madre.', 'Con un amigo.'],
];

const registry = new Map(); // 第一句台词 → 答案字母
let call = 0;

const EXTRA = ['hoy', 'luego', 'ahora', 'pronto', 'siempre', 'casi', 'también', 'todavía', 'bastante', 'mucho', 'poco', 'enseguida', 'despacio', 'juntos', 'otra vez', 'por fin', 'sin prisa', 'de nuevo', 'con calma', 'a veces', 'de verdad'];
/** 句子轮换时插入不同的副词，免得长任务里同一段原样重复（会被当成模型循环） */
const sentencesFor = (target, seed) => {
  const out = [];
  let n = 0;
  let i = seed;
  while (n < target) {
    const base = FILL[i % FILL.length];
    const s = `${base.slice(0, -1)}, ${EXTRA[(i * 7 + seed) % EXTRA.length]} ${EXTRA[(i * 11 + 3) % EXTRA.length]}${base.slice(-1)}`;
    i++;
    out.push(s);
    n += s.split(/\s+/).length;
  }
  return out;
};

export const mockListenTask = (prompt) => {
  const m = /DELE (A2|B1) 听力 · Tarea (\d)/.exec(prompt);
  const spec = m && SPECS[`${m[1]}-${m[2]}`];
  if (!spec) return '{}';
  call++;
  const mid = Math.round((spec.words[0] + spec.words[1]) / 2);
  const perSeg = spec.each ? mid : Math.round(mid / spec.segs);
  const man = MEN[call % MEN.length];
  const woman = WOMEN[call % WOMEN.length];
  // 标记里不能有数字：数字会被程序改写成西语单词
  const tag = `Clave${String(call).split('').map((d) => 'ABCDEFGHIJ'[+d]).join('')}`;
  const segments = Array.from({ length: spec.segs }, (_, si) => {
    const sents = sentencesFor(perSeg, si + call);
    sents[0] = `${si === 0 ? `Hola, soy de ${tag}. ` : ''}${sents[0]}`;
    if (spec.speakers === 2) {
      return {
        speakers: [{ name: man, gender: 'm' }, { name: woman, gender: 'f' }],
        turns: sents.map((t, k) => ({ s: k % 2 ? woman : man, text: t, zh: '（中文翻译）' })),
      };
    }
    const who = spec.each && si % 2 ? { name: woman, gender: 'f' } : { name: man, gender: 'm' };
    return { speakers: [who], turns: sents.map((t) => ({ s: who.name, text: t, zh: '（中文翻译）' })) };
  });
  const letters = [];
  let questions;
  let statements;
  if (spec.kind === 'mc') {
    questions = Array.from({ length: spec.qs }, (_, qi) => {
      const ans = 'abc'[(qi + call) % 3];
      letters.push(ans);
      return { seg: spec.each ? qi + 1 : Math.min(spec.segs, qi + 1), stem: `¿Qué dice la persona en el audio ${qi + 1}?`, options: OPTIONS[qi % OPTIONS.length], answer: ans, evidence: segments[spec.each ? qi : 0].turns[0].text, why: '录音里说得很清楚。' };
    });
  } else if (spec.kind === 'speaker') {
    const ans = ['A', 'B', 'C', 'A', 'B', 'C'];
    questions = ans.map((a, qi) => {
      letters.push(a);
      return { stem: `Enunciado número ${qi + 1} sobre los planes.`, answer: a, evidence: segments[0].turns[qi % segments[0].turns.length].text, why: '对话里提到了。' };
    });
  } else {
    statements = Array.from({ length: spec.bank }, (_, k) => `Enunciado ${'ABCDEFGHIJ'[k]}: algo distinto.`);
    questions = Array.from({ length: spec.qs }, (_, qi) => {
      const a = 'ABCDEFGHIJ'[(qi + call) % spec.bank];
      letters.push(a);
      return { seg: qi + 1, answer: a, evidence: segments[qi].turns[0].text, why: '这一段说的就是这个。' };
    });
    // 答案字母不能重复
    const used = new Set();
    questions.forEach((q, qi) => {
      let k = 'ABCDEFGHIJ'.indexOf(q.answer);
      while (used.has(k)) k = (k + 1) % spec.bank;
      used.add(k);
      q.answer = 'ABCDEFGHIJ'[k];
      letters[qi] = q.answer;
    });
  }
  registry.set(tag, letters);
  const obj = { segments, questions };
  if (statements) obj.statements = statements;
  return JSON.stringify(obj);
};

export const mockListenVerify = (prompt) => {
  const m = /Hola, soy de (Clave[A-J]+)\./.exec(prompt);
  const letters = (m && registry.get(m[1])) || [];
  return JSON.stringify({ answers: letters.map((a, i) => ({ q: i + 1, answer: a, also: [], note: '' })), natural: 4 });
};
