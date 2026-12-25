import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGenPrompt, buildGradePrompt, contradicts, parseGenObject, parseGrade, GEN_MARKER, GRADE_MARKER } from '../../src/lib/translate/prompt';
import { diffTokens } from '../../src/lib/translate/diff';
import { parseBankFile } from '../../src/lib/translate/bank';
import { avgOf } from '../../src/lib/translate/model';
// @ts-expect-error 纯 JS 的模拟脚本
import { mockTransGen, mockTransGrade } from '../e2e/translate-mock.mjs';

test('翻译：出题提示词 + 解析（长度、要点、真实句子）', () => {
  const p = buildGenPrompt({ dir: 'zh-es', level: 4, n: 3, topics: ['条件句'], avoid: ['旧句子'] });
  assert.ok(p.startsWith(GEN_MARKER) && p.includes('条件句') && p.includes('旧句子'));
  const lines = (mockTransGen(p) as string).split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  const s = parseGenObject(lines[0], 'zh-es', 4, 'ai')!;
  assert.equal(s.points.length, 3);
  assert.ok(s.alt && s.id.startsWith('zh-es:'));
  // 太短 / 没有要点 / 没有译文：不要
  assert.equal(parseGenObject({ ...lines[0], src: '你好。' }, 'zh-es', 4, 'ai'), null);
  assert.equal(parseGenObject({ ...lines[0], points: [] }, 'zh-es', 4, 'ai'), null);
  assert.equal(parseGenObject({ ...lines[0], ref: '' }, 'zh-es', 4, 'ai'), null);
  // 真实句子不卡长度；提示里列出原句
  const g = buildGenPrompt({ dir: 'es-zh', level: 8, n: 1, topics: [], given: ['Hola.'] });
  assert.ok(g.includes('原句一字不改') && g.includes('1. Hola.'));
  assert.ok(parseGenObject({ src: 'Hola.', ref: '你好。', points: [{ k: 'a', hint: 'b' }] }, 'es-zh', 8, 'corpus'));
});

test('翻译：批改解析——漏一个要点上限降 2 分，没写 0 分', () => {
  const s = parseGenObject(JSON.parse((mockTransGen(buildGenPrompt({ dir: 'zh-es', level: 4, n: 1, topics: [] })) as string).split('\n')[0]), 'zh-es', 4, 'ai')!;
  const prompt = buildGradePrompt(s, 'Si no me lo recordabas, ya olvidaría.');
  assert.ok(prompt.startsWith(GRADE_MARKER) && prompt.includes('学生译文：Si no me lo recordabas'));
  const raw = { points: [{ ok: true }, { ok: false }, { ok: false }], errors: [], corrected: 'x', score: 9, comment: 'c' };
  assert.equal(parseGrade(raw, s, 'abc')!.score, 6);
  assert.equal(parseGrade({ ...raw, points: [{ ok: true }, { ok: true }, { ok: true }], score: 9.3 }, s, 'abc')!.score, 9.5);
  assert.equal(parseGrade({ ...raw, score: 9 }, s, '  ')!.score, 0);
  assert.equal(parseGrade({ ...raw, points: [{ ok: true }] }, s, 'abc'), null);
  assert.equal(parseGrade({ ...raw, score: 'x' }, s, 'abc'), null);
  const graded = JSON.parse(mockTransGrade(buildGradePrompt(s, 'Si no me lo hubieras recordado, ya me habría olvidado.')));
  assert.equal(parseGrade(graded, s, 'x')!.score, 9.5);
  assert.equal(avgOf([{ s, answer: 'a', grade: { score: 6 } as never }, { s, answer: 'b', grade: { score: 9 } as never }, { s, answer: 'c', grade: { score: 1 } as never, flagged: true }]), 7.5);
});

