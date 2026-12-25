import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseVerbAnswer, parseVerbData, irregularSpan } from '../../src/lib/spanish/verbs';
import { diffChars } from '../../src/lib/spanish/text';
import { TEXTBOOK3_VERBS } from '../../tools/library/textbook3';

const verbs = parseVerbData(TEXTBOOK3_VERBS);
const advertir = verbs.find((v) => v.verb === 'advertir')!;

test('词根变音诊断：advertamos → advirtamos（e → i）', () => {
  const d = diagnoseVerbAnswer('advertamos', { correct: 'advirtamos', typeId: 'subjunctive', pIndex: 3, verbObj: advertir });
  assert.equal(d.kind, 'stem');
  assert.equal(d.stemChange, 'e → i');
});

test('多个 i 的词也能认出变音（旧版逐个替换全部 i，会漏判）', () => {
  const d = diagnoseVerbAnswer('pediendo', { correct: 'pidiendo', typeId: 'gerund', pIndex: 0 });
  assert.equal(d.kind, 'stem');
  assert.equal(d.stemChange, 'e → i');
  assert.equal(diagnoseVerbAnswer('penso', { correct: 'pienso', typeId: 'indicative', pIndex: 0 }).stemChange, 'e → ie');
  assert.equal(diagnoseVerbAnswer('podo', { correct: 'puedo', typeId: 'indicative', pIndex: 0 }).stemChange, 'o → ue');
});

test('只差重音、人称弄混、时态弄混', () => {
  assert.equal(diagnoseVerbAnswer('advirtais', { correct: 'advirtáis', typeId: 'subjunctive', pIndex: 4, verbObj: advertir }).kind, 'accent');
  assert.equal(diagnoseVerbAnswer('advierta', { correct: 'advirtamos', typeId: 'subjunctive', pIndex: 3, verbObj: advertir }).kind, 'person');
  assert.equal(diagnoseVerbAnswer('advertimos', { correct: 'advirtamos', typeId: 'subjunctive', pIndex: 3, verbObj: advertir }).kind, 'tense');
});

test('词尾写错的不说成词根变音', () => {
  const of = (verb: string) => verbs.find((v) => v.verb === verb)!;
  const admitir = of('admitir');
  assert.notEqual(diagnoseVerbAnswer('admitemos', { correct: 'admitimos', typeId: 'indicative', pIndex: 3, verbObj: admitir }).kind, 'stem');
  // 本来就规则的形式，换掉一个元音都不算变音
  for (const v of verbs) {
    if (!/ir$/.test(v.verb)) continue;
    const c = v.indicative?.[3] || '';
    if (/imos$/.test(c)) assert.notEqual(diagnoseVerbAnswer(c.replace(/imos$/, 'emos'), { correct: c, typeId: 'indicative', pIndex: 3, verbObj: v }).kind, 'stem', v.verb);
  }
  // 真的变音照旧认得出：正写法跟着变的、词尾的 y
  assert.equal(diagnoseVerbAnswer('sego', { correct: 'sigo', typeId: 'indicative', pIndex: 0, verbObj: { ...admitir, verb: 'seguir' } }).stemChange, 'e → i');
  assert.equal(diagnoseVerbAnswer('leió', { correct: 'leyó', typeId: 'preterite', pIndex: 2, verbObj: { ...admitir, verb: 'leer' } }).stemChange, 'i → y');
});

test('虚拟式过去未完成时两种写法都算对，只打标点不算', () => {
  const q = { correct: 'hablara / hablase', typeId: 'subjImperfect', pIndex: 0 } as const;
  for (const u of ['hablara', 'hablase', 'hablara / hablase', 'hablase, hablara']) assert.equal(diagnoseVerbAnswer(u, q).isCorrect, true, u);
  for (const u of ['/', ',', ' / ', 'hablara / hable', 'hablará']) assert.equal(diagnoseVerbAnswer(u, q).isCorrect, false, u);
});

test('变位表里标出不规则的那一段', () => {
  assert.deepEqual(irregularSpan('advierto', 'adverto'), [3, 5]);
  assert.deepEqual(irregularSpan('advirtió', 'advertió'), [3, 4]);
  assert.equal(irregularSpan('hablo', 'hablo'), null);
});

test('逐字母对比只标出漏写 / 写错的字母', () => {
  const d = diffChars('despertarse', 'despertarce');
  assert.deepEqual(d.filter((c) => c.miss).map((c) => c.ch), ['s']);
});
