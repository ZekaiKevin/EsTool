// 极简 IndexedDB 封装：整库读入内存，写入走“合并 + 延迟落盘”。
// 浏览器没有 IndexedDB 时退化为纯内存，界面会提示；打不开或读不出来时抛错，由 store 转成只读。
import { writingStopped } from './health';

export const DB_NAME = 'xiyu-assistant';
// 2：新增 aiBank（本地题库）；3：新增 aiFlags（“这题有问题”）；4：新增 saved（阅读 / 听力 / 翻译的错题和收藏）。升级只新建缺少的表，已有数据不动。
export const DB_VERSION = 4;
export const STORES = ['kv', 'libraries', 'cards', 'aiMistakes', 'logs', 'sessions', 'aiBank', 'aiFlags', 'saved'] as const;
export type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase | null> | null = null;

/** 打开主库。没有 IndexedDB（或被禁用）返回 null；打开失败抛错。fresh：丢掉旧连接重新打开；onBlocked：别的标签页占着旧版的库 */
export const openDb = (fresh = false, onBlocked?: () => void): Promise<IDBDatabase | null> => {
  if (dbPromise && !fresh) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) return resolve(null);
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      // 禁用了站点数据：open 直接抛 SecurityError
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (db.objectStoreNames.contains(name)) continue;
        if (name === 'logs') db.createObjectStore(name, { autoIncrement: true });
        else if (name === 'kv') db.createObjectStore(name);
        else db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onblocked = () => onBlocked?.();
    // Firefox 旧版的无痕窗口在这里报 InvalidStateError：和没有 IndexedDB 一样处理
    req.onerror = () => (req.error?.name === 'InvalidStateError' ? resolve(null) : reject(req.error));
  });
  return dbPromise;
};

const reqAsPromise = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** 一条条读：整表读取失败时用，坏掉的那几条跳过 */
const readOneByOne = async (db: IDBDatabase, store: StoreName): Promise<{ keys: IDBValidKey[]; values: unknown[]; bad: IDBValidKey[] }> => {
  const table = () => db.transaction(store, 'readonly').objectStore(store);
  const all = await reqAsPromise(table().getAllKeys());
  const got = new Map<IDBValidKey, unknown>();
  const os = table();
  await Promise.all(
    all.map(
      (k) =>
        new Promise<void>((done) => {
          try {
            const r = os.get(k);
            r.onsuccess = () => (got.set(k, r.result), done());
            r.onerror = (e) => {
              e.preventDefault();
              e.stopPropagation();
              done();
            };
          } catch {
            done();
          }
        }),
    ),
  );
  // 有的浏览器读坏一条会中断整个事务：没读到的各开一个事务再试
  for (const k of all) if (!got.has(k)) await reqAsPromise(table().get(k)).then((v) => got.set(k, v), () => {});
  const keys = all.filter((k) => got.has(k));
  return { keys, values: keys.map((k) => got.get(k)), bad: all.filter((k) => !got.has(k)) };
};

export interface ReadResult<T> {
  value: T;
  /** 读不出来、跳过的 */
  bad: IDBValidKey[];
}

export const readAll = async <T>(db: IDBDatabase, store: StoreName): Promise<ReadResult<T[]>> => {
  try {
    return { value: await reqAsPromise(db.transaction(store, 'readonly').objectStore(store).getAll() as IDBRequest<T[]>), bad: [] };
  } catch {
    const r = await readOneByOne(db, store);
    return { value: r.values as T[], bad: r.bad };
  }
};

export const readKv = async (db: IDBDatabase): Promise<ReadResult<Record<string, unknown>>> => {
  let keys: IDBValidKey[];
  let values: unknown[];
  let bad: IDBValidKey[] = [];
  try {
    const store = db.transaction('kv', 'readonly').objectStore('kv');
    [keys, values] = await Promise.all([reqAsPromise(store.getAllKeys()), reqAsPromise(store.getAll())]);
  } catch {
    ({ keys, values, bad } = await readOneByOne(db, 'kv'));
  }
  return { value: Object.fromEntries(keys.map((k, i) => [String(k), values[i]])), bad };
};

