import test from 'node:test';
import assert from 'node:assert/strict';

test('变位：推导时态（条件式、虚拟过去 / 将来、复合、否定命令）和两种写法都算对', async () => {
  const { TEXTBOOK3_VERBS } = await import('../../tools/library/textbook3');
  const { parseVerbData, diagnoseVerbAnswer, deriveParticiple } = await import('../../src/lib/spanish/verbs');
  const V = parseVerbData(TEXTBOOK3_VERBS);
  const get = (w: string) => V.find((v) => v.verb === w)!;
  const d = get('despertarse');
  assert.equal(d.conditional![3], 'nos despertaríamos');
  assert.equal(d.subjImperfect![3], 'nos despertáramos / nos despertásemos');
  assert.equal(d.pluperfect![0], 'me había despertado');
  assert.equal(d.imperativeNeg![0], 'no te despiertes');
  const o = get('ocurrirse');
  assert.equal(o.perfect![3], 'se nos ha ocurrido');
  assert.equal(o.subjPluperfect![1], 'se te hubiera ocurrido / se te hubiese ocurrido');
  assert.equal(get('llover').subjImperfect![0], 'lloviera / lloviese');
  assert.deepEqual(['atrever', 'llover', 'remover', 'conseguir', 'distribuir', 'prever', 'leer', 'disolver'].map((w) => deriveParticiple(w)[0]), ['atrevido', 'llovido', 'removido', 'conseguido', 'distribuido', 'previsto', 'leído', 'disuelto']);
  const q = { correct: 'nos despertáramos / nos despertásemos', typeId: 'subjImperfect' as const, pIndex: 3, verbObj: d };
  assert.equal(diagnoseVerbAnswer('nos despertásemos', q).isCorrect, true);
  assert.equal(diagnoseVerbAnswer('nos despertaramos', q).kind, 'accent');
  assert.equal(get('reír').preterite[2], 'rio');
});
