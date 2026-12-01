import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseVerbAnswer, parseVerbData, irregularSpan } from '../src/lib/spanish/verbs';
import { diffChars } from '../src/lib/spanish/text';
import { TEXTBOOK3_VERBS } from '../src/data/textbook3';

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

test('变位表里标出不规则的那一段', () => {
  assert.deepEqual(irregularSpan('advierto', 'adverto'), [3, 5]);
  assert.deepEqual(irregularSpan('advirtió', 'advertió'), [3, 4]);
  assert.equal(irregularSpan('hablo', 'hablo'), null);
});

test('逐字母对比只标出漏写 / 写错的字母', () => {
  const d = diffChars('despertarse', 'despertarce');
  assert.deepEqual(d.filter((c) => c.miss).map((c) => c.ch), ['s']);
});
