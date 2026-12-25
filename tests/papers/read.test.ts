import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAPERS, paperTotal, plainBody, type ReadTaskSpec } from '../../src/lib/read/model';
import { buildReadPrompt, buildReadVerifyPrompt, buildReadBlindPrompt, parseReadVerify, parseReadBlind, blindThreshold, READ_MARKER } from '../../src/lib/read/prompt';
import { normalizeRead, readObject, copiesEvidence, ReadInvalid } from '../../src/lib/read/parse';
import { parseCorpusFile, excerpt, difficulty } from '../../src/lib/read/corpus';
import { gradeRead, readScore, rKey } from '../../src/lib/read/grade';
// @ts-expect-error 纯 JS 的模拟脚本
import { mockReadTask, mockReadVerify, mockReadBlind } from '../e2e/read-mock.mjs';

const corpus = parseCorpusFile(JSON.parse(readFileSync(new URL('../fixtures/corpus.sample.json', import.meta.url), 'utf8')));

const make = (spec: ReadTaskSpec, useCorpus: boolean) => {
  const article = useCorpus ? { text: excerpt(corpus.articles[0].text, spec.words[0], spec.words[1])!, title: corpus.articles[0].title } : undefined;
  const prompt = buildReadPrompt({ spec, article, topics: ['un tema'] });
  assert.ok(prompt.startsWith(READ_MARKER));
  if (article) assert.ok(prompt.includes(article.text.slice(0, 80)), '原文要原样放进提示词');
  return normalizeRead(readObject(mockReadTask(prompt)), spec, article ? { text: article.text, title: article.title } : null, `${spec.id}-`);
};

test('卷面：DELE A2 25 题、B1 30 题（官方）；专四 30 题 20 分、专八 15 题（默认）', () => {
  assert.equal(paperTotal(PAPERS.A2).count, 25);
  assert.equal(paperTotal(PAPERS.B1).count, 30);
  assert.deepEqual(paperTotal(PAPERS.EEE4), { count: 30, points: 20 });
  assert.equal(paperTotal(PAPERS.EEE8).count, 15);
  assert.equal(PAPERS.A2.minutes, 60);
  assert.equal(PAPERS.B1.minutes, 70);
  assert.ok(PAPERS.A2.verified && !PAPERS.EEE4.verified);
});

test('每个任务（AI 写文章）的模拟输出都能解析', () => {
  for (const p of Object.values(PAPERS))
    for (const spec of p.tasks) {
      const c = make(spec, false);
      assert.equal(c.qs.length, spec.questions, spec.id);
      assert.equal(c.texts.length, spec.texts, spec.id);
      assert.equal(c.origin, 'ai');
    }
});

