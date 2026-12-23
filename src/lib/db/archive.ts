// 自动存档：用户在设置里选一个本地文件夹（Chrome / Edge 的文件系统访问接口），之后数据一有变化就自动写进去：
//   备份/西语助手备份-YYYY-MM-DD.json   每天一份完整备份（同一天覆盖），保留最近 30 份，可用“导入备份”恢复
//                                        要写的比文件里的记录还少时（清过数据、换了电脑），原来那份先改名成 …-HHMM.json 留着
//   练习记录/YYYY-MM.md                  按月的练习记录：每组的成绩、用时、做错的题。只增不减：软件里只留最近 60 组，更早的以文件里的为准
//   错题本.md                            当前错题本（单词 / 变位 / 语法）
//   设置.json                            设置和各模块偏好（AI 接口地址和模型、主题、各页的选择……），可用“导入备份”恢复
//   听力录音/<日期 时间 DELE 级别>/        最近 5 套听力的录音（每段一个 .ogg，Opus 32 kbps；编码不了就存 .wav）和 录音稿.md
//                                        每套只写一次（记在存档自己的小库里），之后浏览器里的录音被清掉也不影响存档
//   题库/语法.json 听力.json 阅读.json 翻译.json   题库（出过的所有题和每次作答，不进每天的备份），可在设置 → 题库里导入
//   题库/录音/<条目>/<段>.ogg               题库里听力题的录音（每段写一次）
// API Key 默认不写进存档（文件夹同步到网盘时会跟着上传）；打开“存档里包含 API Key”才写。
// 文件夹的授权句柄存在 IndexedDB 里；浏览器收回授权后需要用户点一下“继续自动存档”。
// 写失败（网盘正占着文件、移动硬盘没插）隔一会儿自动重试。
import { store } from './store';
import { joinRecords, splitRecords } from './records';
import type { Session } from './types';
import { tenseById } from '../spanish/verbs';
import type { VerbCardMeta, VocabCardMeta } from './types';
import { loadClip } from '../listen/storage';
import { TASKS } from '../listen/model';
import { encodeOggOpus } from '../audio/opus';
import type { SavedItem, SavedListen, SavedRead } from './types';
import { paperTag } from '../../features/mistakes/labels';
import { bank } from '../bank/store';
import { BANK_FILES, audioDirOf, bankFile, importBankFiles } from '../bank/io';

type Perm = 'granted' | 'denied' | 'prompt';
interface DirHandle {
  name: string;
  kind: 'directory';
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(d: string | Uint8Array): Promise<void>; close(): Promise<void> }>; getFile(): Promise<File> }>;
  removeEntry(name: string): Promise<void>;
  keys(): AsyncIterable<string>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<Perm>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<Perm>;
}
type Picker = (o?: { id?: string; mode?: 'readwrite'; startIn?: string }) => Promise<DirHandle>;

export type ArchiveStatus = 'unsupported' | 'off' | 'needs-permission' | 'on' | 'error';
export interface ArchiveState {
  status: ArchiveStatus;
  folder: string;
  lastWrite: number;
  error: string;
  /** 连续失败的次数 */
  fails: number;
  /** 存档里包含 API Key */
  keys: boolean;
}

const KEEP_BACKUPS = 30;
const DEBOUNCE_MS = 4000;
const RETRY_MS = [15_000, 60_000, 300_000];
const BACKUP_NAME = /^西语助手备份-\d{4}-\d{2}-\d{2}(-\d{4})?\.json$/;

const picker = (): Picker | null => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker || null;

let state: ArchiveState = { status: picker() ? 'off' : 'unsupported', folder: '', lastWrite: 0, error: '', fails: 0, keys: false };
let handle: DirHandle | null = null;
const subs = new Set<() => void>();
const set = (p: Partial<ArchiveState>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
export const archiveStore = { subscribe: (f: () => void) => (subs.add(f), () => subs.delete(f)), get: () => state };

// ------------------------------------------------------------------ 句柄存取（单独一个小库）

const db = () =>
  new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open('xiyu-archive', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const kv = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
  const d = await db();
  return new Promise<T>((res, rej) => {
    const req = fn(d.transaction('kv', mode).objectStore('kv'));
    req.onsuccess = () => res(req.result as T);
    req.onerror = () => rej(req.error);
  });
};

// ------------------------------------------------------------------ 生成内容

const pad = (n: number) => String(n).padStart(2, '0');
const day = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const month = (t: number) => day(t).slice(0, 7);
const dur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
};
const one = (s: string) => (s || '').replace(/\s+/g, ' ').trim();

