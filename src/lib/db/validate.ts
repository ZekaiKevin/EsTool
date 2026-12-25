// 导入备份前逐条检查：缺字段、类型不对的跳过，免得一条坏记录带坏整份数据。
import type { AiFlag, Card, Library, LogEntry, SavedItem, Session } from './types';

type Rec = Record<string, unknown>;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const obj = (x: unknown): x is Rec => !!x && typeof x === 'object' && !Array.isArray(x);

const KINDS = new Set(['vocab', 'verb', 'ai', 'listen', 'read', 'translate', 'final']);
const VERDICTS = new Set(['right', 'accent', 'wrong', 'override']);

const isCard = (x: unknown): x is Card =>
  obj(x) &&
  str(x.id) &&
  (x.kind === 'vocab' || x.kind === 'verb') &&
  str(x.libId) &&
  obj(x.meta) &&
  obj(x.srs) &&
  ['due', 'stability', 'difficulty', 'reps', 'last'].every((k) => num((x.srs as Rec)[k])) &&
  ['ok', 'confused'].every((k) => x[k] === undefined || Array.isArray(x[k]));

const isLog = (x: unknown): x is LogEntry => obj(x) && num(x.t) && (x.k === 'vocab' || x.k === 'verb' || x.k === 'ai') && str(x.id) && VERDICTS.has(x.v as string) && typeof x.g === 'string';

const isSession = (x: unknown): x is Session => obj(x) && str(x.id) && num(x.t) && KINDS.has(x.kind as string) && typeof x.title === 'string' && num(x.total) && num(x.right) && Array.isArray(x.items) && x.items.every(obj);

export const isSaved = (x: unknown): x is SavedItem =>
  obj(x) && str(x.id) && num(x.t) && (x.kind === 'trans' ? obj(x.s) && str(x.s.src) : (x.kind === 'read' || x.kind === 'listen') && obj(x.task) && obj(x.q) && Array.isArray(x.q.choices));

const isFlag = (x: unknown): x is AiFlag => obj(x) && str(x.id) && num(x.t);

const isLibrary = (x: unknown): x is Library => obj(x) && str(x.id) && typeof x.name === 'string' && ((obj(x.data) && Array.isArray(x.data.lessons)) || typeof x.vocab === 'string' || typeof x.verb === 'string');

/** 带计数的筛选：bad 累计跳过的条数 */
export const checker = () => {
  const c = {
    bad: 0,
    pick<T>(list: unknown, ok: (x: unknown) => x is T): T[] {
      if (!Array.isArray(list)) return [];
      const out = list.filter(ok);
      c.bad += list.length - out.length;
      return out;
    },
    cards: (l: unknown) => c.pick(l, isCard).map((x) => (num(x.wrong) && num(x.lastWrong) ? x : { ...x, wrong: num(x.wrong) ? x.wrong : 0, lastWrong: num(x.lastWrong) ? x.lastWrong : 0 })),
    logs: (l: unknown) => c.pick(l, isLog),
    sessions: (l: unknown) => c.pick(l, isSession),
    saved: (l: unknown) => c.pick(l, isSaved),
    flags: (l: unknown) => c.pick(l, isFlag),
    libraries: (l: unknown) => c.pick(l, isLibrary),
  };
  return c;
};

/** { 词库 id: { 词 id: … } } 这种两层表，不是对象的丢掉 */
export const twoLevel = <T>(x: unknown): [string, Record<string, T>][] => (obj(x) ? Object.entries(x).filter((e): e is [string, Record<string, T>] => obj(e[1])) : []);