type Op = { type: 'put'; value: unknown; key?: IDBValidKey } | { type: 'delete'; key: IDBValidKey } | { type: 'clear' };

/** 一次提交的内容。页面要关时会有几批同时在写 */
interface Batch<S extends string> {
  ops: Map<S, Map<string, Op>>;
  adds: Map<S, unknown[]>;
  state: 'run' | 'ok' | 'fail';
}

export interface QueueHooks<S extends string = StoreName> {
  /** 写入失败（内容放回队列，过一会儿自动再写） */
  onError?: (e: unknown) => void;
  /** 之前失败的现在写进去了 */
  onRecover?: () => void;
  /** 连接断了，重新打开；打不开返回 null */
  reopen?: () => Promise<IDBDatabase | null>;
  /** 这条记录本身存不进去（缺主键之类），已跳过 */
  onSkip?: (store: S, value: unknown, e: unknown) => void;
}

const DELAY = 300;
const RETRY = [1000, 3000, 10_000, 30_000];
const CLEAR = '__clear';
const BAD_RECORD = new Set(['DataError', 'DataCloneError']);

/**
 * 写入队列：同一个 key 的多次写合并成最后一次，300ms 内批量提交。
 * 提交失败（空间不足、连接断开）时整批放回队列，过一会儿再写；单条坏记录跳过，不影响同批的其他记录。
 */
export class WriteQueue<S extends string = StoreName> {
  private pending = new Map<S, Map<string, Op>>();
  private appends = new Map<S, unknown[]>();
  private batches: Batch<S>[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = 0;
  private running: Promise<boolean> | null = null;
  private fails = 0;
  private lost = false;

  constructor(private db: IDBDatabase | null, private hooks: QueueHooks<S> = {}) {}

  put(store: S, value: unknown, key?: IDBValidKey) {
    const id = key !== undefined ? String(key) : String((value as { id: string }).id);
    this.op(store, id, { type: 'put', value, key });
  }

  delete(store: S, key: IDBValidKey) {
    this.op(store, String(key), { type: 'delete', key });
  }

  clear(store: S) {
    this.pending.set(store, new Map([[CLEAR, { type: 'clear' }]]));
    this.appends.delete(store);
    this.schedule();
  }

  add(store: S, value: unknown) {
    if (!this.appends.has(store)) this.appends.set(store, []);
    this.appends.get(store)!.push(value);
    this.schedule();
  }

  /** 连接已经断开：下次写入前先重连 */
  disconnected() {
    this.lost = true;
  }

  /** 有写入失败、还没补上的 */
  get failing() {
    return this.fails > 0;
  }

  /** 还有没写进去的 */
  get unsaved() {
    return this.pending.size > 0 || this.appends.size > 0 || this.batches.length > 0;
  }

  private op(store: S, id: string, op: Op) {
    if (!this.pending.has(store)) this.pending.set(store, new Map());
    const map = this.pending.get(store)!;
    map.delete(id); // 保持插入顺序 = 最后一次写入的顺序
    map.set(id, op);
    this.schedule();
  }

  private schedule(ms = DELAY) {
    if (!this.db) return;
    const due = Date.now() + ms;
    if (this.timer) {
      if (this.due <= due) return;
      clearTimeout(this.timer);
    }
    this.due = due;
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  /**
   * 把排队的写入提交掉；全部写进去了返回 true。
   * 上一次提交还没结束时等它结束再写。now：页面要关了，等不了，马上另开一个事务
   */
  flush(now = false): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.db || writingStopped()) return Promise.resolve(false);
    if (this.running && (!now || this.lost)) return this.running.then(() => (this.pending.size || this.appends.size ? this.flush() : true));
    if (!this.pending.size && !this.appends.size) return this.running ?? Promise.resolve(true);
    const p: Promise<boolean> = (this.lost ? this.reconnect() : this.commit()).then((ok) => {
      if (this.running === p) this.running = null;
      if (ok) {
        if (this.fails) this.hooks.onRecover?.();
        this.fails = 0;
      } else this.schedule(RETRY[Math.min(this.fails++, RETRY.length - 1)]);
      return ok;
    });
    this.running = p;
    return p;
  }

