import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSrs, review, retrievability, intervalDays, Rating, CardState } from '../../src/lib/srs/fsrs';

const DAY = 86_400_000;
const T0 = new Date('2026-10-01T09:00:00').getTime();

test('新词第一次答对：按 FSRS-5 默认参数 3 天后复习', () => {
  const s = review(newSrs(T0), Rating.Good, T0);
  assert.equal(s.state, CardState.Review);
  assert.ok(Math.abs(s.stability - 3.173) < 1e-9);
  assert.equal(Math.round((s.due - T0) / DAY), 3);
});

test('答错 10 分钟后重新出现，且计入遗忘次数', () => {
  let s = review(newSrs(T0), Rating.Good, T0);
  s = review(s, Rating.Again, T0 + 3 * DAY);
  assert.equal(s.state, CardState.Relearning);
  assert.equal(s.lapses, 1);
  assert.equal(s.due - (T0 + 3 * DAY), 10 * 60_000);
});

test('按时复习连续答对，间隔越拉越长', () => {
  let s = review(newSrs(T0), Rating.Good, T0);
  let now = T0;
  const intervals: number[] = [];
  for (let i = 0; i < 6; i++) {
    now = s.due;
    s = review(s, Rating.Good, now);
    intervals.push(Math.round((s.due - now) / DAY));
  }
  for (let i = 1; i < intervals.length; i++) assert.ok(intervals[i] > intervals[i - 1], intervals.join(','));
});

test('“只差重音”记为 Hard：间隔比 Good 短，比 Again 长', () => {
  const base = review(newSrs(T0), Rating.Good, T0);
  const now = base.due;
  const hard = review(base, Rating.Hard, now);
  const good = review(base, Rating.Good, now);
  const again = review(base, Rating.Again, now);
  assert.ok(hard.due < good.due && hard.due > again.due);
});

test('难度始终在 1–10，记忆保持率在 0–1 且随时间下降', () => {
  let s = review(newSrs(T0), Rating.Again, T0);
  for (let i = 0; i < 20; i++) s = review(s, Rating.Again, s.due + DAY);
  assert.ok(s.difficulty <= 10 && s.difficulty >= 1);
  for (let i = 0; i < 20; i++) s = review(s, Rating.Easy, s.due);
  assert.ok(s.difficulty <= 10 && s.difficulty >= 1);
  const r1 = retrievability(s, s.last + DAY);
  const r2 = retrievability(s, s.last + 30 * DAY);
  assert.ok(r1 <= 1 && r2 >= 0 && r2 < r1);
  assert.equal(intervalDays(0.01), 1);
});
