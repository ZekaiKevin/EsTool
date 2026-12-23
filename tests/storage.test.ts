// 数据安全：写入队列的重试和顺序、导入备份的合并与校验、月记录只增不减
import test from 'node:test';
import assert from 'node:assert/strict';
import { WriteQueue, type StoreName } from '../src/lib/db/idb';
import { AppStore, vocabCardId } from '../src/lib/db/store';
import { joinRecords, splitRecords } from '../src/lib/db/records';
import type { Card, LogEntry, Session } from '../src/lib/db/types';
import type { Item } from '../src/lib/ai/model';

// ------------------------------------------------------------------ 假的 IndexedDB

type Row = [string, unknown];
/** 只实现写入队列用到的那一点：提交时一次落到 disk，失败时整批不落 */
const fakeDb = () => {
  const disk = new Map<string, Map<string, unknown>>();
  const logs: unknown[] = [];
  const db = {
    /** 接下来几次提交失败，值是错误名 */
    fail: [] as string[],
    /** 不为空时提交先挂着，等手动放行 */
    held: null as null | (() => void)[],
    closed: false,
    disk,
    logs,
    rows: (s: string): Row[] => [...(disk.get(s) || new Map())],
    transaction(names: string[]) {
      if (db.closed) throw Object.assign(new Error('closed'), { name: 'InvalidStateError' });
      const work: (() => void)[] = [];
      const tx = {
        error: null as unknown,
        oncomplete: null as null | (() => void),
        onabort: null as null | (() => void),
        onerror: null,
        abort: () => {},
        objectStore: (name: string) => {
          assert.ok(names.includes(name));
          const table = () => disk.get(name) || (disk.set(name, new Map()), disk.get(name)!);
          return {
            put: (v: { id?: string; bad?: boolean }, k?: string) => {
              if (k === undefined && !v.id) throw Object.assign(new Error('no key'), { name: 'DataError' });
              work.push(() => void table().set(k ?? v.id!, v));
            },
            delete: (k: string) => void work.push(() => void table().delete(k)),
            clear: () => void work.push(() => (name === 'logs' ? void logs.splice(0) : table().clear())),
            add: (v: unknown) => void work.push(() => void logs.push(v)),
          };
        },
      };
      const fail = db.fail.shift();
      const end = () => {
        if (fail) {
          tx.error = Object.assign(new Error(fail), { name: fail });
          tx.onabort?.();
        } else {
          work.forEach((f) => f());
          tx.oncomplete?.();
        }
      };
      if (db.held) db.held.push(end);
      else queueMicrotask(end);
      return tx;
    },
  };
  return db;
};
type Fake = ReturnType<typeof fakeDb>;
const queueOf = (db: Fake, hooks: ConstructorParameters<typeof WriteQueue<StoreName>>[1] = {}) => new WriteQueue<StoreName>(db as unknown as IDBDatabase, hooks);

test('写入失败：整批放回队列，下次一起写进去，日志不重不漏', async () => {
  const db = fakeDb();
  const seen: string[] = [];
  const q = queueOf(db, { onError: (e) => seen.push((e as Error).name), onRecover: () => seen.push('recover') });
  db.fail = ['QuotaExceededError'];
  q.put('cards', { id: 'a', n: 1 });
  q.add('logs', { t: 1 });
  assert.equal(await q.flush(), false);
  assert.equal(q.failing, true);
  q.put('cards', { id: 'a', n: 2 });
  q.put('cards', { id: 'b', n: 1 });
  q.add('logs', { t: 2 });
  assert.equal(await q.flush(), true);
  assert.deepEqual(db.rows('cards'), [['a', { id: 'a', n: 2 }], ['b', { id: 'b', n: 1 }]]);
  assert.deepEqual(db.logs, [{ t: 1 }, { t: 2 }]);
  assert.deepEqual(seen, ['QuotaExceededError', 'recover']);
  assert.equal(q.failing, false);
});