  private async reconnect(): Promise<boolean> {
    const db = await (this.hooks.reopen?.() ?? Promise.resolve(null)).catch((e) => {
      this.hooks.onError?.(e);
      return null;
    });
    if (!db) return false;
    this.db = db;
    this.lost = false;
    return this.commit();
  }

  private commit(): Promise<boolean> {
    const batch: Batch<S> = { ops: this.pending, adds: this.appends, state: 'run' };
    this.pending = new Map();
    this.appends = new Map();
    this.batches.push(batch);
    return new Promise((resolve) => {
      const settle = (e: unknown, ok: boolean) => {
        if (batch.state !== 'run') return;
        batch.state = ok ? 'ok' : 'fail';
        if (!ok) {
          if ((e as Error)?.name === 'InvalidStateError') this.lost = true;
          this.hooks.onError?.(e);
        }
        // 同时在写的几批都有结果了再收拾：后面的成没成，决定前面的要不要重写
        if (!this.batches.some((b) => b.state === 'run')) {
          const first = this.batches.findIndex((b) => b.state === 'fail');
          if (first >= 0) this.restore(this.batches.slice(first));
          this.batches = [];
        }
        resolve(ok);
      };
      let tx: IDBTransaction | null = null;
      try {
        tx = this.db!.transaction([...new Set([...batch.ops.keys(), ...batch.adds.keys()])], 'readwrite');
        const t = tx;
        let cause: unknown = null;
        t.oncomplete = () => settle(null, true);
        t.onerror = (ev) => void (cause ??= (ev.target as IDBRequest | null)?.error);
        t.onabort = () => settle(t.error || cause, false);
        const write = (name: S, value: unknown, fn: () => unknown) => {
          try {
            fn();
          } catch (e) {
            if (!BAD_RECORD.has((e as Error)?.name)) throw e;
            this.hooks.onSkip?.(name, value, e);
          }
        };
        for (const [name, ops] of batch.ops) {
          const store = t.objectStore(name);
          for (const op of ops.values()) {
            if (op.type === 'clear') store.clear();
            else if (op.type === 'delete') write(name, op.key, () => store.delete(op.key));
            else write(name, op.value, () => (op.key !== undefined ? store.put(op.value, op.key) : store.put(op.value)));
          }
        }
        for (const [name, values] of batch.adds) {
          const store = t.objectStore(name);
          for (const v of values) write(name, v, () => store.add(v));
        }
        // 马上提交，不等各条写入的回执：页面正在关闭时，没提交的事务会被浏览器作废
        t.commit?.();
      } catch (e) {
        try {
          tx?.abort();
        } catch {
          /* 事务已经结束 */
        }
        settle(e, false);
      }
    });
  }

  /**
   * 有没写进去的：从最早失败的那批起按顺序重新排好，再接上之后新写的。
   * 中间已经写成的，前面要重做清空时得跟着再写一遍；不用重做清空时，它比前面同名的新，前面的作废
   */
  private restore(batches: Batch<S>[]) {
    for (const name of new Set(batches.flatMap((b) => [...b.ops.keys(), ...b.adds.keys()]))) {
      let ops = new Map<string, Op>();
      let adds: unknown[] = [];
      const apply = (o?: Map<string, Op>, a: unknown[] = []) => {
        if (o?.has(CLEAR)) [ops, adds] = [new Map(), []];
        for (const [id, op] of o ?? []) {
          ops.delete(id);
          ops.set(id, op);
        }
        adds.push(...a);
      };
      for (const b of batches) {
        const o = b.ops.get(name);
        if (b.state === 'ok' && o?.has(CLEAR)) [ops, adds] = [new Map(), []];
        else if (b.state === 'fail' || ops.has(CLEAR)) apply(o, b.adds.get(name));
        else for (const id of o?.keys() ?? []) ops.delete(id);
      }
      apply(this.pending.get(name), this.appends.get(name));
      if (ops.size) this.pending.set(name, ops);
      else this.pending.delete(name);
      if (adds.length) this.appends.set(name, adds);
      else this.appends.delete(name);
    }
  }
}