test('翻译：批改结果的各种写法都认得；分数超出满分、和批语对不上的要重新批', () => {
  const s = parseGenObject(JSON.parse((mockTransGen(buildGenPrompt({ dir: 'zh-es', level: 4, n: 1, topics: [] })) as string).split('\n')[0]), 'zh-es', 4, 'ai')!;
  const answer = 'Si no me lo recordabas, ya olvidaría este asunto.';
  const raw = { points: [{ ok: true }, { ok: 'true' }, { ok: 1 }], errors: [] as unknown[], corrected: answer, score: '9/10' as unknown, comment: '' };
  assert.equal(parseGrade(raw, s, answer)!.score, 9);
  assert.equal(parseGrade({ ...raw, score: '8.5 分' }, s, answer)!.score, 8.5);
  for (const score of [60, '60', -1, null, '高']) assert.equal(parseGrade({ ...raw, score }, s, answer), null, String(score));
  // 学生没写过的“错误”、改前改后一样的，不给看
  const g = parseGrade({ ...raw, errors: [{ wrong: 'RECORDABAS', right: 'hubieras recordado' }, { wrong: 'me olvidó', right: 'me olvidaría' }, { wrong: 'ya', right: 'ya' }, { wrong: '漏译“已经”', right: 'ya' }, { wrong: 'si no … olvidaria', right: 'x' }] }, s, answer)!;
  assert.deepEqual(g.errors.map((e) => e.wrong), ['RECORDABAS', '漏译“已经”', 'si no … olvidaria']);
  assert.ok(!contradicts(parseGrade(raw, s, answer)!, answer));
  assert.ok(contradicts(parseGrade({ ...raw, score: 5 }, s, answer)!, answer), '挑不出错却给 5 分');
  assert.ok(contradicts(parseGrade({ ...raw, points: [{ ok: false }, { ok: true }, { ok: true }], score: 4 }, s, answer)!, answer), '一字没改却不及格');
});

test('翻译：逐词对比（西语按词、中文按字，空白不算改动）', () => {
  const d = diffTokens('Si no me lo recordabas, ya olvidaría este asunto.', 'Si no me lo hubieras recordado, ya me habría olvidado de este asunto.');
  assert.deepEqual(d.filter((p) => p.t === 'del').map((p) => p.s.trim()), ['recordabas', 'olvidaría']);
  assert.ok(d.some((p) => p.t === 'ins' && p.s.includes('hubieras recordado')));
  assert.equal(d.filter((p) => p.t !== 'del').map((p) => p.s).join(''), 'Si no me lo hubieras recordado, ya me habría olvidado de este asunto.');
  const z = diffTokens('我不想帮你', '不是我不想帮你', true);
  assert.deepEqual(z.filter((p) => p.t === 'ins').map((p) => p.s), ['不是']);
  assert.ok(diffTokens('a  b', 'a b').every((p) => p.t === 'same'));
});

test('翻译：句库文件解析', () => {
  const r = parseBankFile({
    sentences: [
      { dir: 'zh-es', level: 4, src: '要不是你提醒我，我早就把这件事忘得一干二净了。', ref: 'Si no me lo hubieras recordado…', points: [{ k: 'si + 虚拟式过去完成', hint: '条件句' }], topic: '条件句' },
      { dir: 'xx', src: 'a', ref: 'b', points: [] },
      { dir: 'es-zh', level: 8, src: 'No es que no quiera ayudarte con este proyecto tan largo, sino que ahora mismo no puedo hacerlo.', ref: '不是我不想帮你，而是现在实在不行。', points: [{ k: 'No es que', hint: '' }], topic: '常用句型', source: { source: 'El País', url: 'https://elpais.com/x' } },
    ],
  });
  assert.equal(r.sentences.length, 2);
  assert.equal(r.skipped, 1);
  assert.equal(r.sentences[1].level, 8);
  assert.equal(r.sentences[1].points[0].hint, 'No es que');
  assert.equal(r.sentences[1].source?.url, 'https://elpais.com/x');
});
