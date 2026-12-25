import test from 'node:test';
import assert from 'node:assert/strict';
import { rollCells, rollOffset, rollShare, rollTurns, score3 } from '../../src/lib/score';

test('分数固定三位', () => {
  assert.deepEqual([86.5, 72, 100, 9.5, 0].map(score3), ['86.5', '72.0', '100', '9.5', '0.0']);
  assert.equal(score3(83.33333333), '83.3');
});

test('逐位滚动：小数点不滚，数字从左到右排先后，位置从右数', () => {
  assert.deepEqual(
    rollCells('86.5').map((c) => [c.ch, c.digit, c.order, c.key]),
    [['8', 8, 0, 4], ['6', 6, 1, 3], ['.', null, -1, 2], ['5', 5, 2, 1]],
  );
  // 9 → 10：个位的位置不变
  assert.equal(rollCells('9').at(-1)!.key, rollCells('10').at(-1)!.key);
});

test('数字带停在目标数字上，越靠右转得越多', () => {
  for (let order = 0; order < 3; order++)
    for (let d = 0; d < 10; d++) {
      const lines = (rollTurns(order) + 1) * 10;
      assert.equal(Math.round((rollOffset(d, order) / 100) * lines) % 10, d);
    }
  assert.ok(rollTurns(2) > rollTurns(1) && rollTurns(1) > rollTurns(0));
});

test('几位数字从左到右依次停，最后一位正好滚满整段时长（和圆环一起停）', () => {
  assert.equal(rollShare(0, 1), 1);
  assert.deepEqual([0, 1, 2].map((i) => +rollShare(i, 3).toFixed(1)), [0.6, 0.8, 1]);
  assert.ok(rollShare(0, 6) >= 0.4);
});
