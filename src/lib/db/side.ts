// 主库之外的几个小库（题库、录音和进行中的卷子、语料库、翻译题库、词典）共用的读写。
// 没有 IndexedDB 时退回内存（刷新就没了）。写失败返回 false，不抛错；连接断开的重连一次。
import { clearStorage, reportStorage, storageReason, writingStopped, type StoreArea } from './health';

export interface SideDb<S extends string> {
  /** 没有 IndexedDB 返回 null；打不开抛错 */
  open(fresh?: boolean): Promise<IDBDatabase | null>;
  get<T>(store: S, key: string): Promise<T | undefined>;
  put(store: S, key: string, value: unknown): Promise<boolean>;
  delete(store: S, key: string): Promise<boolean>;
  keys(store: S): Promise<string[]>;
  /** 整表读；读不出来的跳过，整张表都读不了才抛错 */
  all<T>(store: S): Promise<T[]>;
  clear(): Promise<boolean>;
}

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** report：写失败时在界面顶部提示什么；不给就只返回 false，由调用方处理 */
export const sideDb = <S extends string>(name: string, stores: readonly S[], report?: { area: StoreArea; label: string }): SideDb<S> => {
  const mem = new Map<S, Map<string, unknown>>(stores.map((s) => [s, new Map()]));
  let dbp: Promise<IDBDatabase | null> | null = null;

  const open = (fresh = false) => {
    if (dbp && !fresh) return dbp;
    dbp = new Promise<IDBDatabase | null>((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        if (typeof indexedDB === 'undefined' || !indexedDB) return resolve(null);
        req = indexedDB.open(name, 1);
      } catch {
        return resolve(null);
      }
      req.onupgradeneeded = () => {
        for (const s of stores) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => (dbp = null);
        db.onversionchange = () => (db.close(), (dbp = null));
        resolve(db);
      };
      req.onerror = () => (req.error?.name === 'InvalidStateError' ? resolve(null) : reject(req.error));
    });
    dbp.catch(() => (dbp = null));
    return dbp;
  };

  /** 连接断开时重连一次 */
  const withDb = async <T>(fn: (db: IDBDatabase) => Promise<T>, noDb: () => T): Promise<T> => {
    const db = await open();
    if (!db) return noDb();
    try {
      return await fn(db);
    } catch (e) {
      if ((e as Error)?.name !== 'InvalidStateError') throw e;
      const again = await open(true);
      return again ? fn(again) : noDb();
    }
  };

  const write = async (fn: (tx: IDBTransaction) => void, scope: S[], noDb: () => void): Promise<boolean> => {
    if (writingStopped()) return false;
    try {
      await withDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const t = db.transaction(scope, 'readwrite');
            t.oncomplete = () => resolve();
            t.onabort = () => reject(t.error || new Error('写入中断'));
            fn(t);
            t.commit?.();
          }),
        noDb,
      );
      if (report) clearStorage(report.area);
      return true;
    } catch (e) {
      if (report) reportStorage(report.area, `${report.label}（${storageReason(e)}）`);
      return false;
    }
  };

  const m = (s: S) => mem.get(s)!;
  return {
    open,
    get: <T>(s: S, key: string) => withDb<T | undefined>((db) => done(db.transaction(s).objectStore(s).get(key)), () => m(s).get(key) as T | undefined).catch(() => undefined),
    put: (s, key, value) => write((t) => void t.objectStore(s).put(value, key), [s], () => void m(s).set(key, value)),
    delete: (s, key) => write((t) => void t.objectStore(s).delete(key), [s], () => void m(s).delete(key)),
    clear: () => write((t) => stores.forEach((s) => t.objectStore(s).clear()), [...stores], () => mem.forEach((x) => x.clear())),
    keys: (s) => withDb(async (db) => (await done(db.transaction(s).objectStore(s).getAllKeys())).map(String), () => [...m(s).keys()]).catch(() => []),
    all: <T>(s: S) =>
      withDb<T[]>(
        async (db) => {
          try {
            return (await done(db.transaction(s).objectStore(s).getAll())) as T[];
          } catch (e) {
            if ((e as Error)?.name === 'InvalidStateError') throw e;
            const out: T[] = [];
            for (const k of await done(db.transaction(s).objectStore(s).getAllKeys())) {
              await done(db.transaction(s).objectStore(s).get(k)).then((v) => out.push(v as T), () => {});
            }
            return out;
          }
        },
        () => [...m(s).values()] as T[],
      ),
  };
};
