// 极简 IndexedDB 封装：整库读入内存，写入走“合并 + 延迟落盘”。
// 不可用时（隐私模式、被禁用）自动退化为纯内存，界面会提示。

export const DB_NAME = 'xiyu-assistant';
// 2：新增 aiBank（本地题库）；3：新增 aiFlags（“这题有问题”）；4：新增 saved（阅读 / 听力 / 翻译的错题和收藏）。升级只新建缺少的表，已有数据不动。
export const DB_VERSION = 4;
export const STORES = ['kv', 'libraries', 'cards', 'aiMistakes', 'logs', 'sessions', 'aiBank', 'aiFlags', 'saved'] as const;
export type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase | null> | null = null;

export const openDb = (): Promise<IDBDatabase | null> => {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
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
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
};

const reqAsPromise = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export const readAll = async <T>(db: IDBDatabase, store: StoreName): Promise<T[]> => {
  const tx = db.transaction(store, 'readonly');
  return reqAsPromise(tx.objectStore(store).getAll() as IDBRequest<T[]>);
};

export const readKv = async (db: IDBDatabase): Promise<Record<string, unknown>> => {
  const tx = db.transaction('kv', 'readonly');
  const store = tx.objectStore('kv');
  const [keys, values] = await Promise.all([reqAsPromise(store.getAllKeys()), reqAsPromise(store.getAll())]);
  const out: Record<string, unknown> = {};
  keys.forEach((k, i) => {
    out[String(k)] = values[i];
  });
  return out;
};

type Op = { type: 'put'; value: unknown; key?: IDBValidKey } | { type: 'delete'; key: IDBValidKey } | { type: 'clear' } | { type: 'add'; value: unknown };

/** 写入队列：同一个 key 的多次写合并成最后一次，300ms 内批量提交。 */
export class WriteQueue {
  private pending = new Map<StoreName, Map<string, Op>>();
  private appends = new Map<StoreName, unknown[]>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor(private db: IDBDatabase | null, private onError: (e: unknown) => void) {}

  put(store: StoreName, value: unknown, key?: IDBValidKey) {
    const id = key !== undefined ? String(key) : String((value as { id: string }).id);
    this.op(store, id, { type: 'put', value, key });
  }

  delete(store: StoreName, key: IDBValidKey) {
    this.op(store, String(key), { type: 'delete', key });
  }

  clear(store: StoreName) {
    this.pending.set(store, new Map([[`__clear_${this.seq++}`, { type: 'clear' }]]));
    this.appends.delete(store);
    this.schedule();
  }

  add(store: StoreName, value: unknown) {
    if (!this.appends.has(store)) this.appends.set(store, []);
    this.appends.get(store)!.push(value);
    this.schedule();
  }

  private op(store: StoreName, id: string, op: Op) {
    if (!this.pending.has(store)) this.pending.set(store, new Map());
    const map = this.pending.get(store)!;
    map.delete(id); // 保持插入顺序 = 最后一次写入的顺序
    map.set(id, op);
    this.schedule();
  }

  private schedule() {
    if (!this.db || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.db || (this.pending.size === 0 && this.appends.size === 0)) return Promise.resolve();
    const pending = this.pending;
    const appends = this.appends;
    this.pending = new Map();
    this.appends = new Map();
    const names = [...new Set([...pending.keys(), ...appends.keys()])];
    return new Promise((resolve) => {
      try {
        const tx = this.db!.transaction(names, 'readwrite');
        for (const [name, ops] of pending) {
          const store = tx.objectStore(name);
          for (const op of ops.values()) {
            if (op.type === 'clear') store.clear();
            else if (op.type === 'delete') store.delete(op.key);
            else if (op.type === 'put') op.key !== undefined ? store.put(op.value, op.key) : store.put(op.value);
          }
        }
        for (const [name, values] of appends) {
          const store = tx.objectStore(name);
          values.forEach((v) => store.add(v));
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => {
          this.onError(tx.error);
          resolve();
        };
        tx.onabort = () => {
          this.onError(tx.error);
          resolve();
        };
      } catch (e) {
        this.onError(e);
        resolve();
      }
    });
  }
}
