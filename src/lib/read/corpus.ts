// 阅读语料库：导入的真实文章（The Conversation、SINC……），给阅读理解和完形当原文。
// 和词典一样单独存一个 IndexedDB 库（xiyu-corpus），不进主库、不进备份、不打包进 HTML。
// 兼容旧语料（corpus_eee4 / corpus_eee8：一篇长文被切成几段、每段带 Gemini 起的标题）：同一网址的连续几段拼回一篇。
import type { Band } from './model';

export interface Article {
  id: string;
  title: string;
  author?: string;
  source?: string;
  url?: string;
  date?: string;
  license?: string;
  category?: string;
  /** 段落之间空一行 */
  text: string;
  words: number;
  /** 程序估的难度（句长 + 长词比例），不看文件里自报的等级 */
  band: Band;
  score: number;
  /** 出处其实是 AI 改写 */
  rewritten?: boolean;
}

const BANDS: Band[] = ['A2', 'B1', 'B2', 'C1'];
export const bandIndex = (b: Band) => BANDS.indexOf(b);

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim();
export const countWords = (t: string) => t.split(/\s+/).filter((w) => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(w)).length;
const sentences = (t: string) => t.split(/(?<=[.!?…])\s+(?=[¿¡«"“A-ZÁÉÍÓÚÑ])/).filter((s) => s.trim());

/** 难度分：平均句长（词）+ 长词（≥ 9 个字母）比例。分档阈值按 The Conversation（约 B2）和维基改写稿（约 B1）定的，粗略 */
export const difficulty = (text: string): { score: number; band: Band } => {
  const words = text.split(/\s+/).filter((w) => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(w));
  const sents = Math.max(1, sentences(text).length);
  const avg = words.length / sents;
  const long = words.filter((w) => w.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '').length >= 9).length / Math.max(1, words.length);
  const score = Math.round((avg * 0.9 + long * 100 * 0.7) * 10) / 10;
  const band: Band = score < 20 ? 'A2' : score < 27 ? 'B1' : score < 35 ? 'B2' : 'C1';
  return { score, band };
};

const normText = (t: string) =>
  str(t)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const hostOf = (url: string) => /^https?:\/\/([^/]+)/i.exec(url)?.[1]?.toLowerCase() || '';

/** 连载序号：“Título (II)”“Título (3)” */
const SERIES = /\s*\((?:[IVXLCDM]+|\d+)\)\s*$/i;
const baseTitle = (t: string) => str(t).replace(SERIES, '').trim();

/** 去重键：网址 + 正文开头（同一个作者词条下的几篇寓言网址相同、正文不同，都要留下） */
export const articleKey = (a: { url?: string; text: string }) => `${a.url || ''}#${a.text.slice(0, 80)}`;

/** 卷别提示：条目里的 cefr / level 字段，或文件名里的 eee4 / eee8 */
export type LevelHint = 4 | 8 | null;
export const levelHintOf = (s: string): LevelHint => (/eee[-_ ]?8|tem[-_ ]?8|专八/i.test(s) ? 8 : /eee[-_ ]?4|tem[-_ ]?4|专四/i.test(s) ? 4 : null);

/** 公式算出的难度（按英文可读性思路粗估）在专四 / 专八语料上会倒挂：有标注时按标注校准 */
const bandOf = (r: Record<string, unknown>, computed: Band, fileHint: LevelHint): Band => {
  const cefr = str(r.cefr || r.band).toUpperCase();
  if ((BANDS as string[]).includes(cefr)) return cefr as Band;
  const lv = str(r.level ?? r.exam);
  const hint = lv === '8' ? 8 : lv === '4' ? 4 : levelHintOf(lv) ?? fileHint;
  if (hint === 8) return 'C1';
  if (hint === 4) return bandIndex(computed) < 1 ? 'B1' : bandIndex(computed) > 2 ? 'B2' : computed;
  return computed;
};

/** 导入：{ articles: [...] } 或直接一个数组。返回整理好的文章（同网址、同标题的连续切段拼回去）。 */
export const parseCorpusFile = (json: unknown, fileHint: LevelHint = null): { articles: Article[]; stitched: number; skipped: number } => {
  const list = Array.isArray(json) ? json : Array.isArray((json as { articles?: unknown })?.articles) ? (json as { articles: unknown[] }).articles : null;
  if (!list) throw new Error('无法识别文件格式');
  const raw = list
    .map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : null))
    .filter((x): x is Record<string, unknown> => !!x && !!str(x.text ?? x.content ?? x.body));
  let skipped = list.length - raw.length;
  let stitched = 0;
  const merged: Record<string, unknown>[] = [];
  for (const r of raw) {
    const prev = merged[merged.length - 1];
    const url = str(r.url);
    // 旧语料：同一网址的连续几段是同一篇文章切开的。
    // 维基百科同一个词条下常放几篇不同的文章（同一作者的几篇寓言），只有标题是“同名 + (II)”这种连载时才拼
    const title = str(r.title);
    const sameTitle = !!prev && baseTitle(str(prev.title)) === baseTitle(title);
    if (prev && url && str(prev.url) === url && (hostOf(url) !== 'es.wikipedia.org' || (sameTitle && SERIES.test(title)))) {
      prev.text = `${normText(str(prev.text ?? prev.content ?? prev.body))}\n\n${normText(str(r.text ?? r.content ?? r.body))}`;
      // 各段标题去掉连载序号后相同：就是原文标题；各段标题不同：是给每段编的，不用
      if (!sameTitle) prev.__mixed = true;
      prev.__stitched = true;
      stitched++;
      continue;
    }
    merged.push({ ...r, text: normText(str(r.text ?? r.content ?? r.body)) });
  }
  const seen = new Set<string>();
  const articles: Article[] = [];
  for (const r of merged) {
    const text = str(r.text);
    const words = countWords(text);
    if (words < 150) {
      skipped++;
      continue;
    }
    const key = articleKey({ url: str(r.url), text });
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    const url = str(r.url);
    const source = str(r.source);
    const { score, band: computed } = difficulty(text);
    const band = bandOf(r, computed, fileHint);
    const a: Article = { id: str(r.id) || `art-${articles.length + 1}`, title: r.__stitched && !r.__mixed ? baseTitle(str(r.title)) : r.__stitched ? '' : str(r.title), text, words, band, score };
    for (const k of ['author', 'source', 'date', 'license', 'category'] as const) if (str(r[k])) a[k] = str(r[k]).slice(0, 200);
    if (url) a.url = url;
    // 网址是维基百科、出处却写成别的“百科全书”：是 AI 照维基百科改写的
    if (hostOf(url).endsWith('wikipedia.org') && !/wikipedia/i.test(source)) a.rewritten = true;
    if (str(r.rewritten) === 'true' || r.rewritten === true) a.rewritten = true;
    articles.push(a);
  }
  if (!articles.length) throw new Error('没有可用的文章（每篇至少 150 词）');
  return { articles, stitched, skipped };
};