const sessionMd = (s: Session) => {
  const d = new Date(s.t);
  const lines = [`## ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())} · ${one(s.title)}`, ''];
  const score = s.exam ? `${s.exam.score} / ${s.exam.max}` : `${s.right} / ${s.total}`;
  lines.push([one(s.subtitle), `成绩 ${score}`, `用时 ${dur(s.durationMs)}`].filter(Boolean).join('，'), '');
  const wrong = s.items.filter((it) => it.verdict === 'wrong' || it.verdict === 'accent');
  if (wrong.length) {
    lines.push(`做错 ${wrong.length} 题：`, '');
    for (const it of wrong) {
      const tag = it.tag ? `【${one(it.tag)}】` : '';
      const note = it.note ? `（${one(it.note)}）` : '';
      lines.push(`- ${tag}${one(it.prompt)}：作答 ${one(it.user) || '（未答）'}，正确 **${one(it.answer)}**${it.verdict === 'accent' ? '（只差重音）' : ''}${note}`);
    }
    lines.push('');
  } else if (s.items.length) lines.push('全部正确', '');
  return lines.join('\n');
};

const mistakesMd = () => {
  const cards = [...store.cards.values()].filter((c) => c.wrong > 0).sort((a, b) => b.wrong - a.wrong || b.lastWrong - a.lastWrong);
  const vocab = cards.filter((c) => c.kind === 'vocab');
  const verb = cards.filter((c) => c.kind === 'verb');
  const ai = [...store.aiMistakes.values()].sort((a, b) => b.count - a.count || b.lastWrong - a.lastWrong);
  const saved = [...store.saved.values()].sort((a, b) => b.t - a.t);
  const of = <K extends SavedItem['kind']>(k: K) => saved.filter((x): x is Extract<SavedItem, { kind: K }> => x.kind === k);
  const read = of('read');
  const listen = of('listen');
  const trans = of('trans');
  const tag = (wrong: number, starred?: boolean) => [wrong > 0 ? `错 ${wrong} 次` : '', starred ? '收藏' : ''].filter(Boolean).join('，');
  const L = [`# 错题本`, '', `更新于 ${day(Date.now())}，单词 ${vocab.length} 题、变位 ${verb.length} 题、语法 ${ai.length} 题、阅读 ${read.length} 题、听力 ${listen.length} 题、翻译 ${trans.length} 题`, ''];
  if (vocab.length) {
    L.push('## 单词', '');
    for (const c of vocab) {
      const m = c.meta as VocabCardMeta;
      L.push(`- **${one(m.es)}** ${one(m.cn)}：错 ${c.wrong} 次${c.lastInput ? `，上次作答 ${one(c.lastInput)}` : ''}`);
    }
    L.push('');
  }
  if (verb.length) {
    L.push('## 变位', '');
    for (const c of verb) {
      const m = c.meta as VerbCardMeta;
      const t = tenseById(m.typeId);
      const who = t?.nonFinite ? '' : ` · ${t?.pronouns[m.pIndex] || ''}`;
      L.push(`- **${one(m.verb)}** ${t?.fullLabel || m.typeId}${who}：错 ${c.wrong} 次${c.lastInput ? `，上次作答 ${one(c.lastInput)}` : ''}`);
    }
    L.push('');
  }
  if (ai.length) {
    L.push('## 语法', '');
    for (const x of ai) {
      let i = 0;
      const text = x.item.text.replace(/_{3,}/g, () => `【${x.item.gaps[i++]?.answer ?? ''}】`);
      L.push(`- ${one(text)}：${tag(x.count, x.starred)}${x.lastInput ? `，上次作答 ${one(x.lastInput)}` : ''}`);
    }
    L.push('');
  }
  const mc = (title: string, list: (SavedRead | SavedListen)[]) => {
    if (!list.length) return;
    L.push(`## ${title}`, '');
    for (const x of list) {
      const q = x.q;
      const ans = q.choices[q.answer] ?? '';
      const mine = q.user != null && !q.right ? `，上次选 ${one(q.choices[q.user] ?? '')}` : '';
      L.push(`- ${paperTag(x)} · ${one(q.stem || `第 ${q.no} 题`)}：答案 ${one(ans)}${mine}（${tag(x.wrong, x.starred)}）`);
      if (q.why) L.push(`  ${one(q.why)}`);
    }
    L.push('');
  };
  mc('阅读', read);
  mc('听力', listen);
  if (trans.length) {
    L.push('## 翻译', '');
    for (const x of trans) {
      L.push(`- ${paperTag(x)} · ${one(x.s.src)}（${x.grade ? `${x.grade.score} 分，` : ''}${tag(x.wrong, x.starred)}）`);
      if (x.answer) L.push(`  你写：${one(x.answer)}`);
      L.push(`  参考：${one(x.s.ref)}`);
    }
    L.push('');
  }
  if (!vocab.length && !verb.length && !ai.length && !saved.length) L.push('暂无错题', '');
  return L.join('\n');
};

