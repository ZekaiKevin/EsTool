// 掌握度、连续天数、同一天重复练、“算我对”和撤销
import test from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, vocabCardId } from '../../src/lib/db/store';
import { activeDays, lessonMastery, streakDays, weekActivity } from '../../src/lib/db/stats';
import { dayKey, newSrs, review, Rating } from '../../src/lib/srs/fsrs';
import type { Session } from '../../src/lib/db/types';

const DAY = 86_400_000;
const at = (s: string) => new Date(s).getTime();
/** 把“现在”固定住 */
const freeze = <T>(t: number, fn: () => T): T => {
  const real = Date.now;
  Date.now = () => t;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
};
const session = (t: number, kind: Session['kind'] = 'read'): Session => ({ id: `s${t}${kind}`, t, kind, title: '', subtitle: '', total: 1, right: 1, accent: 0, durationMs: 0, bestStreak: 0, items: [], compareKey: '' });

test('掌握度：全答错接近 0；答对一次不到一半；隔几天又答对才算掌握', () => {
  const s = new AppStore();
  const lib = s.parsedLibrary(s.libraries[0]);
  const L1 = lib.vocab[1];
  const pct = (t: number) => lessonMastery(s, lib, t).find((x) => x.lesson === 1)!.pct!;
  const t0 = at('2026-12-01T10:00:00');
  freeze(t0, () => L1.forEach((w) => s.recordVocab('default', w, 'wrong', 'x')));
  assert.ok(pct(t0) < 10, String(pct(t0)));
  const s2 = new AppStore();
  const all = (t: number) => freeze(t, () => L1.forEach((w) => s2.recordVocab('default', w, 'right', w.es)));
  const pct2 = (t: number) => lessonMastery(s2, lib, t).find((x) => x.lesson === 1)!.pct!;
  all(t0);
  assert.ok(pct2(t0) > 30 && pct2(t0) < 50, String(pct2(t0)));
  all(t0 + 3 * DAY);
  assert.equal(pct2(t0 + 3 * DAY), 100);
});

test('同一天反复答对：下次复习不往后推；答错照样重来；第二天再练照常算', () => {
  const s = new AppStore();
  const w = s.parsedLibrary(s.libraries[0]).words[0];
  const card = () => s.cards.get(vocabCardId('default', w.entryId))!;
  const t0 = at('2026-12-01T14:00:00');
  freeze(t0, () => s.recordVocab('default', w, 'right', w.es));
  const due = card().srs.due;
  for (let i = 1; i < 5; i++) freeze(t0 + i * 1_800_000, () => s.recordVocab('default', w, 'right', w.es));
  assert.equal(card().srs.due, due);
  assert.equal(card().srs.reps, 5);
  assert.equal(s.logs.length, 5);
  freeze(t0 + 3 * 3_600_000, () => s.recordVocab('default', w, 'wrong', 'x'));
  assert.ok(card().srs.due < t0 + 4 * 3_600_000);
  // 答错后当天答对：重新排到以后
  freeze(t0 + 4 * 3_600_000, () => s.recordVocab('default', w, 'right', w.es));
  assert.ok(card().srs.due > t0 + DAY);
  const before = card().srs.due;
  freeze(t0 + DAY, () => s.recordVocab('default', w, 'right', w.es));
  assert.ok(card().srs.due > before);
});

test('“算我对”：记住写法，改这次的结果；撤销后和没点过一样', () => {
  const s = new AppStore();
  const w = s.parsedLibrary(s.libraries[0]).words[0];
  const id = vocabCardId('default', w.entryId);
  s.recordVocab('default', w, 'wrong', '另一个说法');
  const wrong = s.cards.get(id)!;
  const undo = s.overrideVocab('default', w, undefined, '另一个说法');
  assert.deepEqual(s.cards.get(id)!.ok, ['另一个说法']);
  assert.equal(s.cards.get(id)!.wrong, 0);
  assert.ok(s.cards.get(id)!.srs.due > Date.now() + DAY);
  undo();
  assert.deepEqual(s.cards.get(id), wrong);
  assert.deepEqual(s.logs.map((l) => [l.v, !!l.fix]), [['wrong', false], ['override', true], ['wrong', true]]);
});

test('连续天数：听力、阅读、翻译、模拟卷也算；练习记录被挤掉后还记得哪天练过', () => {
  const s = new AppStore();
  const now = at('2026-12-20T20:00:00');
  for (let i = 0; i < 5; i++) s.addSession(session(now - i * DAY, (['read', 'listen', 'translate', 'final', 'ai'] as const)[i]));
  assert.equal(streakDays(activeDays(s), now), 5);
  assert.equal(streakDays(activeDays(s), now + DAY), 5, '今天还没练不算断');
  assert.equal(streakDays(activeDays(s), now + 2 * DAY), 0);
  for (let i = 0; i < 80; i++) s.addSession(session(now + i));
  assert.equal(s.sessions.length, 60);
  assert.equal(streakDays(activeDays(s), now), 5);
  const t = new AppStore();
  t.importData(JSON.parse(JSON.stringify(s.exportBackup())));
  assert.equal(streakDays(activeDays(t), now), 5);
  const week = weekActivity(activeDays(s), at('2026-12-20T08:00:00')); // 周日
  assert.deepEqual(week.map((d) => d.done), [false, false, true, true, true, true, true]);
});

test('连续天数跨月、跨年', () => {
  const days = new Set(['2026-12-30', '2026-12-31', '2027-01-01'].map((d) => dayKey(at(`${d}T12:00:00`))));
  assert.equal(streakDays(days, at('2027-01-01T01:00:00')), 3);
});

test('答错后的记忆时长：不超过官方实现的上限', () => {
  let srs = review(newSrs(0), Rating.Good, DAY);
  srs = review(srs, Rating.Again, DAY * 4);
  assert.ok(srs.stability <= 3.173 / Math.exp(0.51655 * 0.6621) + 1e-9, String(srs.stability));
});

test('换夏令时那天只有 23 小时：第二天零点刚过练的也算第二天', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Madrid';
  try {
    const logs = [at('2027-03-28T12:00:00'), at('2027-03-29T00:30:00')].map((t) => ({ t, k: 'vocab' as const, id: 'x', v: 'right' as const, g: '' }));
    const days = activeDays({ logs, sessions: [], days: new Set() });
    assert.deepEqual([...days], ['2027-03-28', '2027-03-29']);
    assert.equal(streakDays(days, at('2027-03-29T00:40:00')), 2);
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});
