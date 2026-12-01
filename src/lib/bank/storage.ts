// 题库的存放：单独一个 IndexedDB 库（xiyu-bank），不进每天的备份（体积会越来越大）。
//   entries：题目（键 = 条目 id）
//   audio：听力录音（键 `${条目 id}/${段 id}`，Ogg Opus；浏览器编码不了时存 WAV）
//   meta：补入旧题的进度等小记录
// 不能用 IndexedDB 时退回内存（刷新就没了）。
const DB = 'xiyu-bank';
const STORES = ['entries', 'audio', 'meta'] as const;
type Store = (typeof STORES)[number];

export interface BankClip {
  ogg?: Uint8Array;
  wav?: Uint8Array;
  seconds: number;
}

const mem: Record<Store, Map<string, unknown>> = { entries: new Map(), audio: new Map(), meta: new Map() };

let dbp: Promise<IDBDatabase | null> | null = null;
const open = () => {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
};

const tx = async <T>(store: Store, mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const t = db.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r ? (r.result as T) : undefined);
      t.onerror = () => resolve(undefined);
      t.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
};

export const bankGet = async <T>(store: Store, key: string): Promise<T | undefined> => {
  if (!(await open())) return mem[store].get(key) as T | undefined;
  return tx<T>(store, 'readonly', (os) => os.get(key));
};
export const bankPut = async (store: Store, key: string, value: unknown) => {
  if (!(await open())) return void mem[store].set(key, value);
  await tx(store, 'readwrite', (os) => void os.put(value, key));
};
/** 一次写很多条（导入题库时用，一个事务） */
export const bankPutMany = async (store: Store, rows: [string, unknown][]) => {
  if (!rows.length) return;
  if (!(await open())) return void rows.forEach(([k, v]) => mem[store].set(k, v));
  await tx(store, 'readwrite', (os) => void rows.forEach(([k, v]) => os.put(v, k)));
};
export const bankDelete = async (store: Store, key: string) => {
  if (!(await open())) return void mem[store].delete(key);
  await tx(store, 'readwrite', (os) => void os.delete(key));
};
export const bankAll = async <T>(store: Store): Promise<T[]> => {
  if (!(await open())) return [...mem[store].values()] as T[];
  return ((await tx<unknown[]>(store, 'readonly', (os) => os.getAll())) || []) as T[];
};
export const bankKeys = async (store: Store): Promise<string[]> => {
  if (!(await open())) return [...mem[store].keys()];
  return ((await tx<IDBValidKey[]>(store, 'readonly', (os) => os.getAllKeys())) || []).map(String);
};

export const clipKeyOf = (entryId: string, segId: string) => `${entryId}/${segId}`;