// ------------------------------------------------------------------ 写文件

/** 已写过的内容（同样的内容不重写） */
const written = new Map<string, string>();
/** 月份 → 那个月的全部记录（文件里原有的 + 这次的） */
const records = new Map<string, Map<string, string>>();
/** 当天备份里现在有多少条 */
let inFile: { name: string; cards: number; logs: number } | null = null;

const put = async (dir: DirHandle, name: string, data: string | Uint8Array) => {
  const f = await dir.getFileHandle(name, { create: true });
  const w = await f.createWritable();
  await w.write(data);
  await w.close();
};
const writeFile = async (dir: DirHandle, name: string, text: string, key: string) => {
  if (written.get(key) === text) return;
  await put(dir, name, text);
  written.set(key, text);
};

const missing = (e: unknown) => (e as Error)?.name === 'NotFoundError';
/** 文件不存在返回 null；有但读不了（被占用）照常抛错，不当成没有 */
const readFile = async (dir: DirHandle, name: string): Promise<File | null> => {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
};
const subDir = async (dir: DirHandle, name: string): Promise<DirHandle | null> => {
  try {
    return await dir.getDirectoryHandle(name);
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
};

type Backup = ReturnType<typeof store.exportBackup>;
const parseBackup = (text: string): Backup | null => {
  try {
    const d = JSON.parse(text) as Backup;
    return d?.app === 'xiyu-assistant' && Array.isArray(d.cards) && Array.isArray(d.logs) ? d : null;
  } catch {
    return null;
  }
};

const writeBackup = async (root: DirHandle) => {
  // exportedAt 每次都变，比较时留空
  const backup = { ...store.exportBackup(state.keys), exportedAt: '' };
  const body = JSON.stringify(backup);
  if (written.get('backup') === body) return;
  const dir = await root.getDirectoryHandle('备份', { create: true });
  const now = new Date();
  const name = `西语助手备份-${day(now.getTime())}.json`;
  const cards = backup.cards.length;
  const logs = backup.logs.length;
  let old: string | null = null;
  if (inFile?.name !== name) {
    old = (await (await readFile(dir, name))?.text()) ?? null;
    const d = old === null ? null : parseBackup(old);
    inFile = { name, cards: old === null ? 0 : (d?.cards.length ?? Infinity), logs: old === null ? 0 : (d?.logs.length ?? Infinity) };
  }
  // 要写的比文件里的少，或者有记录没读出来：原来那份留着
  if (cards < inFile.cards || logs < inFile.logs || (old !== null && store.broken.length > 0)) {
    old ??= (await (await readFile(dir, name))?.text()) ?? null;
    if (old !== null) await put(dir, name.replace('.json', `-${pad(now.getHours())}${pad(now.getMinutes())}.json`), old);
  }
  await put(dir, name, body.replace('"exportedAt":""', `"exportedAt":"${now.toISOString()}"`));
  written.set('backup', body);
  inFile = { name, cards, logs };
  const names: string[] = [];
  for await (const n of dir.keys()) if (BACKUP_NAME.test(n)) names.push(n);
  names.sort();
  for (const n of names.slice(0, Math.max(0, names.length - KEEP_BACKUPS))) await dir.removeEntry(n).catch(() => {});
};

const writeRecords = async (root: DirHandle) => {
  const by = new Map<string, Session[]>();
  for (const s of store.sessions) {
    const m = month(s.t);
    if (!by.has(m)) by.set(m, []);
    by.get(m)!.push(s);
  }
  if (!by.size) return;
  const dir = await root.getDirectoryHandle('练习记录', { create: true });
  for (const [m, list] of by) {
    if (!records.has(m)) records.set(m, splitRecords((await (await readFile(dir, `${m}.md`))?.text()) ?? ''));
    const recs = records.get(m)!;
    for (const s of list) {
      const text = sessionMd(s);
      recs.set(text.split('\n', 1)[0], text);
    }
    await writeFile(dir, `${m}.md`, joinRecords(m, recs), `rec:${m}`);
  }
};

let running: Promise<void> | null = null;
let again = false;
let timer = 0;

// ------------------------------------------------------------------ 听力录音

/** 存档里保留录音的套数（和浏览器里保留的一样多） */
const AUDIO_SETS = 5;
let audioDone: Set<string> | null = null;

/** 录音写过就不再写（换文件夹、清过浏览器数据后会从头检查一遍） */
const writeBytes = async (dir: DirHandle, name: string, data: Uint8Array) => {
  if ((await readFile(dir, name))?.size) return;
  await put(dir, name, data);
};

/** 文件夹名：2026-11-04 1530 DELE B1（只做了部分题型时加上题号）。不用冒号，Windows 不认 */
const audioFolder = (s: Session) => {
  const d = new Date(s.t);
  const r = s.listen!;
  const partial = r.tasks.length < (TASKS[r.level]?.length ?? r.tasks.length);
  return `${day(s.t)} ${pad(d.getHours())}${pad(d.getMinutes())} DELE ${r.level}${partial ? ` ${r.tasks.map((t) => t.no).join('+')}` : ''}`;
};

const transcriptMd = (s: Session) => {
  const d = new Date(s.t);
  const r = s.listen!;
  const L = [`# DELE ${r.level} 听力 · ${day(s.t)} ${pad(d.getHours())}:${pad(d.getMinutes())}`, ''];
  for (const t of r.tasks) {
    L.push(`## ${t.no} ${t.name}`, '');
    t.segments.forEach((g, k) => {
      L.push(`### ${t.no}-${pad(k + 1)}`, '');
      for (const turn of g.turns) {
        L.push(`**${one(turn.s)}**：${one(turn.text)}  `);
        if (turn.zh) L.push(`*${one(turn.zh)}*`);
        L.push('');
      }
    });
  }
  return L.join('\n');
};

/** 最近几套听力：每套一个文件夹，每段一个音频文件 + 录音稿；写过的不再写 */
const writeAudio = async (root: DirHandle) => {
  if (!audioDone) audioDone = new Set((await kv<string[] | undefined>('readonly', (st) => st.get('audioDone')).catch(() => undefined)) || []);
  const sets = store.sessions.filter((s) => s.kind === 'listen' && s.listen).slice(0, AUDIO_SETS);
  for (const s of sets) {
    if (audioDone.has(s.id)) continue;
    const segs = s.listen!.tasks.flatMap((t) => t.segments.map((g, k) => ({ name: `${t.no}-${pad(k + 1)}`, id: g.id })));
    const clips = await Promise.all(segs.map((x) => loadClip(s.id, x.id).catch(() => undefined)));
    if (clips.some(Boolean)) {
      const parent = await root.getDirectoryHandle('听力录音', { create: true });
      const dir = await parent.getDirectoryHandle(audioFolder(s), { create: true });
      for (let i = 0; i < segs.length; i++) {
        const c = clips[i];
        if (!c) continue;
        const ogg = c.ogg || (c.wav ? await encodeOggOpus(c.wav).catch(() => null) : null);
        const data = ogg || c.wav;
        if (data) await writeBytes(dir, `${segs[i].name}.${ogg ? 'ogg' : 'wav'}`, data);
      }
      await writeFile(dir, '录音稿.md', transcriptMd(s), `tr:${s.id}`);
    }
    // 浏览器里的录音已经被清掉的旧卷子也记为写过，免得每次都去找
    audioDone.add(s.id);
    await kv('readwrite', (st) => st.put([...audioDone!].slice(-50), 'audioDone')).catch(() => {});
  }
};

/** 题库：按类型各一个 JSON；听力录音每段写一次 */
let bankAudioDone: Set<string> | null = null;
const writeBank = async (root: DirHandle) => {
  if (!bank.loaded || !bank.entries.size) return;
  const dir = await root.getDirectoryHandle('题库', { create: true });
  const all = [...bank.entries.values()];
  for (const f of BANK_FILES) {
    const list = all.filter((e) => f.kinds.includes(e.kind));
    if (!list.length) continue;
    const body = JSON.stringify(bankFile(f.kind, list), null, 1);
    // exportedAt 每次都变：比较时去掉
    const cmp = body.replace(/"exportedAt": "[^"]*"/, '');
    if (written.get(`bank:${f.name}`) === cmp) continue;
    await writeFile(dir, f.name, body, `bank-file:${f.name}`);
    written.set(`bank:${f.name}`, cmp);
  }
  if (!bankAudioDone) bankAudioDone = new Set((await kv<string[] | undefined>('readonly', (st) => st.get('bankAudioDone')).catch(() => undefined)) || []);
  let wrote = false;
  for (const e of [...bank.list('listen'), ...bank.list('final')]) {
    for (const seg of Object.keys(e.audio)) {
      const key = `${e.id}/${seg}`;
      if (bankAudioDone.has(key)) continue;
      const c = await bank.getClip(e.id, seg).catch(() => undefined);
      const data = c?.ogg || c?.wav;
      if (data) {
        const rec = await dir.getDirectoryHandle('录音', { create: true });
        const sub = await rec.getDirectoryHandle(audioDirOf(e.id), { create: true });
        await writeBytes(sub, `${seg}.${c!.ogg ? 'ogg' : 'wav'}`, data);
      }
      bankAudioDone.add(key);
      wrote = true;
    }
  }
  if (wrote) await kv('readwrite', (st) => st.put([...bankAudioDone!], 'bankAudioDone')).catch(() => {});
};

const writeAll = async () => {
  if (!handle) return;
  const root = handle;
  await writeBackup(root);
  await writeRecords(root);
  await writeFile(root, '错题本.md', mistakesMd(), 'mistakes');
  const settings = store.exportSettings(state.keys);
  const sBody = JSON.stringify({ ...settings, exportedAt: '' });
  if (written.get('settings') !== sBody) {
    await put(root, '设置.json', JSON.stringify(settings, null, 2));
    written.set('settings', sBody);
  }
  await writeAudio(root);
  await writeBank(root);
  set({ status: 'on', lastWrite: Date.now(), error: '', fails: 0 });
};

const active = () => state.status === 'on' || state.status === 'error';

/** 立刻写一次（并发时排队，只补写一次）。写进去了返回 true */
export const flushArchive = async (): Promise<boolean> => {
  if (!active()) return false;
  if (running) {
    again = true;
    await running;
    return state.status === 'on';
  }
  clearTimeout(timer);
  running = (async () => {
    try {
      do {
        again = false;
        await writeAll();
      } while (again);
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') set({ status: 'needs-permission' });
      else {
        // 网盘正占着文件、移动硬盘没插：隔一会儿再写
        const fails = state.fails + 1;
        set({ status: 'error', fails, error: name === 'NotFoundError' ? '找不到存档文件夹（已被移动或删除）' : `存档失败（${(e as Error)?.message || String(e)}）` });
        clearTimeout(timer);
        timer = window.setTimeout(() => void flushArchive(), RETRY_MS[Math.min(fails, RETRY_MS.length) - 1]);
      }
    } finally {
      running = null;
    }
  })();
  await running;
  return (state.status as ArchiveStatus) === 'on';
};

const idle = (fn: () => void) => (typeof requestIdleCallback === 'function' ? void requestIdleCallback(fn, { timeout: 5000 }) : fn());
const schedule = () => {
  // 正在等重试的不提前，免得每答一题都失败一次
  if (state.status !== 'on') return;
  clearTimeout(timer);
  timer = window.setTimeout(() => idle(() => void flushArchive()), DEBOUNCE_MS);
};

let wired = false;
const wire = () => {
  if (wired) return;
  wired = true;
  store.subscribe(schedule);
  bank.subscribe(schedule);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(timer);
      void flushArchive();
    }
  });
};

