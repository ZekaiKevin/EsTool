import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickMistakes, pickRedo } from '../../src/lib/db/mistakes';
import { newSrs, review, Rating } from '../../src/lib/srs/fsrs';
import type { Card } from '../../src/lib/db/types';

const DAY = 86_400_000;
const T0 = new Date('2026-10-01T09:00:00').getTime();

const card = (id: string, wrong: number, lastWrong: number): Card => {
  let srs = review(newSrs(lastWrong - 30 * DAY), Rating.Good, lastWrong - 30 * DAY);
  srs = review(srs, Rating.Again, lastWrong);
  return { id, kind: 'vocab', libId: 'l', srs, wrong, lastWrong, meta: { es: id, cn: id, type: 'n.', lesson: 1, entryId: id } } as Card;
};

const answer = (c: Card, right: boolean, now: number): Card =>
  right ? { ...c, wrong: Math.max(0, c.wrong - 1), srs: review(c.srs, Rating.Good, now) } : { ...c, wrong: c.wrong + 1, lastWrong: now, srs: review(c.srs, Rating.Again, now) };

test('错题重练：几轮下来轮遍整个错题本，不会一直是同一批', () => {
  const cards = new Map<string, Card>();
  // 300 个错题，前 50 个错得最多、也最近错过（旧逻辑每次都只抽到它们）
  for (let i = 0; i < 300; i++) cards.set(`w${i}`, card(`w${i}`, i < 50 ? 5 : 1, T0 - (i + 1) * 3_600_000));
  const seen = new Set<string>();
  let now = T0;
  for (let round = 0; round < 6; round++) {
    const ids = [...cards.values()].filter((c) => c.wrong > 0).map((c) => c.id);
    const picked = pickMistakes(ids, (id) => cards.get(id), 50);
    assert.equal(picked.length, 50);
    picked.forEach((id, k) => {
      seen.add(id);
      cards.set(id, answer(cards.get(id)!, k % 5 !== 0, now)); // 每轮错 1/5
    });
    now += 3_600_000;
  }
  assert.equal(seen.size, 300);
});

test('错题重练：刚答错的比刚答对的先回来，到期相同错得多的先出', () => {
  const now = T0;
  const a = answer(card('a', 3, T0 - DAY), false, now); // 刚答错
  const b = answer(card('b', 3, T0 - DAY), true, now); // 刚答对，还剩 2 次
  const c = card('c', 1, T0 - 2 * DAY);
  const d = card('d', 4, T0 - 2 * DAY);
  const cards = new Map([a, b, c, d].map((x) => [x.id, x]));
  const order = (limit: number) => new Set(pickMistakes(['a', 'b', 'c', 'd'], (id) => cards.get(id), limit));
  assert.deepEqual(order(1), new Set(['d']));
  assert.deepEqual(order(2), new Set(['d', 'c']));
  assert.deepEqual(order(3), new Set(['d', 'c', 'a']));
});

test('语法、阅读这些的重练：又错过的、没重练过的先出，再是重练又错的，最后是做对最久的', () => {
  const x = (id: string, wrong: number, last?: [number, boolean]) => ({ id, wrong, ...(last ? { last: { t: last[0], right: last[1] } } : {}) });
  const list = [x('对-近', 1, [90, true]), x('错-近', 1, [80, false]), x('没练-早', 10), x('对-早', 1, [20, true]), x('错-早', 1, [30, false]), x('没练-近', 50), x('练对后又错', 95, [90, true])];
  assert.deepEqual(
    pickRedo(list, (i) => i.wrong, 99).map((i) => i.id),
    ['练对后又错', '没练-近', '没练-早', '错-早', '错-近', '对-早', '对-近'],
  );
});

test('语法错题重练：一组 20 题，几组下来轮遍整本', () => {
  const book = Array.from({ length: 90 }, (_, i) => ({ id: i, wrong: i, last: undefined as { t: number; right: boolean } | undefined }));
  const seen = new Set<number>();
  for (let round = 0, t = 1000; round < 5; round++)
    for (const q of pickRedo(book, (i) => i.wrong, 20)) {
      seen.add(q.id);
      q.last = { t: ++t, right: true };
    }
  assert.equal(seen.size, 90);
});
