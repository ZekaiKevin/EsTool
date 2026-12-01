// 词典的存放与加载：单独一个 IndexedDB 库（xiyu-dict），不进主库——
// 主库启动时会整库读进内存，几 MB 的词典不该拖慢启动。词典在空闲时或第一次查词时才加载。
import { parseDictFile, buildTextbookIndex, type DictMap, type DictSummary, type FormsMap, type TextbookIndex, type LookupSources } from './dict';
import { store } from '../db/store';

const DB = 'xiyu-dict';
const OS = 'files';

type Status = 'idle' | 'loading' | 'ready';
interface State {
  status: Status;
  summary: DictSummary | null;
  dict: DictMap | null;
  forms: FormsMap | null;
  version: number;
}

let state: State = { status: 'idle', summary: null, dict: null, forms: null, version: 0 };
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch, version: state.version + 1 };
  subs.forEach((f) => f());
};
export const dictStore = {
  get: () => state,
  subscribe: (f: () => void) => {
    subs.add(f);
    return () => subs.delete(f);
  },
};

// ------------------------------------------------------------------ IndexedDB

let dbp: Promise<IDBDatabase | null> | null = null;
const open = () => {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(OS)) req.result.createObjectStore(OS);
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
const get = async <T>(key: string): Promise<T | undefined> => {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const r = db.transaction(OS, 'readonly').objectStore(OS).get(key);
      r.onsuccess = () => resolve(r.result as T);
      r.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
};
const putMany = async (entries: [string, unknown][], remove: string[] = []): Promise<boolean> => {
  const db = await open();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OS, 'readwrite');
      const os = tx.objectStore(OS);
      for (const [k, v] of entries) os.put(v, k);
      for (const k of remove) os.delete(k);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
};

// ------------------------------------------------------------------ 加载

let initp: Promise<void> | null = null;
/** 只读概要（很小），设置页和查词卡判断“导入了没有”用。启动时调用。 */
export const initDict = () => {
  if (initp) return initp;
  initp = (async () => {
    const summary = (await get<DictSummary>('summary')) || null;
    set({ summary });
    if (summary && typeof window !== 'undefined') {
      // 空闲时预加载，第一次查词就不用等
      const idle = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
      const run = () => void loadDict();
      if (idle) idle(run, { timeout: 8000 });
      else setTimeout(run, 2500);
    }
  })();
  return initp;
};

let loadp: Promise<void> | null = null;
export const loadDict = () => {
  if (state.status === 'ready') return Promise.resolve();
  if (loadp) return loadp;
  set({ status: 'loading' });
  loadp = (async () => {
    await initDict();
    const [dict, forms] = await Promise.all([get<DictMap>('dict'), get<FormsMap>('forms')]);
    set({ status: 'ready', dict: dict || state.dict, forms: forms || state.forms });
    loadp = null;
  })();
  return loadp;
};

// ------------------------------------------------------------------ 导入 / 删除

const readFileText = async (f: File): Promise<string> => {
  const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
  const gz = head[0] === 0x1f && head[1] === 0x8b;
  if (!gz) return f.text();
  if (typeof DecompressionStream === 'undefined') throw new Error('此浏览器无法解压 .gz 文件');
  const stream = f.stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
};

const fmt = (n: number) => n.toLocaleString('zh-CN');

/** 导入一个或多个文件（词典、变形表，顺序随意）。返回给用户看的结果。 */
export const importDictFiles = async (files: File[]): Promise<string> => {
  await loadDict();
  let dict: DictMap | null = null;
  let forms: FormsMap | null = null;
  let meta = state.summary?.meta || {};
  let words = 0;
  let senses = 0;
  let formCount = 0;
  const done: string[] = [];
  for (const f of files) {
    let json: unknown;
    try {
      json = JSON.parse(await readFileText(f));
    } catch (e) {
      throw new Error(`「${f.name}」不是有效的 JSON：${(e as Error).message.slice(0, 80)}`);
    }
    let parsed;
    try {
      parsed = parseDictFile(json);
    } catch (e) {
      throw new Error(`「${f.name}」：${(e as Error).message}`);
    }
    if (parsed.kind === 'dict') {
      dict = parsed.d;
      meta = parsed.meta;
      words = parsed.words;
      senses = parsed.senses;
      done.push(`词典 ${fmt(words)} 词`);
    } else {
      forms = parsed.forms;
      formCount = parsed.count;
      done.push(`变形表 ${fmt(formCount)} 条`);
    }
  }
  const prev = state.summary;
  const summary: DictSummary = {
    meta,
    words: dict ? words : prev?.words || 0,
    senses: dict ? senses : prev?.senses || 0,
    forms: forms ? formCount : prev?.forms || 0,
    importedAt: Date.now(),
  };
  const entries: [string, unknown][] = [['summary', summary]];
  if (dict) entries.push(['dict', dict]);
  if (forms) entries.push(['forms', forms]);
  const saved = await putMany(entries);
  set({ summary, dict: dict || state.dict, forms: forms || state.forms, status: 'ready' });
  return `已导入${done.join('、')}${saved ? '' : '（此浏览器无法长期保存）'}`;
};

export const removeDict = async () => {
  await putMany([], ['summary', 'dict', 'forms']);
  set({ summary: null, dict: null, forms: null, status: 'ready' });
};

// ------------------------------------------------------------------ 查词数据源

let tbKey = '';
let tbIndex: TextbookIndex | null = null;
/** 内置词库 + 当前词库（课本释义和课本变位表） */
const textbookIndex = (): TextbookIndex => {
  const libs = [...new Map([store.libraries[0], store.currentLibrary].filter(Boolean).map((l) => [l.id, l])).values()];
  const key = libs.map((l) => `${l.id}:${store.parsedLibrary(l).words.length}:${store.parsedLibrary(l).verbs.length}`).join('|');
  if (tbIndex && key === tbKey) return tbIndex;
  const parsed = libs.map((l) => store.parsedLibrary(l));
  tbIndex = buildTextbookIndex(
    parsed.flatMap((p) => p.words),
    parsed.flatMap((p) => p.verbs),
  );
  tbKey = key;
  return tbIndex;
};

export const lookupSources = (): LookupSources => ({ dict: state.dict, forms: state.forms, textbook: textbookIndex() });
