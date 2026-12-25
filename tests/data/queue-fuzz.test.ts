// 写入队列的随机测试：随机增删清空、随机失败、几批同时在写，最后存下来的要和内存里的一致
import test from 'node:test';
import assert from 'node:assert/strict';
import { WriteQueue } from '../../src/lib/db/idb';

const STORES = ['cards', 'logs', 'saved'] as const;
type Row = { id?: string; v: number };

const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const tick = () => new Promise((r) => setImmediate(r));

/** 假库：事务按创建顺序执行，按概率失败 */
const fakeDb = (r: () => number, bad: { p: number }) => {
  const rows = new Map<string, Map<string, Row>>(STORES.map((s) => [s, new Map()]));
  const added = new Map<string, Row[]>(STORES.map((s) => [s, []]));
  let chain: Promise<unknown> = Promise.resolve();
  const transaction = () => {
    const ops: (() => unknown)[] = [];
    const tx = {
      error: null as unknown,
      oncomplete: () => {},
      onabort: () => {},
      objectStore: (s: string) => ({
        put: (v: Row) => ops.push(() => rows.get(s)!.set(v.id!, v)),
        delete: (k: string) => ops.push(() => rows.get(s)!.delete(k)),
        clear: () => ops.push(() => (rows.get(s)!.clear(), added.set(s, []))),
        add: (v: Row) => ops.push(() => added.get(s)!.push(v)),
      }),
    };
    const fail = r() < bad.p;
    const wait = Math.floor(r() * 3);
    chain = chain.then(async () => {
      for (let i = 0; i <= wait; i++) await tick();
      if (fail) {
        tx.error = { name: 'QuotaExceededError' };
        return tx.onabort();
      }
      ops.forEach((f) => f());
      tx.oncomplete();
    });
    return tx;
  };
  return { db: { transaction } as unknown as IDBDatabase, rows, added };
};

test('随机增删清空、随机失败：写进去的和内存里的一致，不多不少', async () => {
  for (let seed = 1; seed <= 600; seed++) {
    const r = random(seed * 7919);
    const bad = { p: 0.45 };
    const { db, rows, added } = fakeDb(r, bad);
    const q = new WriteQueue<(typeof STORES)[number]>(db);
    const want = new Map(STORES.map((s) => [s, { rows: new Map<string, Row>(), added: [] as Row[] }]));
    const flushes: Promise<boolean>[] = [];
    let v = 0;
    for (let step = 0; step < 24; step++) {
      const s = STORES[Math.floor(r() * 3)];
      const id = `k${Math.floor(r() * 5)}`;
      const w = want.get(s)!;
      const x = r();
      if (x < 0.34) {
        const row = { id, v: ++v };
        q.put(s, row);
        w.rows.set(id, row);
      } else if (x < 0.46) {
        q.delete(s, id);
        w.rows.delete(id);
      } else if (x < 0.64) {
        const row = { v: ++v };
        q.add(s, row);
        w.added.push(row);
      } else if (x < 0.72) {
        q.clear(s);
        want.set(s, { rows: new Map(), added: [] });
      } else if (x < 0.93) flushes.push(q.flush(x < 0.86));
      else await tick();
    }
    bad.p = 0;
    await Promise.all(flushes);
    for (let i = 0; i < 20 && q.unsaved; i++) await q.flush();
    // 停掉失败后排着的重试
    await q.flush();
    assert.equal(q.unsaved, false, `第 ${seed} 组没写完`);
    for (const s of STORES) {
      const w = want.get(s)!;
      const sorted = (m: Map<string, Row>) => [...m].sort(([a], [b]) => a.localeCompare(b));
      assert.deepEqual(sorted(rows.get(s)!), sorted(w.rows), `第 ${seed} 组 ${s}`);
      assert.deepEqual(added.get(s)!.map((y) => y.v).sort((a, b) => a - b), w.added.map((y) => y.v).sort((a, b) => a - b), `第 ${seed} 组 ${s} 追加的`);
    }
  }
});
