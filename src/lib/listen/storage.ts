// 听力的存放：单独一个 IndexedDB 库（xiyu-listen）。
//   runs：做到一半的卷子（键 'current'），刷新后能继续
//   audio：合成好的音频（键 `${卷子 id}/${段 id}`），交卷后留给复盘重听；只保留最近几套
// 不能用 IndexedDB 时退回内存（刷新就没了）。
import { sideDb } from '../db/side';

type Store = 'runs' | 'audio';

/** 合成好的是 WAV；从题库取回来的是 Ogg Opus */
export interface StoredClip {
  wav?: Uint8Array;
  ogg?: Uint8Array;
  seconds: number;
}

const db = sideDb<Store>('xiyu-listen', ['runs', 'audio'], { area: 'runs', label: '进行中的练习保存失败' });

export const idbGet = <T>(store: Store, key: string) => db.get<T>(store, key);
export const idbPut = (store: Store, key: string, value: unknown) => db.put(store, key, value);
export const idbDelete = (store: Store, key: string) => db.delete(store, key);
export const idbKeys = (store: Store) => db.keys(store);
const savers = new Set<() => Promise<unknown>>();
/**
 * 进行中的练习：改了就存。连着改（出题时每段都在更新）最多攒 2 秒，不会一直往后推；页面要关时马上存。
 * get 返回 null 就把存的删掉
 */
export const runSaver = <T>(key: string, get: () => T | null) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let since = 0;
  const save = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const v = get();
    return v ? idbPut('runs', key, v) : idbDelete('runs', key);
  };
  savers.add(() => (timer ? save() : Promise.resolve(true)));
  return {
    save,
    touch: () => {
      if (timer) clearTimeout(timer);
      else since = Date.now();
      timer = setTimeout(() => void save(), Math.max(0, Math.min(400, since + 2000 - Date.now())));
    },
  };
};
export const flushRuns = () => Promise.all([...savers].map((f) => f()));

/** 清空所有数据时：进行中的卷子和录音一起清掉 */
export const clearListen = () => db.clear();

export const clipKey = (runId: string, segId: string) => `${runId}/${segId}`;
export const saveClip = (runId: string, segId: string, clip: StoredClip) => idbPut('audio', clipKey(runId, segId), clip);
export const loadClip = (runId: string, segId: string) => idbGet<StoredClip>('audio', clipKey(runId, segId));

/** 只保留这些卷子的音频（最近几套 + 正在做的）和单独指定的几段（错题本里的听力题），其余删掉 */
export const pruneAudio = async (keepRunIds: string[], keepClips: string[] = []) => {
  const keep = new Set(keepRunIds);
  const clips = new Set(keepClips);
  for (const k of await idbKeys('audio')) if (!keep.has(k.split('/')[0]) && !clips.has(k)) await idbDelete('audio', k);
};
