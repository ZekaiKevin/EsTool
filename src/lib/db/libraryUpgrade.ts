// 词库从旧格式（文本）升级到 v2：词库本身转格式，学习记录（卡片、作答日志）里的旧编号换成新 id。
// 新旧编号靠词库上的 legacyIds 对照表对应；已经是新 id 的不动，所以可以反复执行。
import { convertLegacy } from '../spanish/library';
import type { Card, Library, LogEntry, VocabCardMeta } from './types';

const LEGACY_ENTRY = /^L\d{2}-R\d{4}-S\d{2}$/;

export const upgradeLibrary = (l: Library): Library => {
  if (l.data) return l;
  const r = convertLegacy(l.vocab || '', l.verb || '', l.name);
  const { vocab: _v, verb: _w, ...rest } = l;
  return { ...rest, data: r.library, legacyIds: r.legacyIds };
};

export type IdMaps = Map<string, Record<string, string>>;
export const idMapsOf = (libs: Library[]): IdMaps => new Map(libs.filter((l) => l.legacyIds).map((l) => [l.id, l.legacyIds!]));

/** v::词库::旧编号 → v::词库::新 id；对不上的返回 null（保持原样） */
const newEntry = (cardId: string, maps: IdMaps): { libId: string; entry: string } | null => {
  const m = /^v::(.+)::([^:]+)$/.exec(cardId);
  if (!m || !LEGACY_ENTRY.test(m[2])) return null;
  const entry = maps.get(m[1])?.[m[2]];
  return entry ? { libId: m[1], entry } : null;
};

export const upgradeCard = (c: Card, maps: IdMaps): Card => {
  if (c.kind !== 'vocab') return c;
  const n = newEntry(c.id, maps);
  if (!n) return c;
  return { ...c, id: `v::${n.libId}::${n.entry}`, meta: { ...(c.meta as VocabCardMeta), entryId: n.entry } };
};

export const upgradeLog = (l: LogEntry, maps: IdMaps): LogEntry => {
  if (l.k !== 'vocab') return l;
  const n = newEntry(l.id, maps);
  return n ? { ...l, id: `v::${n.libId}::${n.entry}` } : l;
};
