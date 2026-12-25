// AI 用量：接口在回答里报的 token 数，按天记。只存在本机，设置页显示。
export interface DayUsage {
  requests: number;
  input: number;
  output: number;
}

const KEEP_DAYS = 62;
let days: Record<string, DayUsage> = {};
let save: (d: Record<string, DayUsage>) => void = () => {};
const subs = new Set<() => void>();
export const usageStore = { subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f)), get: () => days };

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 启动时接上存取 */
export const initUsage = (saved: unknown, write: (d: Record<string, DayUsage>) => void) => {
  if (saved && typeof saved === 'object') days = { ...(saved as Record<string, DayUsage>) };
  save = write;
};

export const addUsage = (input: number, output: number) => {
  const k = today();
  const d = days[k] || { requests: 0, input: 0, output: 0 };
  days = { ...days, [k]: { requests: d.requests + 1, input: d.input + input, output: d.output + output } };
  const keys = Object.keys(days).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[old];
  save(days);
  subs.forEach((f) => f());
};

/** 今日、本月合计；这个月没用过返回 null */
export const usageSummary = (all: Record<string, DayUsage>) => {
  const k = today();
  const sum = (list: DayUsage[]) => list.reduce((a, b) => ({ requests: a.requests + b.requests, input: a.input + b.input, output: a.output + b.output }), { requests: 0, input: 0, output: 0 });
  const month = sum(Object.entries(all).filter(([d]) => d.slice(0, 7) === k.slice(0, 7)).map(([, v]) => v));
  return month.requests ? { today: all[k] || { requests: 0, input: 0, output: 0 }, month } : null;
};
