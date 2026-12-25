// 阅读出题 / 审题 / 盲做的模拟回复（e2e 和单元测试共用）。
const SPECS = {
  'DELE A2-T1': { kind: 'passage', texts: 1, words: 275, qs: 5, opt: 3 },
  'DELE A2-T2': { kind: 'passage', texts: 8, words: 65, qs: 8, opt: 3, perText: true },
  'DELE A2-T3': { kind: 'match', texts: 3, words: 110, qs: 6, reuse: true },
  'DELE A2-T4': { kind: 'passage', texts: 1, words: 400, qs: 6, opt: 3 },
  'DELE B1-T1': { kind: 'match', texts: 9, words: 50, qs: 6, reuse: false },
  'DELE B1-T2': { kind: 'passage', texts: 1, words: 425, qs: 6, opt: 3 },
  'DELE B1-T3': { kind: 'match', texts: 3, words: 110, qs: 6, reuse: true },
  'DELE B1-T4': { kind: 'gapped', texts: 1, words: 425, qs: 6, frags: 8 },
  'DELE B1-T5': { kind: 'cloze', texts: 1, words: 175, qs: 6, opt: 3 },
  '专四-T1': { kind: 'passage', texts: 1, words: 700, qs: 15, refs: 10, opt: 4 },
  '专四-T2': { kind: 'passage', texts: 1, words: 700, qs: 15, refs: 10, opt: 4 },
  '专八-T1': { kind: 'passage', texts: 1, words: 725, qs: 5, opt: 4 },
  '专八-T2': { kind: 'passage', texts: 1, words: 725, qs: 5, opt: 4 },
  '专八-T3': { kind: 'gapped', texts: 1, words: 700, qs: 5, frags: 8 },
};

const POOL = [
  'La biblioteca del barrio abre sus puertas cada mañana a las nueve',
  'Muchos vecinos aprovechan el horario de tarde para leer el periódico',
  'El ayuntamiento decidió ampliar la sala infantil el año pasado',
  'Sin embargo, la falta de presupuesto retrasó las obras varios meses',
  'Por eso, los responsables organizaron una campaña de donaciones',
  'Gracias a ella, la sala cuenta hoy con más de dos mil libros nuevos',
  'Los fines de semana se celebran talleres de escritura para adultos',
  'Además, un grupo de voluntarios enseña a usar el ordenador a los mayores',
  'Este sistema de préstamo entre bibliotecas ha tenido mucho éxito',
  'La directora asegura que el número de socios se ha duplicado',
  'Aun así, todavía quedan problemas de espacio en la planta baja',
  'Los usuarios piden también que se amplíe el horario en verano',
];
const VARY = ['hoy', 'casi siempre', 'sin duda', 'por fin', 'de nuevo', 'con calma', 'a menudo', 'poco a poco', 'desde entonces', 'en general', 'al parecer', 'según dicen', 'cada vez más', 'de momento', 'a veces'];
let call = 0;
const tokens = new Map(); // 标记 → 答案下标
const tag = () => `Clave${String(call).split('').map((d) => 'ABCDEFGHIJ'[+d]).join('')}`;

const para = (target, seed) => {
  const out = [];
  let n = 0;
  for (let i = 0; n < target; i++) {
    const s = `${POOL[(i + seed) % POOL.length]}, ${VARY[(i * 7 + seed) % VARY.length]} ${VARY[(i * 11 + seed * 3) % VARY.length]}.`;
    out.push(s);
    n += s.split(/\s+/).length;
  }
  return out.join(' ');
};
const textOf = (words, seed) => {
  const a = para(Math.ceil(words / 2), seed);
  const b = para(Math.floor(words / 2), seed + 5);
  return `${a}\n\n${b}`;
};
const sentencesOf = (t) => t.split(/(?<=[.!?])\s+/).filter(Boolean);
const OPTS3 = [
  ['Abre por la mañana.', 'Solo abre por la tarde.', 'Cierra los fines de semana.'],
  ['Hubo problemas de dinero.', 'Faltaron voluntarios.', 'El edificio era nuevo.'],
  ['Para conseguir libros.', 'Para cerrar la sala.', 'Para pagar a los empleados.'],
];
const mcOptions = (n, i) => {
  const base = OPTS3[i % OPTS3.length];
  return n === 3 ? base : [...base, 'Ninguna de las anteriores es cierta.'];
};