test('前一批失败、后一批先成功：补写时不拿旧值盖掉新值', async () => {
  const db = fakeDb();
  const q = queueOf(db);
  db.held = [];
  db.fail = ['AbortError'];
  q.put('cards', { id: 'a', n: 1 });
  q.put('cards', { id: 'old', n: 1 });
  const first = q.flush();
  q.put('cards', { id: 'a', n: 2 });
  const second = q.flush(true); // 页面要关了，不等上一批
  const [one, two] = db.held;
  db.held = null;
  two();
  one();
  await Promise.all([first, second]);
  await q.flush();
  assert.deepEqual(Object.fromEntries(db.rows('cards')), { a: { id: 'a', n: 2 }, old: { id: 'old', n: 1 } });
});

test('失败之后清空过的表：旧的不再写回来', async () => {
  const db = fakeDb();
  const q = queueOf(db);
  db.fail = ['QuotaExceededError'];
  q.put('cards', { id: 'a' });
  q.add('logs', { t: 1 });
  const p = q.flush();
  q.clear('cards');
  q.clear('logs');
  q.put('cards', { id: 'b' });
  await p;
  await q.flush();
  assert.deepEqual(db.rows('cards').map((r) => r[0]), ['b']);
  assert.deepEqual(db.logs, []);
});

test('一条坏记录只跳过它自己；连接断了自动重连', async () => {
  const db = fakeDb();
  const skipped: unknown[] = [];
  let opened = 0;
  const next = fakeDb();
  const q = queueOf(db, { onSkip: (_s, v) => skipped.push(v), reopen: async () => (opened++, next as unknown as IDBDatabase) });
  q.put('cards', { bad: 1 }, undefined);
  q.put('cards', { id: 'a' });
  assert.equal(await q.flush(), true);
  assert.deepEqual(skipped, [{ bad: 1 }]);
  assert.deepEqual(db.rows('cards').map((r) => r[0]), ['a']);
  db.closed = true;
  q.put('cards', { id: 'b' });
  assert.equal(await q.flush(), false);
  assert.equal(await q.flush(), true);
  assert.equal(opened, 1);
  assert.deepEqual(next.rows('cards').map((r) => r[0]), ['b']);
});

// ------------------------------------------------------------------ 导入备份

const session = (id: string, t: number): Session => ({ id, t, kind: 'vocab', title: id, subtitle: '', total: 1, right: 1, accent: 0, durationMs: 0, bestStreak: 0, items: [], compareKey: '' });
const backup = (x: Record<string, unknown>) => ({ app: 'xiyu-assistant', format: 1, ...x });
const card = (s: AppStore, i: number, last: number, reps = 1): Card => {
  const w = s.parsedLibrary(s.libraries[0]).words[i];
  return { id: vocabCardId('default', w.entryId), kind: 'vocab', libId: 'default', srs: { due: last, stability: 1, difficulty: 5, reps, lapses: 0, state: 2, last }, wrong: 0, lastWrong: 0, meta: { es: w.es, cn: w.cn, type: w.type, lesson: w.lesson, entryId: w.entryId } };
};

test('导入较早的备份：留下最新的 60 组，按时间排好', () => {
  const s = new AppStore();
  for (let i = 0; i < 50; i++) s.addSession(session(`本机${i}`, 1000 + i));
  s.importData(backup({ sessions: Array.from({ length: 40 }, (_, i) => session(`备份${i}`, i)) }));
  assert.equal(s.sessions.length, 60);
  assert.equal(s.sessions.filter((x) => x.id.startsWith('本机')).length, 50);
  assert.deepEqual(s.sessions.map((x) => x.t), [...s.sessions.map((x) => x.t)].sort((a, b) => b - a));
  assert.equal(s.sessions[59].id, '备份30');
});

test('导入：较新的卡片为准；坏记录跳过并报数', () => {
  const s = new AppStore();
  const mine = card(s, 0, 500, 9);
  s.cards.set(mine.id, mine);
  const log: LogEntry = { t: 5, k: 'vocab', id: mine.id, v: 'right', g: 'noun' };
  const msg = s.importData(
    backup({
      cards: [card(s, 0, 100), card(s, 1, 100), { kind: 'vocab' }, { ...card(s, 2, 1), srs: { due: 'x' } }],
      logs: [log, log, { t: 'x' }],
      sessions: [session('a', 1), { id: 'b' }],
      libraries: [{ id: 'x', name: '坏的' }],
      settings: { newPerDay: '很多', theme: 'dark', vocab: { count: 'all' } },
    }),
  );
  assert.equal(s.cards.get(mine.id)!.srs.reps, 9);
  assert.equal(s.cards.size, 2);
  assert.equal(s.logs.length, 1);
  assert.equal(s.sessions.length, 1);
  assert.equal(s.libraries.length, 1);
  assert.match(msg, /2 张卡片/);
  assert.match(msg, /跳过 5 条无效记录/);
  assert.equal(s.settings.newPerDay, 10);
  assert.equal(s.settings.theme, 'dark');
  assert.equal(s.settings.vocab.count, 'all');
});