const activate = (h: DirHandle) => {
  handle = h;
  written.clear();
  records.clear();
  inFile = null;
  set({ status: 'on', folder: h.name, error: '', fails: 0 });
  wire();
  void flushArchive();
};

// ------------------------------------------------------------------ 对外

/** 存档里要不要带 API Key（记在存档自己的小库里） */
export const setArchiveKeys = async (on: boolean) => {
  await kv('readwrite', (st) => st.put(on, 'keys')).catch(() => {});
  set({ keys: on });
  written.delete('backup');
  written.delete('settings');
  void flushArchive();
};

/** 启动时调用：有存过的文件夹且仍有授权就接着自动存档 */
export const initArchive = async () => {
  if (!picker()) return;
  try {
    const keys = await kv<boolean | undefined>('readonly', (s) => s.get('keys')).catch(() => false);
    if (keys) set({ keys: true });
    const h = await kv<DirHandle | undefined>('readonly', (s) => s.get('dir'));
    if (!h) return;
    handle = h;
    const p = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
    if (p === 'granted') activate(h);
    else set({ status: 'needs-permission', folder: h.name });
  } catch {
    /* 没有存档设置 */
  }
};

export interface FoundBackup {
  /** 备份日期 YYYY-MM-DD */
  date: string;
  cards: number;
  logs: number;
}

