// 成绩页“再来一组 / 下一组 / 重练”：条件和刚才那组一样。
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Session } from '../../src/lib/db/types';
import type { VocabQ } from '../../src/app/session';

// launch 会用到路由，Node 里没有地址栏：给个空的
Object.assign(globalThis, { location: { hash: '#/', search: '' }, addEventListener: () => {}, removeEventListener: () => {} });
Object.assign(globalThis, { window: globalThis });
const { store } = await import('../../src/lib/db/store');
const { todayQueue } = await import('../../src/lib/db/stats');
const { againOf, nextReview } = await import('../../src/features/shared/launch');
const { buildReviewSession, buildVocabRetry, readReviewKey } = await import('../../src/features/vocab/build');

const lib = () => store.parsedLibrary(store.currentLibrary);
const done = (compareKey: string, o: Partial<Session> = {}): Session => ({ id: 's', t: 1, kind: 'vocab', title: '', subtitle: '', total: 3, right: 0, accent: 0, durationMs: 0, bestStreak: 0, items: [], compareKey, ...o });
const first = (x: unknown) => (x as { questions: VocabQ[] }).questions[0];

test('今日复习：下一组的方向和作答方式不变', () => {
  const plain = buildReviewSession(todayQueue(store, lib()), lib());
  assert.ok(typeof plain === 'object');
  assert.equal(plain.compareKey, `review:${store.currentLibrary.id}`);
  const s = buildReviewSession(todayQueue(store, lib()), lib(), 'es_to_cn', 60, 'choice');
  assert.ok(typeof s === 'object');
  assert.deepEqual(readReviewKey(s.compareKey), { ids: [store.currentLibrary.id], dir: 'es_to_cn', mode: 'choice' });
  const next = first(nextReview(s.compareKey)!.build());
  assert.equal(next.dir, 'es_to_cn');
  assert.ok(next.choice);
  assert.equal(first(nextReview(plain.compareKey)!.build()).choice, undefined);
});

test('重练：刚才是选择题就还是选择题，是默写就还是默写', () => {
  const w = lib().words[0];
  const items = [{ prompt: w.cn, answer: w.es, user: '', verdict: 'wrong' as const, tag: '' }];
  const id = store.currentLibrary.id;
  const choice = (key: string) => !!first(buildVocabRetry(done(key, { items }))).choice;
  assert.equal(choice(`review:${id}|cn_to_es|choice`), true);
  assert.equal(choice(`review:${id}`), false);
  assert.equal(choice(`vocab:${id}:第 1 课:cn_to_es:choice`), true);
  assert.equal(choice(`vocab:${id}:第 1 课:cn_to_es`), false);
});

test('再来一组：只练一种时态、只练一种词性、考点专项都认得', () => {
  const id = store.currentLibrary.id;
  for (const key of [`verb:tense:subjImperfect:${id}`, 'vocab:mistakes', 'vocab:mistakes:verb', 'ai:skills:4:prep:choice', `verb:mixed:${id}`, 'verb:axis', `vocab:${id}:第 1–3 课:mixed`]) assert.equal(againOf(done(key))?.label, '再来一组', key);
  // 词库删了：条件找不回来
  assert.equal(againOf(done('vocab:没有的词库:第 1 课:mixed')), null);
});
