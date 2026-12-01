// 翻译句库：导入 Antigravity 做好的句子（JSON），存在独立的 IndexedDB；按方向 / 等级 / 考点取句，没做过的优先。
// 另外从阅读语料库里挑西语原句（西译中用）。
import { DIR_LABEL, sentenceId, type TransDir, type TransLevel, type TransSentence } from './model';
import { parseGenObject, countEs } from './prompt';
import { corpusNow, loadCorpus, type Article } from '../read/corpus';
import type { TextSource } from '../read/model';

const DB = 'xiyu-trans';
const db = () =>
  new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const get = async <T,>(k: string): Promise<T | undefined> => {
  const d = await db();
  return new Promise((res, rej) => {
    const q = d.transaction('kv').objectStore('kv').get(k);
    q.onsuccess = () => res(q.result as T);
    q.onerror = () => rej(q.error);
  });
};
const put = async (k: string, v: unknown) => {
  const d = await db();
  return new Promise<void>((res, rej) => {
    const t = d.transaction('kv', 'readwrite');
    t.objectStore('kv').put(v, k);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
};

let cache: { sentences: TransSentence[]; used: Record<string, number> } | null = null;
let ver = 0;
const subs = new Set<() => void>();
const emit = () => {
  ver++;
  subs.forEach((f) => f());
};
export const bankStore = { subscribe: (f: () => void) => (subs.add(f), () => subs.delete(f)), version: () => ver };
export const bankNow = () => cache;

export const loadBank = async () => {
  if (cache) return cache;
  cache = { sentences: (await get<TransSentence[]>('sentences')) || [], used: (await get<Record<string, number>>('used')) || {} };
  emit();
  return cache;
};

/** 解析一个句库文件：{"sentences":[…]} 或数组；每句 {dir, level, src, ref, alt?, points:[{k,hint}], topic, source?} */
export const parseBankFile = (json: unknown): { sentences: TransSentence[]; skipped: number } => {
  const list: unknown[] = Array.isArray(json) ? json : Array.isArray((json as { sentences?: unknown[] })?.sentences) ? (json as { sentences: unknown[] }).sentences : [];
  const out: TransSentence[] = [];
  let skipped = 0;
  for (const raw of list) {
    const r = (raw || {}) as Record<string, unknown>;
    const dir: TransDir | null = r.dir === 'zh-es' || r.dir === 'es-zh' ? r.dir : null;
    const level: TransLevel = Number(r.level) === 8 ? 8 : 4;
    const s = dir && parseGenObject(r, dir, level, 'bank');
    if (!s) {
      skipped++;
      continue;
    }
    const src = r.source && typeof r.source === 'object' ? (r.source as TextSource) : null;
    if (src && (src.url || src.source)) s.source = { title: src.title, author: src.author, source: src.source, url: src.url, date: src.date, license: src.license };
    out.push(s);
  }
  return { sentences: out, skipped };
};

/** 追加导入（同一原句跳过） */
export const importBank = async (files: File[]): Promise<string> => {
  const c = await loadBank();
  const have = new Set(c.sentences.map((s) => s.id));
  let added = 0;
  let dup = 0;
  let bad = 0;
  for (const f of files) {
    const { sentences, skipped } = parseBankFile(JSON.parse(await f.text()));
    bad += skipped;
    for (const s of sentences) {
      if (have.has(s.id)) {
        dup++;
        continue;
      }
      have.add(s.id);
      c.sentences.push(s);
      added++;
    }
  }
  if (!added && !dup) throw new Error(bad ? `${bad} 句格式错误` : '文件中没有句子');
  await put('sentences', c.sentences);
  emit();
  return `已导入 ${added} 句${dup ? `，跳过重复 ${dup} 句` : ''}${bad ? `，格式错误 ${bad} 句` : ''}`;
};

export const clearBank = async () => {
  const c = await loadBank();
  c.sentences = [];
  c.used = {};
  await put('sentences', []);
  await put('used', {});
  emit();
};

export const markUsed = async (ids: string[]) => {
  const c = await loadBank();
  for (const id of ids) c.used[id] = (c.used[id] || 0) + 1;
  await put('used', c.used);
  emit();
};

export const bankStats = () => {
  const c = cache;
  if (!c) return null;
  const n = (dir: TransDir, level: TransLevel) => c.sentences.filter((s) => s.dir === dir && s.level === level).length;
  return {
    total: c.sentences.length,
    unused: c.sentences.filter((s) => !c.used[s.id]).length,
    parts: (['zh-es', 'es-zh'] as TransDir[]).flatMap((d) => ([4, 8] as TransLevel[]).map((l) => ({ label: `${l === 8 ? '专八' : '专四'}${DIR_LABEL[d]}`, n: n(d, l) }))).filter((x) => x.n),
  };
};

/** 从句库取句：方向、等级相符；有考点时只取这些考点；没做过的优先，其次做得少的 */
export const pickFromBank = (dir: TransDir, level: TransLevel, topics: string[], n: number, exclude: Set<string>, rand = Math.random): TransSentence[] => {
  const c = cache;
  if (!c) return [];
  const pool = c.sentences.filter((s) => s.dir === dir && s.level === level && !exclude.has(s.id) && (!topics.length || topics.includes(s.topic)));
  return pool
    .map((s) => ({ s, k: (c.used[s.id] || 0) + rand() * 0.5 }))
    .sort((a, b) => a.k - b.k)
    .slice(0, n)
    .map((x) => x.s);
};

/** 西译中：从阅读语料库里挑真实原句（长度合适、完整的陈述句） */
export const pickCorpusSentences = async (level: TransLevel, n: number, exclude: Set<string>, rand = Math.random): Promise<{ text: string; article: Article }[]> => {
  const c = corpusNow() || (await loadCorpus().catch(() => null));
  if (!c?.articles.length) return [];
  const [lo, hi] = level === 8 ? [18, 45] : [10, 28];
  const cands: { text: string; article: Article }[] = [];
  for (const a of c.articles) {
    if (a.rewritten) continue;
    for (const s of a.text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡«"])/)) {
      const t = s.trim();
      const w = countEs(t);
      if (w < lo || w > hi || !/^[A-ZÁÉÍÓÚÑ¿¡]/.test(t) || !/[.!?]$/.test(t) || /[()[\]:;]|https?:/.test(t)) continue;
      if (exclude.has(sentenceId('es-zh', t))) continue;
      cands.push({ text: t, article: a });
    }
  }
  // 洗牌后每篇最多取 2 句，话题分散
  for (let i = cands.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [cands[i], cands[j]] = [cands[j], cands[i]];
  }
  const per = new Map<string, number>();
  const out: { text: string; article: Article }[] = [];
  for (const x of cands) {
    if ((per.get(x.article.id) || 0) >= 2) continue;
    per.set(x.article.id, (per.get(x.article.id) || 0) + 1);
    out.push(x);
    if (out.length >= n) break;
  }
  return out;
};

export const sourceOf = (a: Article): TextSource => {
  const s: TextSource = {};
  for (const k of ['title', 'author', 'source', 'url', 'date', 'license'] as const) if (a[k]) s[k] = a[k];
  return s;
};