test('真实文章：原文不改，专四斜体词按先后编号，段落还原挖空后片段 8 选 N', () => {
  const e4 = make(PAPERS.EEE4.tasks[0], true);
  assert.equal(e4.origin, 'corpus');
  const marks = [...e4.texts[0].body.matchAll(/⟦m:(\d+):([^⟧]*)⟧/g)].map((m) => Number(m[1]));
  assert.deepEqual(marks, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(e4.qs.filter((q) => q.type === 'referencia').length, 10);
  assert.equal(e4.qs.reduce((n, q) => n + q.points, 0), 10);
  const art = excerpt(corpus.articles[0].text, 650, 750)!;
  assert.equal(plainBody(e4.texts[0].body), art, '去掉标记后和原文一模一样');
  const gap = make(PAPERS.EEE8.tasks[2], true);
  assert.equal(gap.qs[0].choices.length, 8);
  assert.equal((gap.texts[0].body.match(/⟦g:\d+⟧/g) || []).length, 5);
  assert.equal(new Set(gap.qs.map((q) => q.answer)).size, 5);
  assert.ok(gap.qs.every((q) => q.choices[q.answer] === q.evidence));
});

test('原文里找不到要挖的句子、斜体词就作废', () => {
  const spec = PAPERS.B1.tasks[3];
  const article = { text: excerpt(corpus.articles[1].text, 400, 450)! };
  const out = JSON.parse(mockReadTask(buildReadPrompt({ spec, article, topics: [] })));
  out.removed[2] = 'Esta frase no está en el texto original de ninguna manera.';
  assert.throws(() => normalizeRead(out, spec, article, 'x'), (e: unknown) => (e as ReadInvalid).code === 'locate');
});

test('能靠找相同词做对的正确项被拦下；短选项、专有名词不误杀', () => {
  const ev = 'Los investigadores insisten en que hacen falta estudios más amplios antes de generalizar.';
  assert.ok(copiesEvidence(['Hacen falta estudios más amplios antes de generalizar.', 'Los estudios actuales bastan.', 'Nadie quiere investigar.'], 0, ev));
  // 干扰项也借用了原词（真题的“原词诱饵”）：靠找相同词分不出来，不算泄露
  assert.ok(!copiesEvidence(['Hacen falta estudios más amplios antes de generalizar.', 'Ya no hacen falta estudios amplios antes de generalizar.', 'Nadie quiere investigar.'], 0, ev));
  assert.ok(!copiesEvidence(['Conviene investigar más antes de sacar conclusiones.', 'Hacen falta estudios amplios ahora.', 'Los estudios son caros.'], 0, ev));
  assert.ok(!copiesEvidence(['En Madrid.', 'En Sevilla.', 'En Lima.'], 0, 'Vivía en Madrid.'));
});

test('审题与盲做：照答案作答通过；盲做答对 5/6 才算“不读也能答”', () => {
  const spec = PAPERS.B1.tasks[1];
  const c = make(spec, false);
  const v = parseReadVerify(mockReadVerify(buildReadVerifyPrompt(spec, c)), c)!;
  assert.deepEqual(v.problems, []);
  const idx = c.qs.map((_, i) => i);
  const bp = buildReadBlindPrompt(spec, c, idx);
  assert.ok(!bp.includes(c.texts[0].body.slice(0, 40)), '盲做提示词不能带文章');
  const got = parseReadBlind(mockReadBlind(bp), c, idx)!;
  assert.ok(got < blindThreshold(6));
  assert.equal(blindThreshold(6), 5);
  assert.equal(blindThreshold(5), 5);
  const g = make(PAPERS.B1.tasks[3], false);
  assert.deepEqual(parseReadVerify(mockReadVerify(buildReadVerifyPrompt(PAPERS.B1.tasks[3], g)), g)!.problems, []);
});

test('语料导入：旧语料同网址的切段拼回一篇；维基百科改写稿打上标记；难度分档', () => {
  const legacy = [
    { id: 'eee8_001', url: 'https://theconversation.com/a', title: '编的标题一', source: 'The Conversation', text: 'Primera parte. '.repeat(90) },
    { id: 'eee8_002', url: 'https://theconversation.com/a', title: '编的标题二', source: 'The Conversation', text: 'Segunda parte. '.repeat(90) },
    { id: 'eee4_001', url: 'https://es.wikipedia.org/wiki/X', title: 'X', source: 'Enciclopedia Cultural Hispánica', text: 'Texto sobre X. '.repeat(70) },
    { id: 'corto', url: 'https://ejemplo.es', text: 'Muy corto.' },
  ];
  const r = parseCorpusFile(legacy);
  assert.equal(r.articles.length, 2);
  assert.equal(r.stitched, 1);
  assert.match(r.articles[0].text, /Primera parte[\s\S]*\n\nSegunda parte/);
  assert.equal(r.articles[0].title, '', '拼回去的文章不用编出来的分段标题');
  assert.ok(r.articles[1].rewritten);
  assert.equal(r.skipped, 1);
  assert.equal(difficulty('Hola. Me llamo Ana. Vivo en Madrid. Tengo un perro.').band, 'A2');
  assert.ok(['B2', 'C1'].includes(corpus.articles[0].band));
  assert.equal(excerpt('Corto.', 400, 450), null);
});

test('判分：专四按分计（指代 0.5、理解 1），没出好的任务不计分', () => {
  const c = make(PAPERS.EEE4.tasks[0], true);
  const answers: Record<string, number> = {};
  c.qs.forEach((q, i) => (answers[rKey('R4-T1', i)] = i < 12 ? q.answer : (q.answer + 1) % 4));
  const r = gradeRead({ paper: 'EEE4', mode: 'exam', tasks: [{ id: 'R4-T1', content: c }, { id: 'R4-T2', content: null }], answers, rejected: 0 });
  assert.equal(r.total, 15);
  assert.equal(r.got, 10 * 0.5 + 2 * 1);
  assert.equal(r.max, 10);
  const s = readScore({ ...r, flagged: [rKey('R4-T1', 14)] });
  assert.equal(s.max, 9);
});

test('真实文章挖空：答案填回去必须和原文一致', async () => {
  const { restoresOriginal } = await import('../../src/lib/ai/item');
  const { buildPassagePrompt } = await import('../../src/lib/ai/prompt');
  const original = 'La ciudad   creció  a pesar de la crisis.\n\nLos vecinos «decidieron» votar.';
  const ok = { text: 'La ciudad ___ (crecer) a pesar ___ la crisis. Los vecinos "decidieron" ___ votar.', gaps: [{ answer: 'creció' }, { answer: 'de' }, { answer: '-' }] };
  assert.equal(restoresOriginal(ok as never, original), true);
  const changed = { text: 'La ciudad ___ (crecer) pese ___ la crisis. Los vecinos decidieron ___ votar.', gaps: [{ answer: 'creció' }, { answer: 'a' }, { answer: '-' }] };
  assert.equal(restoresOriginal(changed as never, original), false);
  const prompt = buildPassagePrompt({ section: '冠词与介词', format: 'choice', level: 4, slots: [{ skill: 'prep', format: 'cloze' } as never], words: '220–300', original });
  assert.match(prompt, /<<<\nLa ciudad/);
  assert.match(prompt, /原文一字不改/);
});

test('语料导入：同一网址下的几篇不同文章都留下；连载切段保留原标题；有卷别标注时按标注定难度', () => {
  const body = (w: string) => `${w} `.repeat(160);
  const r = parseCorpusFile([
    { url: 'https://es.wikipedia.org/wiki/Samaniego', title: 'La cigarra y la hormiga', text: body('Cantando la cigarra pasó el verano entero.') },
    { url: 'https://es.wikipedia.org/wiki/Samaniego', title: 'El león y el ratón', text: body('Estaba un ratoncillo aprisionado.') },
    { url: 'https://theconversation.com/b', title: 'Leer en papel (I)', text: body('Primera parte del artículo.') },
    { url: 'https://theconversation.com/b', title: 'Leer en papel (II)', text: body('Segunda parte del artículo.') },
    { url: 'https://ejemplo.es/c', title: 'Una nota', level: 'EEE-8', text: body('Hola. Me llamo Ana.') },
  ]);
  assert.equal(r.articles.length, 4);
  assert.equal(r.articles[2].title, 'Leer en papel');
  assert.equal(r.articles[3].band, 'C1');
  assert.equal(parseCorpusFile([{ url: 'https://ejemplo.es/d', text: body('Hola. Me llamo Ana.') }], 4).articles[0].band, 'B1');
});