test('导入设置换了接口地址：现有的 Key 不带给新地址', () => {
  const s = new AppStore();
  s.updateSettings({ ai: { baseUrl: 'https://mine.test/v1', apiKey: 'sk-mine' } });
  s.importData(backup({ kind: 'settings', settings: { ai: { baseUrl: 'https://mine.test/v1/', model: 'm' } } }));
  assert.equal(s.settings.ai.apiKey, 'sk-mine');
  const msg = s.importData(backup({ kind: 'settings', settings: { ai: { baseUrl: 'https://other.test/v1' } } }));
  assert.equal(s.settings.ai.apiKey, '');
  assert.match(msg, /需重新填写 API Key/);
  s.importData(backup({ kind: 'settings', settings: { ai: { baseUrl: 'https://third.test/v1', apiKey: 'sk-file' } } }));
  assert.equal(s.settings.ai.apiKey, 'sk-file');
});

test('错题变式点“算我对”：改这次的日志，原题以前那条不动', () => {
  const s = new AppStore();
  const item = (id: string, ref?: string) => ({ id, ref, skill: 'ser-estar', level: 4, format: 'choice', text: `${id} ___`, gaps: [{ answer: 'es', alts: [], options: ['es', 'está'] }] }) as unknown as Item;
  s.recordAi(item('orig'), 'wrong', 'está', false);
  s.recordAi(item('var', 'orig'), 'wrong', 'está', false);
  s.overrideAi(item('var', 'orig'));
  const last = s.logs[s.logs.length - 1];
  assert.equal(last.id, 'var');
  assert.equal(last.v, 'override');
  assert.equal(s.aiMistakes.get('orig')!.count, 1);
});

test('更新词库：相同的词保留进度，去掉的词移出错题本；删词库时卡片一起删', () => {
  const s = new AppStore();
  const data = structuredClone(s.libraries[0].data);
  const lib = s.addLibrary('第三册', data);
  const words = s.parsedLibrary(lib).words;
  s.recordVocab(lib.id, words[0], 'wrong', 'x');
  s.recordVocab(lib.id, words[1], 'wrong', 'x');
  const next = structuredClone(data);
  next.lessons[0].words = next.lessons[0].words.filter((w) => w.id !== words[1].entryId);
  assert.deepEqual(s.libraryDiff(lib.id, next), { same: words.length - 1, added: 0, removed: 1 });
  s.updateLibrary(lib.id, next);
  assert.equal(s.cards.get(vocabCardId(lib.id, words[0].entryId))!.wrong, 1);
  assert.equal(s.cards.get(vocabCardId(lib.id, words[1].entryId))!.wrong, 0);
  s.deleteLibrary(lib.id);
  assert.equal(s.cards.size, 0);
});

// ------------------------------------------------------------------ 月记录

test('月记录：文件里原有的组留着，和新的合在一起按时间排', () => {
  const sec = (d: number, hm: string, title: string) => `## 12 月 ${d} 日 ${hm} · ${title}\n\n成绩 1 / 1\n\n全部正确\n`;
  const old = ['# 2026 年 12 月 · 练习记录', '', '共 2 组', '', sec(3, '20:00', 'B'), sec(1, '09:05', 'A')].join('\n');
  const recs = splitRecords(old);
  assert.deepEqual([...recs.keys()], ['## 12 月 3 日 20:00 · B', '## 12 月 1 日 09:05 · A']);
  assert.equal(joinRecords('2026-12', recs), old);
  recs.set('## 12 月 2 日 10:00 · C', sec(2, '10:00', 'C'));
  const next = joinRecords('2026-12', recs);
  assert.match(next, /共 3 组/);
  assert.deepEqual([...splitRecords(next.replace(/\n/g, '\r\n')).keys()].map((k) => k.slice(-1)), ['B', 'C', 'A']);
});