/** 文件夹里的备份有没有本机没有的记录（换电脑、清过浏览器数据后重新选回来）。看最近 3 份，取缺得最多的 */
const findBackup = async (root: DirHandle): Promise<(FoundBackup & { data: Backup }) | null> => {
  const dir = await subDir(root, '备份');
  if (!dir) return null;
  const names: string[] = [];
  for await (const n of dir.keys()) if (BACKUP_NAME.test(n)) names.push(n);
  const have = new Set(store.logs.map((l) => `${l.t}:${l.id}`));
  let best: (FoundBackup & { data: Backup }) | null = null;
  let most = 0;
  for (const n of names.sort().slice(-3)) {
    const data = parseBackup((await (await readFile(dir, n))?.text()) ?? '');
    if (!data) continue;
    const lack = data.cards.filter((c) => !store.cards.has(c?.id)).length + data.logs.filter((l) => !have.has(`${l?.t}:${l?.id}`)).length;
    if (lack < most || !lack) continue;
    most = lack;
    best = { date: n.slice(7, 17), cards: data.cards.length, logs: data.logs.length, data };
  }
  return best;
};

/** 存档里的“题库”文件夹（连录音）导回来 */
const restoreBank = async (root: DirHandle): Promise<string> => {
  const dir = await subDir(root, '题库');
  if (!dir) return '';
  const files: File[] = [];
  const add = async (d: DirHandle, path: string, depth: number) => {
    for await (const n of d.keys()) {
      if (/\.(json|ogg|wav)$/i.test(n)) {
        const f = await readFile(d, n);
        if (f) files.push(Object.defineProperty(f, 'webkitRelativePath', { value: `${path}/${n}` }));
      } else if (depth) {
        const sub = await subDir(d, n).catch(() => null);
        if (sub) await add(sub, `${path}/${n}`, depth - 1);
      }
    }
  };
  await add(dir, '题库', 2);
  if (!files.length) return '';
  await bank.load();
  return importBankFiles(files);
};