/**
 * 从文章里截一段 lo–hi 词：从开头起按段落取（保留引入），段落太长就按句子取。
 * 文章太短（不到 lo 的 85%）返回 null。
 */
export const excerpt = (text: string, lo: number, hi: number): string | null => {
  if (countWords(text) < lo * 0.85) return null;
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let n = 0;
  for (const p of paras) {
    const w = countWords(p);
    if (n + w <= hi * 1.08) {
      out.push(p);
      n += w;
      if (n >= lo) break;
      continue;
    }
    // 这一段放不下：按句子补到 lo 以上
    const part: string[] = [];
    for (const s of sentences(p)) {
      const sw = countWords(s);
      if (n + sw > hi * 1.08 && n >= lo * 0.9) break;
      part.push(s);
      n += sw;
      if (n >= lo) break;
    }
    if (part.length) out.push(part.join(' '));
    break;
  }
  return n >= lo * 0.85 ? out.join('\n\n') : null;
};

// ------------------------------------------------------------------ 存放

const DB = 'xiyu-corpus';
let dbp: Promise<IDBDatabase | null> | null = null;
const open = () =>
  (dbp ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
const mem = new Map<string, unknown>();
const get = async <T>(k: string): Promise<T | undefined> => {
  const db = await open();
  if (!db) return mem.get(k) as T | undefined;
  return new Promise((resolve) => {
    try {
      const r = db.transaction('kv', 'readonly').objectStore('kv').get(k);
      r.onsuccess = () => resolve(r.result as T);
      r.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
};
const put = async (k: string, v: unknown) => {
  const db = await open();
  if (!db) return void mem.set(k, v);
  await new Promise<void>((resolve) => {
    try {
      const t = db.transaction('kv', 'readwrite');
      if (v === undefined) t.objectStore('kv').delete(k);
      else t.objectStore('kv').put(v, k);
      t.oncomplete = () => resolve();
      t.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
};

let cache: { articles: Article[]; used: Record<string, number> } | null = null;
const subs = new Set<() => void>();
let ver = 0;
const emit = () => {
  ver++;
  subs.forEach((f) => f());
};
export const corpusStore = { subscribe: (f: () => void) => (subs.add(f), () => subs.delete(f)), version: () => ver };

export const loadCorpus = async () => {
  if (cache) return cache;
  cache = { articles: (await get<Article[]>('articles')) || [], used: (await get<Record<string, number>>('used')) || {} };
  emit();
  return cache;
};
export const corpusNow = () => cache;

/** 追加导入（网址和开头都相同的文章跳过） */
export const importCorpus = async (files: File[]): Promise<string> => {
  const c = await loadCorpus();
  const have = new Set(c.articles.map(articleKey));
  let added = 0;
  let dup = 0;
  for (const f of files) {
    let json: unknown;
    try {
      json = JSON.parse(await f.text());
    } catch (e) {
      throw new Error(`「${f.name}」不是有效的 JSON：${(e as Error).message.slice(0, 80)}`);
    }
    const { articles } = parseCorpusFile(json, levelHintOf(f.name));
    for (const a of articles) {
      const key = articleKey(a);
      if (have.has(key)) {
        dup++;
        continue;
      }
      have.add(key);
      // id 冲突时加后缀
      let id = a.id;
      for (let k = 2; c.articles.some((x) => x.id === id); k++) id = `${a.id}-${k}`;
      c.articles.push({ ...a, id });
      added++;
    }
  }
  await put('articles', c.articles);
  emit();
  return `已导入 ${added} 篇${dup ? ` · 跳过重复 ${dup} 篇` : ''}`;
};

export const clearCorpus = async () => {
  cache = { articles: [], used: {} };
  await put('articles', undefined);
  await put('used', undefined);
  emit();
};

export const markUsed = async (id: string) => {
  const c = await loadCorpus();
  c.used[id] = (c.used[id] || 0) + 1;
  await put('used', c.used);
  emit();
};

/**
 * 挑一篇：难度最接近的优先，其次没用过的，再随机。返回截好长度的正文。
 * exclude：本卷已经用过的文章。
 */
export const pickArticle = (band: Band, words: [number, number], exclude: Set<string>, rand: () => number = Math.random): { article: Article; text: string } | null => {
  const c = cache;
  if (!c?.articles.length) return null;
  const target = bandIndex(band);
  const ranked = c.articles
    .filter((a) => !exclude.has(a.id) && a.words >= words[0] * 0.85)
    .map((a) => ({ a, k: Math.abs(bandIndex(a.band) - target) * 10 + Math.min(5, c.used[a.id] || 0) * 3 + rand() * 2 }))
    .sort((x, y) => x.k - y.k);
  for (const { a } of ranked.slice(0, 12)) {
    const text = excerpt(a.text, words[0], words[1]);
    if (text) return { article: a, text };
  }
  return null;
};

export const corpusStats = (c: { articles: Article[]; used: Record<string, number> }) => {
  const bySource = new Map<string, number>();
  const byBand = new Map<Band, number>();
  for (const a of c.articles) {
    const s = a.rewritten ? '维基百科改写' : a.source?.split('/')[0].trim() || '未注明';
    bySource.set(s, (bySource.get(s) || 0) + 1);
    byBand.set(a.band, (byBand.get(a.band) || 0) + 1);
  }
  return {
    total: c.articles.length,
    unused: c.articles.filter((a) => !c.used[a.id]).length,
    sources: [...bySource].sort((a, b) => b[1] - a[1]),
    bands: BANDS.map((b) => [b, byBand.get(b) || 0] as const),
  };
};