export const mockReadTask = (prompt) => {
  const m = /【阅读出题】(DELE A2|DELE B1|专四|专八) 阅读 · (T\d)/.exec(prompt);
  const spec = m && SPECS[`${m[1]}-${m[2]}`];
  if (!spec) return '{}';
  call++;
  const t = tag();
  const original = /<<<\n([\s\S]*?)\n>>>/.exec(prompt)?.[1] || null;
  const ans = (i, n) => (i + call) % n;
  const answers = [];
  const out = {};
  if (spec.kind === 'passage') {
    if (!original) out.texts = Array.from({ length: spec.texts }, (_, i) => ({ title: i === 0 ? `Texto ${t}` : `Texto ${i + 1}`, look: ['plain', 'poster', 'note', 'email', 'ad'][i % 5], text: textOf(spec.words, i + call) }));
    const body = original || out.texts[0].text;
    const qs = [];
    if (spec.refs) {
      const words = body.split(/\s+/);
      const marks = [];
      const used = new Set();
      for (let i = 3; i < words.length - 4 && marks.length < spec.refs; i += 9) {
        const w = words[i].replace(/[^A-Za-záéíóúñ]/g, '');
        if (!w || w.length < 2) continue;
        const context = words.slice(i - 3, i + 4).join(' ');
        if (used.has(context)) continue;
        used.add(context);
        marks.push({ n: marks.length + 1, word: w, context });
      }
      out.marks = marks;
      marks.forEach((mk, i) => {
        const a = ans(i, 4);
        answers.push(a);
        qs.push({ type: 'referencia', mark: mk.n, stem: `${i === 0 ? `${t} ` : ''}¿A qué se refiere «${mk.word}»?`, options: ['la biblioteca', 'los vecinos', 'el ayuntamiento', 'la sala infantil'], answer: 'abcd'[a], evidence: mk.context, why: '指代前文。' });
      });
    }
    const n = spec.qs - qs.length;
    const sents = sentencesOf(original || out.texts.map((x) => x.text).join(' '));
    for (let i = 0; i < n; i++) {
      const a = ans(i, spec.opt);
      answers.push(a);
      qs.push({ type: ['detalle', 'inferencia', 'idea', 'vocabulario', 'interpretacion'][i % 5], text: spec.perText ? i + 1 : undefined, stem: `${qs.length === 0 ? `${t} ` : ''}¿Qué dice el texto sobre el punto ${i + 1}?`, options: mcOptions(spec.opt, i), answer: 'abcd'[a], evidence: spec.perText ? sentencesOf(out.texts[i].text)[0] : sents[i % sents.length], why: '原文这么说。' });
    }
    out.questions = qs;
  } else if (spec.kind === 'match') {
    out.texts = Array.from({ length: spec.texts }, (_, i) => ({ title: i === 0 ? `Anuncio ${t}` : `Anuncio ${i + 1}`, look: ['poster', 'note', 'email', 'ad', 'plain'][i % 5], text: textOf(spec.words, i + call) }));
    out.statements = Array.from({ length: spec.qs }, (_, i) => {
      const a = spec.reuse ? i % spec.texts : (i * 2 + call) % spec.texts;
      answers.push(a);
      return { text: `Necesito algo concreto, opción ${'ABCDEFGHIJ'[i]}.`, answer: 'ABCDEFGHIJ'[a], evidence: sentencesOf(out.texts[a].text)[0], why: '这篇说到了。' };
    });
    if (!spec.reuse) {
      const used = new Set();
      out.statements.forEach((s, i) => {
        let k = 'ABCDEFGHIJ'.indexOf(s.answer);
        while (used.has(k)) k = (k + 1) % spec.texts;
        used.add(k);
        s.answer = 'ABCDEFGHIJ'[k];
        answers[i] = k;
      });
    }
  } else if (spec.kind === 'gapped') {
    const text = original || textOf(spec.words, call);
    if (!original) {
      out.title = `Artículo ${t}`;
      out.text = text;
    }
    const sents = sentencesOf(text);
    const step = Math.floor(sents.length / (spec.qs + 1));
    out.removed = Array.from({ length: spec.qs }, (_, i) => sents[(i + 1) * step]);
    out.distractors = Array.from({ length: spec.frags - spec.qs }, (_, i) => `${i === 0 ? `${t}: ` : ''}Este fragmento no encaja en ningún hueco número ${'ABC'[i]}.`);
    out.why = out.removed.map(() => '前后衔接锁定。');
  } else {
    out.title = `Carta ${t}`;
    const parts = para(spec.words, call).split(/\s+/);
    const step = Math.floor(parts.length / (spec.qs + 1));
    for (let i = spec.qs; i >= 1; i--) parts.splice(i * step, 0, `(${i})___`);
    out.text = `Estimado señor:\n\n${parts.join(' ')}\n\nUn saludo.`;
    out.gaps = Array.from({ length: spec.qs }, (_, i) => {
      const a = ans(i, 3);
      answers.push(a);
      const opts = ['por', 'para', 'con'];
      return { answer: opts[a], options: opts, why: '固定搭配。' };
    });
  }
  tokens.set(t, { answers, kind: spec.kind, removed: out.removed || [] });
  return JSON.stringify(out);
};

export const mockReadVerify = (prompt) => {
  for (const [t, info] of [...tokens].reverse()) {
    if (!prompt.includes(t)) continue;
    let answers = info.answers;
    if (info.kind === 'gapped') {
      const frags = [...prompt.matchAll(/^([A-H])\) (.*)$/gm)].map((x) => x[2]);
      answers = info.removed.map((r) => frags.indexOf(r.replace(/\s+/g, ' ').trim()));
    }
    return JSON.stringify({ answers: answers.map((a, i) => ({ q: i + 1, answer: 'abcdefghij'[a], also: [], note: '' })), natural: 4 });
  }
  return JSON.stringify({ answers: [], natural: 4 });
};

export const mockReadBlind = (prompt) => {
  const n = (prompt.match(/^\d+\. /gm) || []).length;
  return JSON.stringify({ answers: Array.from({ length: n }, (_, i) => ({ q: i + 1, answer: 'a' })) });
};
