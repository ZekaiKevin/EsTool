// 听力的存放：单独一个 IndexedDB 库（xiyu-listen）。
//   runs：做到一半的卷子（键 'current'），刷新后能继续
//   audio：合成好的音频（键 `${卷子 id}/${段 id}`），交卷后留给复盘重听；只保留最近几套
// 不能用 IndexedDB 时退回内存（刷新就没了）。
const DB = 'xiyu-listen';
const STORES = ['runs', 'audio'] as const;
type Store = (typeof STORES)[number];

/** 合成好的是 WAV；从题库取回来的是 Ogg Opus */
export interface StoredClip {
  wav?: Uint8Array;
  ogg?: Uint8Array;
  seconds: number;
}

const mem: Record<Store, Map<string, unknown>> = { runs: new Map(), audio: new Map() };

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

export const idbGet = async <T>(store: Store, key: string): Promise<T | undefined> => {
  if (!(await open())) return mem[store].get(key) as T | undefined;
  return tx<T>(store, 'readonly', (os) => os.get(key) as IDBRequest<T>);
};
export const idbPut = async (store: Store, key: string, value: unknown) => {
  if (!(await open())) return void mem[store].set(key, value);
  await tx(store, 'readwrite', (os) => void os.put(value, key));
};
export const idbDelete = async (store: Store, key: string) => {
  if (!(await open())) return void mem[store].delete(key);
  await tx(store, 'readwrite', (os) => void os.delete(key));
};
export const idbKeys = async (store: Store): Promise<string[]> => {
  if (!(await open())) return [...mem[store].keys()];
  return ((await tx<IDBValidKey[]>(store, 'readonly', (os) => os.getAllKeys())) || []).map(String);
};

export const clipKey = (runId: string, segId: string) => `${runId}/${segId}`;
export const saveClip = (runId: string, segId: string, clip: StoredClip) => idbPut('audio', clipKey(runId, segId), clip);
export const loadClip = (runId: string, segId: string) => idbGet<StoredClip>('audio', clipKey(runId, segId));

/** 只保留这些卷子的音频（最近几套 + 正在做的）和单独指定的几段（错题本里的听力题），其余删掉 */
export const pruneAudio = async (keepRunIds: string[], keepClips: string[] = []) => {
  const keep = new Set(keepRunIds);
  const clips = new Set(keepClips);
  for (const k of await idbKeys('audio')) if (!keep.has(k.split('/')[0]) && !clips.has(k)) await idbDelete('audio', k);
};
