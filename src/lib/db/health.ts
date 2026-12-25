// 哪一块数据眼下写不进去、为什么。界面顶部的提示读这里；写成功后自己清掉。
export type StoreArea = 'main' | 'bank' | 'audio' | 'runs';

/** 同时有几处时先说前面的 */
const ORDER: StoreArea[] = ['main', 'bank', 'runs', 'audio'];
const problems = new Map<StoreArea, string>();
const subs = new Set<() => void>();
let current = '';
const refresh = () => {
  const next = ORDER.map((a) => problems.get(a)).find(Boolean) || '';
  if (next === current) return;
  current = next;
  subs.forEach((f) => f());
};

export const storageProblem = { subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f)), get: () => current };

/** 浏览器给的错误 → 一句能看懂的原因 */
export const storageReason = (e: unknown): string => {
  const name = (e as Error)?.name || '';
  if (name === 'QuotaExceededError') return '存储空间不足';
  if (name === 'VersionError') return '数据来自更新的版本';
  if (name === 'InvalidStateError' || name === 'AbortError') return '与本地数据库的连接断开';
  return (e as Error)?.message || String(e || '未知错误');
};

let stopped = false;
/** 这一页让给别的标签页以后什么都不再写：内存里的数据从那一刻起就旧了 */
export const stopWriting = () => void (stopped = true);
export const writingStopped = () => stopped;

export const reportStorage = (area: StoreArea, text: string) => {
  problems.set(area, text);
  refresh();
};
export const clearStorage = (area: StoreArea) => {
  if (problems.delete(area)) refresh();
};