/**
 * 选文件夹（要在点击里调用）。文件夹里有本机没有的记录时先问要不要恢复（ask），回答之前什么也不写。
 * 没选返回 null，用不了就抛错；否则返回给用户看的一句话
 */
export const pickArchiveFolder = async (ask: (b: FoundBackup) => Promise<boolean>): Promise<string | null> => {
  const pick = picker();
  if (!pick) return null;
  try {
    const h = await pick({ id: 'xiyu-archive', mode: 'readwrite', startIn: 'documents' });
    clearTimeout(timer);
    if (running) await running;
    const found = await findBackup(h);
    let msg = '已开启自动存档';
    if (found && (await ask(found))) {
      const done = store.importData(found.data);
      const fromBank = await restoreBank(h).catch(() => '');
      await bank.load().then(() => bank.backfill());
      msg = [done, fromBank && `题库${fromBank}`].filter(Boolean).join('；');
    }
    // 换了文件夹：录音从头检查一遍，缺的补写
    audioDone = new Set();
    bankAudioDone = new Set();
    await kv('readwrite', (s) => s.delete('audioDone')).catch(() => {});
    await kv('readwrite', (s) => s.delete('bankAudioDone')).catch(() => {});
    // 存不进去（极少数情况）也照常存档，只是下次打开要重新选
    await kv('readwrite', (s) => s.put(h, 'dir')).catch(() => {});
    activate(h);
    return msg;
  } catch (e) {
    schedule();
    if ((e as Error)?.name === 'AbortError') return null;
    throw e;
  }
};

/** 浏览器收回授权后，点一下重新授权 */
export const resumeArchive = async (): Promise<boolean> => {
  if (!handle) return false;
  const p = (await handle.requestPermission?.({ mode: 'readwrite' }).catch(() => 'denied' as Perm)) ?? 'granted';
  if (p !== 'granted') return false;
  activate(handle);
  return true;
};

export const stopArchive = async () => {
  clearTimeout(timer);
  handle = null;
  written.clear();
  records.clear();
  await kv('readwrite', (s) => s.delete('dir')).catch(() => {});
  set({ status: picker() ? 'off' : 'unsupported', folder: '', lastWrite: 0, error: '', fails: 0 });
};
