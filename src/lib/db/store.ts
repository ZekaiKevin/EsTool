// 全局数据仓库：启动时把 IndexedDB 整库读进内存，界面同步读取，写入异步合并落盘。
import { openDb, readAll, readKv, WriteQueue, type StoreName } from './idb';
import { clearStorage, reportStorage, storageReason } from './health';
import { checker, isSaved, twoLevel } from './validate';
import { migrateLegacy, snapshotLocalStorage, isLegacyArchive, type MigrationResult } from './migrate';
import { DEFAULT_GRAMMAR_PREFS, FORMATS, LEGACY_TOPIC_TO_SKILL, MAX_ITEMS, SKILL_IDS, fingerprintOf, type Format, type GrammarPrefs, type Item } from '../ai/model';
import { legacyToItem } from '../ai/item';
import { initUsage } from '../ai/usage';
import { sourceOf } from '../bank/model';
import { CardState, dayKey, newSrs, review, Rating, startOfDay, type SrsState } from '../srs/fsrs';
import { getVocabCategory, type Word, type VocabData } from '../spanish/vocab';
import { type VerbObj, type TenseId } from '../spanish/verbs';
import { toVerbs, toVocab } from '../spanish/library';
import { matchLibrary, readExamplesFile, type Example, type ExampleMap } from '../spanish/examples';
import { buildHeadIndex, sharedExamples, type HeadIndex } from '../spanish/sharedExamples';
import { readConfuseFile, type ConfuseEntry, type ConfuseMap } from '../spanish/confusables';
import type { LibraryV2 } from '../spanish/libraryV2';
import { idMapsOf, upgradeCard, upgradeLibrary, upgradeLog } from './libraryUpgrade';
import TEXTBOOK3 from '../../data/textbook3.json';
import TEXTBOOK3_LEGACY from '../../data/textbook3.legacy.json';
import type { AiFlag, AiMistake, BankEntry, SavedItem, Card, DeepPartial, LegacyAiMistake, LegacyGrammarPrefs, Library, LogEntry, Session, Settings, Verdict, VocabCardMeta, VerbCardMeta } from './types';

export const BUILTIN_LIBRARY: Library = {
  id: 'default',
  name: '默认词库（第二册）',
  data: TEXTBOOK3 as LibraryV2,
  legacyIds: TEXTBOOK3_LEGACY as Record<string, string>,
  createdAt: 0,
  builtin: true,
};

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  sound: true,
  autoSpeak: true,
  voice: '',
  accentDoubleTap: false,
  choiceJudge: 'pick',
  currentLibraryId: 'default',
  newPerDay: 10,
  ai: { baseUrl: '', protocol: 'openai', model: '', apiKey: '', rememberKey: false, authHeader: 'x-api-key' },
  tts: { apiKey: '', model: 'gemini-3.8-flash-tts', baseUrl: '', rememberKey: false, via: 'ai', format: 'auto', detected: '' },
  listen: { level: 'B1', mode: 'exam', accent: 'mix', scope: 'all', pick: {} },
  read: { paper: 'B1', mode: 'exam', scope: 'all', pick: {} },
  translate: { dir: 'zh-es', level: 4, topics: [], count: 10 },
  grammar: DEFAULT_GRAMMAR_PREFS,
  vocab: {
    scope: 'lessons',
    lessonFrom: 1,
    lessonTo: 1,
    direction: 'cn_to_es',
    mode: 'type',
    count: 20,
    pos: { verb: true, noun: true, adj: true, adv: true, phrase: true, other: true },
    weighted: true,
    extraLibraryId: '',
    multiLib: false,
    libIds: [],
    ranges: {},
  },
  verb: {
    scope: 'mixed',
    tenses: {
      indicative: true,
      preterite: true,
      imperfect: true,
      futureImperfect: true,
      imperative: true,
      subjunctive: true,
      gerund: true,
      participle: true,
      conditional: false,
      subjImperfect: false,
      subjFuture: false,
      perfect: false,
      pluperfect: false,
      futurePerfect: false,
      conditionalPerfect: false,
      pastAnterior: false,
      subjPerfect: false,
      subjPluperfect: false,
      imperativeNeg: false,
    },
    count: 20,
    weighted: true,
    libraryIds: [],
  },
};

const SESSION_KEY_NAME = 'xiyu_ai_key';
const SESSION_TTS_KEY = 'xiyu_tts_key';
export const MAX_SESSIONS = 60;
/** 每个词最多记几种“算我对”的写法 */
const MAX_OK = 8;

export interface ParsedLibrary {
  lib: Library;
  vocab: VocabData;
  words: Word[];
  verbs: VerbObj[];
  lessons: number[];
}

const deepMerge = <T>(base: T, patch: unknown): T => {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return (patch === undefined ? base : (patch as T));
  if (!base || typeof base !== 'object' || Array.isArray(base)) return patch as T;
  const out = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge((base as Record<string, unknown>)[k], v) : v === undefined ? out[k] : v;
  }
  return out as T;
};

const isPlain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** 导入的设置：类型和现有设置对不上的丢掉。题量可以在数字和 'all' 之间换 */
const sameShape = (base: unknown, patch: unknown): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (!isPlain(patch)) return out;
  for (const [k, v] of Object.entries(patch)) {
    const b = isPlain(base) ? base[k] : undefined;
    if (b === undefined) out[k] = v;
    else if (isPlain(b)) {
      if (isPlain(v)) out[k] = sameShape(b, v);
    } else if (Array.isArray(b) ? Array.isArray(v) : typeof b === typeof v || (b === 'all' && typeof v === 'number') || (v === 'all' && typeof b === 'number')) out[k] = v;
  }
  return out;
};

const clampInt = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
const KNOWN_SKILLS = new Set<string>(SKILL_IDS);

/**
 * 语法偏好迁移：新版结构原样校验；旧版（preset / topicConfigs / examType…）转换成新版。
 * 旧考点按 LEGACY_TOPIC_TO_SKILL 映射；“动词语境变位”或旧预设 verbDrill 会打开“篇章”题型。
 */
export const migrateGrammarPrefs = (raw: unknown): GrammarPrefs => {
  const d = DEFAULT_GRAMMAR_PREFS;
  if (!raw || typeof raw !== 'object') return { ...d, skills: [...d.skills], formats: [...d.formats], examCount: { ...d.examCount } };
  const r = raw as Partial<GrammarPrefs> & LegacyGrammarPrefs;
  if (Array.isArray(r.skills) || Array.isArray(r.formats) || r.scope) {
    const skills = (Array.isArray(r.skills) ? r.skills : d.skills).filter((x) => KNOWN_SKILLS.has(x));
    const formats = (Array.isArray(r.formats) ? r.formats : d.formats).filter((f): f is Format => FORMATS.includes(f as Format));
    const ec = (r.examCount && typeof r.examCount === 'object' ? r.examCount : {}) as Partial<GrammarPrefs['examCount']>;
    return {
      mode: r.mode === 'practice' || r.mode === 'final' ? r.mode : 'exam',
      finalSet: clampInt(r.finalSet, 0, 99, 0),
      paper: Number(r.paper) === 8 ? 8 : 4,
      scope: r.scope === 'EEE8' || r.scope === 'ALL' ? 'EEE8' : 'EEE4',
      skills: skills.length ? [...new Set(skills)] : [...d.skills],
      formats: formats.length ? [...new Set(formats)] : [...d.formats],
      count: clampInt(r.count, 5, MAX_ITEMS, d.count),
      examCount: { 4: clampInt(ec[4], 5, MAX_ITEMS, d.examCount[4]), 8: clampInt(ec[8], 5, MAX_ITEMS, d.examCount[8]) },
      verify: r.verify !== false,
      verifyModel: typeof r.verifyModel === 'string' ? r.verifyModel.trim().slice(0, 120) : '',
      brainstorm: r.brainstorm === true,
      passageSource: r.passageSource === 'corpus' ? 'corpus' : 'ai',
      ...(r.src ? { src: sourceOf(r.src) } : {}),
    };
  }
  // 旧版结构
  const enabled = Object.entries(r.topicConfigs || {}).filter(([, c]) => c && c.enabled);
  const skills = [...new Set(enabled.map(([t]) => LEGACY_TOPIC_TO_SKILL[t]).filter(Boolean))] as string[];
  const formats = new Set<Format>();
  for (const [t, c] of enabled) {
    if (t === '动词语境变位') formats.add('cloze');
    else if (c.type === 'choice') formats.add('choice');
    else if (c.type === 'fill') formats.add('fill');
    else {
      formats.add('choice');
      formats.add('fill');
    }
  }
  if (r.preset === 'verbDrill') formats.add('cloze');
  const total = enabled.reduce((n, [, c]) => n + (Number(c.count) || 0), 0);
  const exam = clampInt(r.examCount, 5, MAX_ITEMS, d.examCount[4]);
  return {
    mode: 'exam',
    paper: r.preset === 'EEE8' ? 8 : 4,
    scope: r.preset === 'EEE8' ? 'EEE8' : 'EEE4',
    skills: skills.length ? skills : [...d.skills],
    formats: formats.size ? [...formats] : [...d.formats],
    count: total ? clampInt(total, 5, MAX_ITEMS, d.count) : d.count,
    examCount: { 4: exam, 8: exam },
    verify: true,
    brainstorm: false,
    verifyModel: '',
    passageSource: 'ai',
  };
};

/** 语法错题：新版原样返回；旧版（{ q: AiQuestion, topic }）转换成统一题目格式，转不了返回 null。 */
export const toAiMistake = (raw: unknown): AiMistake | null => {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<AiMistake> & Partial<LegacyAiMistake>;
  if (m.item && typeof m.item === 'object' && m.item.id && typeof m.item.text === 'string' && Array.isArray(m.item.gaps)) {
    const out: AiMistake = { id: m.item.id, skill: m.item.skill, item: m.item, count: m.starred ? Math.max(0, Number(m.count) || 0) : Math.max(1, Number(m.count) || 1), lastWrong: Number(m.lastWrong) || 0, lastInput: m.lastInput };
    if (m.starred) out.starred = true;
    if (m.last) out.last = m.last;
    return out;
  }
  if (!m.q) return null;
  const item = legacyToItem(m.q);
  if (!item) return null;
  return { id: item.id, skill: item.skill, item, count: Math.max(1, Number(m.count) || 1), lastWrong: Number(m.lastWrong) || 0, lastInput: m.lastInput };
};

/** 防抄袭比较用的“最近做过的题”：只存题干，最多这么多条 */
const SEEN_MAX = 300;
/** 出题调度用的指纹历史条数 */
const HISTORY_MAX = 200;

export const vocabCardId = (libId: string, entryId: string) => `v::${libId}::${entryId}`;
export const verbCardId = (libId: string, verb: string, typeId: string, pIndex: number) => `c::${libId}::${verb}::${typeId}::${pIndex}`;

export class AppStore {
  ready = false;
  persistent = false;
  version = 0;
  migration: { at: number; stats: MigrationResult['stats'] } | null = null;
  settings: Settings = DEFAULT_SETTINGS;
  /** 最近一次改设置的时间（导入备份时看哪边新） */
  private settingsAt = 0;
  libraries: Library[] = [BUILTIN_LIBRARY];
  cards = new Map<string, Card>();
  aiMistakes = new Map<string, AiMistake>();
  /** 本地题库：审过但还没做的题 */
  bank = new Map<string, BankEntry>();
  /** “这题有问题”的标记（id → 标记）：这些题不再从题库出 */
  aiFlags = new Map<string, AiFlag>();
  /** 阅读 / 听力 / 翻译的错题和收藏 */
  saved = new Map<string, SavedItem>();
  /** 单词例句：词库 id → 词 id → 例句 */
  examples = new Map<string, ExampleMap>();
  confusables = new Map<string, ConfuseMap>();
  /** 最近做过的 AI 题题干（新的在后），防抄袭比较用 */
  aiSeen: string[] = [];
  logs: LogEntry[] = [];
  /** 最近 60 组 */
  sessions: Session[] = [];
  /** 练过的日子（2026-12-23）：练习记录只留最近 60 组，更早哪天练过记在这里 */
  days = new Set<string>();
  /** 读不出本机数据的原因。这时停在提示页，什么也不写 */
  loadError = '';
  /** 读不出数据、用户选了临时使用：只在内存里，不写库也不写存档 */
  temporary = false;
  /** 载入时读不出来、跳过的记录 */
  broken: [StoreName, IDBValidKey][] = [];

  private listeners = new Set<() => void>();
  private queue = new WriteQueue(null);
  private parsed = new Map<string, { data: LibraryV2; value: ParsedLibrary }>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = () => this.version;

  private emit() {
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  async init() {
    try {
      const db = await openDb(false, () => {
        this.loadError = '另一个标签页正在使用旧版本，请先关闭';
        this.emit();
      });
      this.loadError = '';
      if (db) await this.load(db);
      else await this.firstRun();
      this.persistent = !!db;
    } catch (e) {
      // 内存里是空的，接着用会盖掉库里原来的数据：停在提示页
      this.queue = new WriteQueue(null);
      this.loadError = storageReason(e);
      this.emit();
      return;
    }
    this.start();
  }

  /** 读不出数据时先凑合用：只在内存里，关掉就没了 */
  useTemporary() {
    this.temporary = true;
    this.loadError = '';
    this.start();
  }

  private start() {
    try {
      const key = sessionStorage.getItem(SESSION_KEY_NAME);
      if (key && !this.settings.ai.apiKey) this.settings = deepMerge(this.settings, { ai: { apiKey: key } });
      const ttsKey = sessionStorage.getItem(SESSION_TTS_KEY);
      if (ttsKey && !this.settings.tts.apiKey) this.settings = deepMerge(this.settings, { tts: { apiKey: ttsKey } });
    } catch {
      /* ignore */
    }
    this.fixCurrentLibrary();
    this.ready = true;
    // 申请持久化存储，降低浏览器清理数据的概率
    try {
      void navigator.storage?.persist?.();
    } catch {
      /* ignore */
    }
    this.emit();
  }

  private fixCurrentLibrary() {
    if (!this.libraries.some((l) => l.id === this.settings.currentLibraryId)) this.settings = { ...this.settings, currentLibraryId: 'default' };
  }

  private async load(db: IDBDatabase) {
    const [kvs, libs, cards, ai, logs, sessions, bank, flags, saved] = await Promise.all([
      readKv(db),
      readAll<Library>(db, 'libraries'),
      readAll<Card>(db, 'cards'),
      readAll<AiMistake | LegacyAiMistake>(db, 'aiMistakes'),
      readAll<LogEntry>(db, 'logs'),
      readAll<Session>(db, 'sessions'),
      readAll<BankEntry>(db, 'aiBank'),
      readAll<AiFlag>(db, 'aiFlags'),
      readAll<SavedItem>(db, 'saved'),
    ]);
    const kv = kvs.value;
    const bad: [StoreName, IDBValidKey[]][] = [
      ['kv', kvs.bad],
      ['libraries', libs.bad],
      ['cards', cards.bad],
      ['aiMistakes', ai.bad],
      ['logs', logs.bad],
      ['sessions', sessions.bad],
      ['aiBank', bank.bad],
      ['aiFlags', flags.bad],
      ['saved', saved.bad],
    ];
    this.broken = bad.flatMap(([name, keys]) => keys.map((k): [StoreName, IDBValidKey] => [name, k]));
    // 全部读完才接上写入
    this.queue = this.queueFor(db);
    saved.value.forEach((x) => isSaved(x) && this.saved.set(x.id, x));
    this.settings = this.withGrammarMigrated(kv.settings);
    this.settingsAt = Number(kv.settingsAt) || 0;
    this.migration = (kv.migration as AppStore['migration']) || null;
    this.libraries = [BUILTIN_LIBRARY, ...libs.value.sort((a, b) => a.createdAt - b.createdAt)];
    cards.value.forEach((c) => this.cards.set(c.id, c));
    this.loadAiMistakes(ai.value);
    flags.value.forEach((f) => f?.id && this.aiFlags.set(f.id, f));
    bank.value.forEach((b) => b?.item && !this.aiFlags.has(b.id) && this.bank.set(b.id, b));
    for (const [lib, m] of twoLevel<Example[]>(kv.examples)) this.examples.set(lib, m);
    for (const [lib, m] of twoLevel<ConfuseEntry>(kv.confusables)) this.confusables.set(lib, m);
    this.aiSeen = Array.isArray(kv.aiSeen) ? (kv.aiSeen as unknown[]).filter((x): x is string => typeof x === 'string').slice(-SEEN_MAX) : [];
    this.logs = logs.value.sort((a, b) => a.t - b.t);
    this.sessions = sessions.value.sort((a, b) => b.t - a.t);
    this.addDays([...(Array.isArray(kv.days) ? kv.days : []), ...this.sessions.map((s) => dayKey(s.t))], Array.isArray(kv.days) ? kv.days.length : 0);
    initUsage(kv.usage, (days) => this.queue.put('kv', days, 'usage'));
    if (!kv.initialized) await this.firstRun();
    this.upgradeLibraries();
    // 以前删词库不删卡片，留下一批练不到的错题
    if (!this.broken.length) this.retireMissing();
  }

  /** 把读不出来的记录删掉（留着的话每次打开都要逐条重读） */
  dropBroken() {
    for (const [name, key] of this.broken) this.queue.delete(name, key);
    this.broken = [];
    this.emit();
  }

  private queueFor(db: IDBDatabase) {
    const queue = new WriteQueue(db, {
      onError: (e) => reportStorage('main', `保存失败（${storageReason(e)}）`),
      onRecover: () => clearStorage('main'),
      onSkip: (name, _v, e) => console.warn(`有一条记录存不进去，已跳过：${name}`, e),
      reopen: async () => {
        const next = await openDb(true);
        if (!next) return null;
        watch(next);
        // 站点数据被清掉过：库是空的，内存里还有，整份写回去
        if (!(await readKv(next)).value.initialized) this.rewriteAll();
        return next;
      },
    });
    const watch = (d: IDBDatabase) => {
      d.onclose = () => queue.disconnected();
      d.onversionchange = () => {
        d.close();
        queue.disconnected();
      };
    };
    watch(db);
    return queue;
  }

  /** 把内存里的全部数据重新写一遍 */
  private rewriteAll() {
    const q = this.queue;
    const all: [StoreName, Iterable<unknown>][] = [
      ['libraries', this.libraries.filter((l) => !l.builtin)],
      ['cards', this.cards.values()],
      ['aiMistakes', this.aiMistakes.values()],
      ['sessions', this.sessions],
      ['aiFlags', this.aiFlags.values()],
      ['saved', this.saved.values()],
    ];
    for (const [name, list] of all) {
      q.clear(name);
      for (const x of list) q.put(name, x);
    }
    q.clear('logs');
    this.logs.forEach((l) => q.add('logs', l));
    this.saveSettings();
    this.saveExamples();
    this.saveConfusables();
    q.put('kv', this.aiSeen, 'aiSeen');
    q.put('kv', [...this.days], 'days');
    if (this.migration) q.put('kv', this.migration, 'migration');
    q.put('kv', true, 'initialized');
  }

  /**
   * 词库换成 v2 格式：旧格式的词库转一次存回去，卡片和作答日志里的旧编号换成新 id。
   * 已经升级过的数据什么也不做。
   */
  private upgradeLibraries() {
    this.libraries = this.libraries.map((l) => {
      if (l.data) return l;
      const next = upgradeLibrary(l);
      this.queue.put('libraries', next);
      return next;
    });
    const maps = idMapsOf(this.libraries);
    for (const c of [...this.cards.values()]) {
      const next = upgradeCard(c, maps);
      if (next === c) continue;
      this.cards.delete(c.id);
      this.queue.delete('cards', c.id);
      const prev = this.cards.get(next.id);
      if (!prev || (next.srs?.last || 0) > (prev.srs?.last || 0)) this.putCard(next);
    }
    let changed = false;
    this.logs = this.logs.map((l) => {
      const next = upgradeLog(l, maps);
      if (next !== l) changed = true;
      return next;
    });
    if (changed) {
      this.queue.clear('logs');
      for (const l of this.logs) this.queue.add('logs', l);
    }
  }

  /** 第一次打开新版：如果浏览器里有旧版数据，自动迁移过来。 */
  private async firstRun() {
    const snapshot = snapshotLocalStorage();
    if (Object.keys(snapshot).length > 0) {
      const result = migrateLegacy(snapshot, BUILTIN_LIBRARY, this.libraries.filter((l) => !l.builtin));
      this.applyMigration(result);
    }
    this.queue.put('kv', true, 'initialized');
  }

  private applyMigration(result: MigrationResult) {
    result.libraries.forEach((l) => {
      this.libraries.push(l);
      this.queue.put('libraries', l);
    });
    result.cards.forEach((c) => {
      const prev = this.cards.get(c.id);
      const merged = prev ? { ...prev, wrong: Math.max(prev.wrong, c.wrong), lastWrong: Math.max(prev.lastWrong, c.lastWrong) } : c;
      this.cards.set(c.id, merged);
      this.queue.put('cards', merged);
    });
    result.aiMistakes.forEach((raw) => {
      const m = toAiMistake(raw);
      if (!m) return;
      const prev = this.aiMistakes.get(m.id);
      const merged = prev ? { ...prev, count: Math.max(prev.count, m.count), lastWrong: Math.max(prev.lastWrong, m.lastWrong) } : m;
      this.aiMistakes.set(m.id, merged);
      this.queue.put('aiMistakes', merged);
    });
    if (Object.keys(result.settings).length) {
      const { grammar, ...rest } = result.settings;
      this.settings = deepMerge(this.settings, rest);
      if (grammar) this.settings = { ...this.settings, grammar: migrateGrammarPrefs(grammar) };
      this.saveSettings();
    }
    if (result.sessionApiKey && !this.settings.ai.apiKey) {
      this.settings = deepMerge(this.settings, { ai: { apiKey: result.sessionApiKey } });
      try {
        sessionStorage.setItem(SESSION_KEY_NAME, result.sessionApiKey);
      } catch {
        /* ignore */
      }
    }
    const total = result.stats.libraries + result.stats.vocabMistakes + result.stats.verbMistakes + result.stats.aiMistakes;
    if (total > 0 || Object.keys(result.settings).length) {
      this.migration = { at: Date.now(), stats: result.stats };
      this.queue.put('kv', this.migration, 'migration');
    }
  }

  /** 读入设置时把语法偏好转换成新版结构（deepMerge 之前做，避免新旧字段混在一起） */
  private withGrammarMigrated(saved: unknown): Settings {
    const raw = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
    const grammar = migrateGrammarPrefs(raw.grammar);
    return { ...deepMerge(DEFAULT_SETTINGS, { ...raw, grammar: undefined }), grammar };
  }

  /** 读入语法错题：旧版记录转换后按新 id 重写，转不了的删掉 */
  private loadAiMistakes(list: unknown[]) {
    for (const raw of list) {
      const oldId = (raw as { id?: string })?.id;
      const m = toAiMistake(raw);
      if (!m) {
        if (oldId) this.queue.delete('aiMistakes', oldId);
        continue;
      }
      const prev = this.aiMistakes.get(m.id);
      const merged = prev ? { ...m, count: Math.max(prev.count, m.count), lastWrong: Math.max(prev.lastWrong, m.lastWrong) } : m;
      this.aiMistakes.set(m.id, merged);
      const isLegacy = !(raw as AiMistake).item;
      if (oldId && oldId !== m.id) this.queue.delete('aiMistakes', oldId);
      if (isLegacy || oldId !== m.id) this.queue.put('aiMistakes', merged);
    }
  }

  // ------------------------------------------------------------------ 设置

  private saveSettings(at = this.settingsAt) {
    if (at !== this.settingsAt) this.queue.put('kv', (this.settingsAt = at), 'settingsAt');
    const { apiKey, rememberKey } = this.settings.ai;
    const tts = this.settings.tts;
    let toSave = rememberKey ? this.settings : deepMerge(this.settings, { ai: { apiKey: '' } });
    if (!tts.rememberKey) toSave = deepMerge(toSave, { tts: { apiKey: '' } });
    this.queue.put('kv', toSave, 'settings');
    try {
      if (!rememberKey && apiKey) sessionStorage.setItem(SESSION_KEY_NAME, apiKey);
      else sessionStorage.removeItem(SESSION_KEY_NAME);
      if (!tts.rememberKey && tts.apiKey) sessionStorage.setItem(SESSION_TTS_KEY, tts.apiKey);
      else sessionStorage.removeItem(SESSION_TTS_KEY);
    } catch {
      /* ignore */
    }
  }

  updateSettings(patch: DeepPartial<Settings> | ((s: Settings) => DeepPartial<Settings>)) {
    const p = typeof patch === 'function' ? patch(this.settings) : patch;
    this.settings = deepMerge(this.settings, p);
    this.saveSettings(Date.now());
    this.emit();
  }

  /** 整体替换某一块设置（用于需要删除键的场景，例如 topicConfigs）。 */
  replaceSettings<K extends keyof Settings>(key: K, value: Settings[K]) {
    this.settings = { ...this.settings, [key]: value };
    this.saveSettings(Date.now());
    this.emit();
  }

  // ------------------------------------------------------------------ 词库

  get currentLibrary(): Library {
    return this.libraries.find((l) => l.id === this.settings.currentLibraryId) || this.libraries[0];
  }

  parsedLibrary(lib: Library): ParsedLibrary {
    const data = upgradeLibrary(lib).data;
    const hit = this.parsed.get(lib.id);
    if (hit && hit.data === data && hit.value.lib.name === lib.name) return hit.value;
    let vocab: VocabData = {};
    let verbs: VerbObj[] = [];
    try {
      verbs = toVerbs(data);
      vocab = toVocab(data);
    } catch (e) {
      // 内容坏了的词库当成空的：别的页面照常用，在词库页可以删掉
      console.warn(`词库读取失败：${lib.name}`, e);
    }
    const value: ParsedLibrary = {
      lib,
      vocab,
      words: Object.values(vocab).flat(),
      verbs,
      lessons: Object.keys(vocab).map(Number).sort((a, b) => a - b),
    };
    this.parsed.set(lib.id, { data, value });
    return value;
  }

  addLibrary(name: string, data: LibraryV2): Library {
    const lib: Library = { id: `lib_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, name: name || data.name || '未命名词库', data, createdAt: Date.now() };
    this.libraries = [...this.libraries, lib];
    this.queue.put('libraries', lib);
    this.updateSettings({ currentLibraryId: lib.id });
    return lib;
  }

  renameLibrary(id: string, name: string) {
    this.libraries = this.libraries.map((l) => (l.id === id && !l.builtin ? { ...l, name } : l));
    const lib = this.libraries.find((l) => l.id === id);
    if (lib && !lib.builtin) this.queue.put('libraries', lib);
    this.emit();
  }

  /** 用新文件更新一套词库：词库 id 不变，相同词 id 的学习进度照留 */
  updateLibrary(id: string, data: LibraryV2) {
    const old = this.libraries.find((l) => l.id === id);
    if (!old || old.builtin) return;
    const lib: Library = { ...old, data };
    this.libraries = this.libraries.map((l) => (l.id === id ? lib : l));
    this.queue.put('libraries', lib);
    this.heads = null;
    this.retireMissing();
    this.updateSettings({ currentLibraryId: id });
  }

  /** 词库里已经没有的词：移出错题本（复习进度留着），不然练不到也清不掉 */
  private retireMissing() {
    const words = new Map<string, Set<string>>();
    const verbs = new Set(this.libraries.flatMap((l) => this.parsedLibrary(l).verbs.map((v) => v.verb)));
    for (const l of this.libraries) words.set(l.id, new Set(this.parsedLibrary(l).words.map((w) => vocabCardId(l.id, w.entryId))));
    for (const c of [...this.cards.values()]) {
      if (c.wrong <= 0) continue;
      const found = c.kind === 'vocab' ? words.get(c.libId)?.has(c.id) : verbs.has((c.meta as VerbCardMeta).verb);
      if (!found) this.putCard({ ...c, wrong: 0 });
    }
  }

  /** 新旧两版词库的差别（更新前给用户看） */
  libraryDiff(id: string, data: LibraryV2) {
    const ids = (d: LibraryV2) => new Set(d.lessons.flatMap((l) => l.words.map((w) => w.id)));
    const lib = this.libraries.find((l) => l.id === id);
    const before = lib ? ids(upgradeLibrary(lib).data) : new Set<string>();
    const after = ids(data);
    const same = [...after].filter((x) => before.has(x)).length;
    return { same, added: after.size - same, removed: before.size - same };
  }

  /** 删词库：它的卡片（复习进度、错题）一起删；作答日志留着算统计 */
  deleteLibrary(id: string) {
    const lib = this.libraries.find((l) => l.id === id);
    if (!lib || lib.builtin) return;
    this.libraries = this.libraries.filter((l) => l.id !== id);
    this.queue.delete('libraries', id);
    for (const c of [...this.cards.values()]) {
      if (c.libId !== id) continue;
      this.cards.delete(c.id);
      this.queue.delete('cards', c.id);
    }
    if (this.examples.delete(id)) this.saveExamples();
    if (this.confusables.delete(id)) this.saveConfusables();
    if (this.settings.currentLibraryId === id) this.updateSettings({ currentLibraryId: 'default' });
    else this.emit();
  }

  // ------------------------------------------------------------------ 例句

  examplesFor(libId: string, wordId: string): Example[] | undefined {
    return this.examples.get(libId)?.[wordId];
  }

  private heads: { key: string; index: HeadIndex } | null = null;

  /** 练习时用的例句：这个词自己的，加上别的词库（和同一本别处）里同词同义的 */
  practiceExamples(libId: string, w: Word): Example[] {
    const libs = this.libraries.map((l) => this.parsedLibrary(l));
    const key = libs.map((x) => `${x.lib.id}:${x.words.length}`).join('|');
    if (this.heads?.key !== key) this.heads = { key, index: buildHeadIndex(libs.map((x) => ({ id: x.lib.id, words: x.words }))) };
    return sharedExamples(libId, w, this.heads.index, (l, id) => this.examplesFor(l, id));
  }

  /** 有例句的词数 */
  exampleWords(libId: string) {
    return Object.keys(this.examples.get(libId) || {}).length;
  }

  private saveExamples() {
    this.queue.put('kv', Object.fromEntries(this.examples), 'examples');
  }

  /** 给词库加例句：同一个词的例句整组替换 */
  setExamples(libId: string, items: ExampleMap) {
    this.examples.set(libId, { ...(this.examples.get(libId) || {}), ...items });
    this.saveExamples();
    this.emit();
  }

  /** 导入例句文件：自动找词 id 对得上的词库。返回一句说明 */
  importExamples(json: unknown): string {
    const f = readExamplesFile(json);
    const hit = matchLibrary(
      f.items,
      this.libraries.map((lib) => ({ lib, ids: new Set(this.parsedLibrary(lib).words.map((w) => w.entryId)) })),
      f.library,
    );
    if (!hit) throw new Error('没有找到对应的词库：先导入这本词库，再导入它的例句');
    const ids = new Set(this.parsedLibrary(hit.lib).words.map((w) => w.entryId));
    const items = Object.fromEntries(Object.entries(f.items).filter(([id]) => ids.has(id)));
    this.setExamples(hit.lib.id, items);
    const n = Object.values(items).reduce((k, l) => k + l.length, 0);
    const miss = Object.keys(f.items).length - Object.keys(items).length;
    return `已为「${hit.lib.name}」导入 ${Object.keys(items).length} 个词的 ${n} 句例句${miss ? `，${miss} 个词没对上` : ''}`;
  }

  // ------------------------------------------------------------------ 易混词

  confusablesFor(libId: string, wordId: string): ConfuseEntry | undefined {
    return this.confusables.get(libId)?.[wordId];
  }

  /** 有易混词的词数 */
  confusableWords(libId: string) {
    return Object.keys(this.confusables.get(libId) || {}).length;
  }

  private saveConfusables() {
    this.queue.put('kv', Object.fromEntries(this.confusables), 'confusables');
  }

  /** 导入易混词文件：和例句一样按词 id 找词库；同一个词整条替换，指向词库里没有的词的丢掉 */
  importConfusables(json: unknown): string {
    const f = readConfuseFile(json);
    const hit = matchLibrary(
      f.items,
      this.libraries.map((lib) => ({ lib, ids: new Set(this.parsedLibrary(lib).words.map((w) => w.entryId)) })),
      f.library,
    );
    if (!hit) throw new Error('没有找到对应的词库：先导入这本词库，再导入它的易混词');
    const ids = new Set(this.parsedLibrary(hit.lib).words.map((w) => w.entryId));
    const items: ConfuseMap = {};
    for (const [id, e] of Object.entries(f.items)) {
      if (!ids.has(id)) continue;
      const confuse = e.confuse.filter((x) => ids.has(x));
      const avoid = (e.avoid || []).filter((x) => ids.has(x));
      if (confuse.length || avoid.length) items[id] = avoid.length ? { confuse, avoid } : { confuse };
    }
    this.confusables.set(hit.lib.id, { ...(this.confusables.get(hit.lib.id) || {}), ...items });
    this.saveConfusables();
    this.emit();
    const n = Object.keys(items).length;
    const miss = Object.keys(f.items).length - n;
    return `已为「${hit.lib.name}」导入 ${n.toLocaleString()} 个词的易混词${miss ? `，${miss} 个词没对上` : ''}`;
  }

  // ------------------------------------------------------------------ 作答记录

  private putCard(card: Card) {
    this.cards.set(card.id, card);
    this.queue.put('cards', card);
  }

  private log(entry: LogEntry) {
    this.logs.push(entry);
    this.queue.add('logs', entry);
  }

  /**
   * 按这次的结果排下次复习。同一天里已经答对、还没到期的词又答对一遍，不再往后推：
   * 考前一下午刷 5 遍，不该把下次排到 12 天后。
   */
  private schedule(srs: SrsState, v: Verdict, now: number): SrsState {
    const right = v === 'right' || v === 'override';
    if (right && srs.state === CardState.Review && now < srs.due && startOfDay(now) === startOfDay(srs.last)) return { ...srs, reps: srs.reps + 1 };
    return review(srs, v === 'wrong' ? Rating.Again : v === 'accent' ? Rating.Hard : Rating.Good, now);
  }

  private bumpWrong(card: Card, v: Verdict, input: string, now: number): Card {
    if (v === 'wrong' || v === 'accent') {
      const t = input.trim();
      const confused = t ? [...(card.confused || []).filter((x) => x !== t), t].slice(-5) : card.confused;
      return { ...card, wrong: card.wrong + 1, lastWrong: now, lastInput: input, ...(confused ? { confused } : {}) };
    }
    if (v === 'override') return { ...card, wrong: Math.max(0, card.wrong - 1) };
    return { ...card, wrong: Math.max(0, card.wrong - 1) };
  }

  recordVocab(libId: string, word: Word, v: Verdict, input: string) {
    const now = Date.now();
    const id = vocabCardId(libId, word.entryId);
    const prev = this.cards.get(id);
    const meta: VocabCardMeta = { es: word.es, cn: word.cn, type: word.type, lesson: word.lesson, entryId: word.entryId };
    let card: Card = prev || { id, kind: 'vocab', libId, srs: newSrs(now), wrong: 0, lastWrong: 0, meta };
    card = { ...this.bumpWrong(card, v, input, now), meta, srs: this.schedule(card.srs, v, now) };
    this.putCard(card);
    this.log({ t: now, k: 'vocab', id, v, g: getVocabCategory(word.type), lib: libId, lesson: word.lesson, isNew: !prev || prev.srs.reps === 0 });
    this.emit();
  }

  /** 算我对：撤销上一次的错判，并记住这个写法（input）。返回一个函数，调用就恢复成错判 */
  overrideVocab(libId: string, word: Word, before: Card | undefined, input = ''): () => void {
    const now = Date.now();
    const id = vocabCardId(libId, word.entryId);
    const after = this.cards.get(id)!;
    const base: Card = before || { id, kind: 'vocab', libId, srs: newSrs(now), wrong: 0, lastWrong: 0, meta: after.meta };
    const t = input.trim();
    const ok = t ? [...(base.ok || []).filter((x) => x !== t), t].slice(-MAX_OK) : base.ok;
    this.putCard({ ...base, meta: after.meta, srs: this.schedule(base.srs, 'override', now), wrong: Math.max(0, base.wrong - 1), ...(ok ? { ok } : {}) });
    const undoLog = this.fixLastLog(id, 'override');
    this.emit();
    return () => {
      this.putCard(after);
      undoLog();
      this.emit();
    };
  }

  recordVerb(libId: string, verb: string, typeId: TenseId, pIndex: number, v: Verdict, input: string) {
    const now = Date.now();
    const id = verbCardId(libId, verb, typeId, pIndex);
    const prev = this.cards.get(id);
    const meta: VerbCardMeta = { verb, typeId, pIndex };
    let card: Card = prev || { id, kind: 'verb', libId, srs: newSrs(now), wrong: 0, lastWrong: 0, meta };
    card = { ...this.bumpWrong(card, v, input, now), srs: this.schedule(card.srs, v, now) };
    this.putCard(card);
    this.log({ t: now, k: 'verb', id, v, g: typeId, lib: libId });
    this.emit();
  }

  /** 算我对（变位）。返回一个函数，调用就恢复成错判 */
  overrideVerb(id: string, before: Card | undefined): () => void {
    const now = Date.now();
    const after = this.cards.get(id);
    if (!after) return () => {};
    const base = before || { ...after, srs: newSrs(now), wrong: 0 };
    this.putCard({ ...base, srs: this.schedule(base.srs, 'override', now), wrong: Math.max(0, base.wrong - 1) });
    const undoLog = this.fixLastLog(id, 'override');
    this.emit();
    return () => {
      this.putCard(after);
      undoLog();
      this.emit();
    };
  }

  /** 日志只追加；改判时追加一条 fix 记录，统计时用它替换同一题的上一条。返回改回去的函数 */
  private fixLastLog(id: string, v: Verdict): () => void {
    for (let i = this.logs.length - 1; i >= 0; i--) {
      const l = this.logs[i];
      if (l.id !== id || l.fix) continue;
      this.log({ ...l, t: Date.now(), v, fix: true });
      return () => this.log({ ...l, t: Date.now(), fix: true });
    }
    return () => {};
  }

  removeFromBook(cardId: string) {
    const card = this.cards.get(cardId);
    if (!card) return;
    this.putCard({ ...card, wrong: 0 });
    this.emit();
  }

  /** keepOut：只记日志、不进错题本（模拟考留空的题） */
  recordAi(item: Item, v: Verdict, input: string, fromMistakeBook: boolean, keepOut = false) {
    const now = Date.now();
    const id = item.id;
    const entry: LogEntry = { t: now, k: 'ai', id, v, g: item.skill };
    if (item.trigger) entry.fp = fingerprintOf(item);
    this.log(entry);
    this.rememberSeen(item.text);
    if (keepOut) {
      if (this.bank.delete(id)) this.queue.delete('aiBank', id);
      this.emit();
      return;
    }
    // 错题变式：成绩算在原错题上——做错原题次数 +1，做对只记一下，不另记一条；做对了也不自动移出（由用户自己移出）
    const origin = item.ref ? this.aiMistakes.get(item.ref) : undefined;
    if (origin) {
      const bad = v === 'wrong' || v === 'accent';
      // 变式的题干和原题不同：不改原题的“上次作答”
      const m: AiMistake = bad ? { ...origin, count: origin.count + 1, lastWrong: now, last: { t: now, right: false } } : { ...origin, last: { t: now, right: true } };
      this.aiMistakes.set(origin.id, m);
      this.queue.put('aiMistakes', m);
      if (this.bank.has(id)) {
        this.bank.delete(id);
        this.queue.delete('aiBank', id);
      }
      this.emit();
      return;
    }
    const prev = this.aiMistakes.get(id);
    if (v === 'wrong' || v === 'accent') {
      const m: AiMistake = { ...prev, id, skill: item.skill, item, count: (prev?.count || 0) + 1, lastWrong: now, lastInput: input };
      if (fromMistakeBook) m.last = { t: now, right: false };
      this.aiMistakes.set(id, m);
      this.queue.put('aiMistakes', m);
    } else if (prev && fromMistakeBook) {
      const m: AiMistake = { ...prev, last: { t: now, right: true } };
      this.aiMistakes.set(id, m);
      this.queue.put('aiMistakes', m);
    }
    // 做过的题不再留在题库里
    if (this.bank.has(id)) {
      this.bank.delete(id);
      this.queue.delete('aiBank', id);
    }
    this.emit();
  }

  /** 记下做过的短文（下次出题做抄袭比对用） */
  rememberAiText(text: string) {
    this.rememberSeen(text);
  }

  private rememberSeen(text: string) {
    if (!text) return;
    const i = this.aiSeen.lastIndexOf(text);
    if (i >= 0) this.aiSeen.splice(i, 1);
    this.aiSeen.push(text);
    if (this.aiSeen.length > SEEN_MAX) this.aiSeen = this.aiSeen.slice(-SEEN_MAX);
    this.queue.put('kv', this.aiSeen, 'aiSeen');
  }

  /** 最近出过的考点指纹（新的在前），出题调度用 */
  recentFingerprints(n = HISTORY_MAX): string[] {
    const out: string[] = [];
    for (let i = this.logs.length - 1; i >= 0 && out.length < n; i--) {
      const l = this.logs[i];
      if (l.k === 'ai' && l.fp && !l.fix) out.push(l.fp);
    }
    return out;
  }

  /** 最近做过的题干（防抄袭比较用） */
  recentAiTexts(n = SEEN_MAX): string[] {
    return this.aiSeen.slice(-n);
  }

  /** “这题有问题”：记下指纹和原因；题目移出题库和错题本，以后不再出 */
  flagAi(item: Item, reason?: string) {
    const f: AiFlag = { id: item.id, t: Date.now(), skill: item.skill, fp: fingerprintOf(item), text: item.text };
    if (item.trigger) f.trigger = item.trigger;
    if (item.recipe) f.recipe = item.recipe;
    if (reason) f.reason = reason;
    this.aiFlags.set(f.id, f);
    this.queue.put('aiFlags', f);
    if (this.bank.has(item.id)) {
      this.bank.delete(item.id);
      this.queue.delete('aiBank', item.id);
    }
    if (this.aiMistakes.has(item.id)) {
      this.aiMistakes.delete(item.id);
      this.queue.delete('aiMistakes', item.id);
    }
    this.emit();
  }

  isFlagged(id: string) {
    return this.aiFlags.has(id);
  }

  /** 算我对：撤销刚才这次答错（之前就在错题本里的题留着）。返回一个函数，调用就恢复成错判 */
  overrideAi(item: Item): () => void {
    // 错题变式答错时次数记在原题上，撤销也撤在原题上
    const id = !this.aiMistakes.has(item.id) && item.ref && this.aiMistakes.has(item.ref) ? item.ref : item.id;
    const m = this.aiMistakes.get(id);
    if (m) {
      const count = m.count - 1;
      if (count <= 0 && !m.starred) {
        this.aiMistakes.delete(id);
        this.queue.delete('aiMistakes', id);
      } else {
        const next: AiMistake = { ...m, count: Math.max(0, count) };
        if (next.last) next.last = { ...next.last, right: true };
        this.aiMistakes.set(id, next);
        this.queue.put('aiMistakes', next);
      }
    }
    // 日志按这次做的题记的：变式改变式那条，不动原题以前的
    const undoLog = this.fixLastLog(item.id, 'override');
    this.emit();
    return () => {
      if (m) {
        this.aiMistakes.set(id, m);
        this.queue.put('aiMistakes', m);
      }
      undoLog();
      this.emit();
    };
  }

  // ------------------------------------------------------------------ 旧的余量回收题库

  /** 旧版“审过但没做的题”已经搬进新题库（lib/bank）：清掉这张表 */
  drainLegacyBank() {
    if (!this.bank.size) return;
    this.bank.clear();
    this.queue.clear('aiBank');
  }

  /** 导入了修正过的题：错题本里存的整道题一起换，报告过的问题算解决了 */
  reviseAi(item: Item) {
    const m = this.aiMistakes.get(item.id);
    if (!m && !this.aiFlags.has(item.id)) return;
    if (m) {
      const next: AiMistake = { ...m, skill: item.skill, item };
      this.aiMistakes.set(m.id, next);
      this.queue.put('aiMistakes', next);
    }
    if (this.aiFlags.delete(item.id)) this.queue.delete('aiFlags', item.id);
    this.emit();
  }

  removeAiMistake(id: string) {
    if (!this.aiMistakes.delete(id)) return;
    this.queue.delete('aiMistakes', id);
    this.emit();
  }

  // ------------------------------------------------------------------ 收藏

  isAiStarred(id: string) {
    return !!this.aiMistakes.get(id)?.starred;
  }

  /** 语法题收藏 / 取消收藏。取消时：答错过的留在错题本，只是收藏的移出 */
  toggleAiStar(item: Item) {
    const m = this.aiMistakes.get(item.id);
    if (m?.starred) {
      if (m.count > 0) {
        const next = { ...m };
        delete next.starred;
        this.aiMistakes.set(m.id, next);
        this.queue.put('aiMistakes', next);
      } else {
        this.aiMistakes.delete(m.id);
        this.queue.delete('aiMistakes', m.id);
      }
    } else {
      const next: AiMistake = m ? { ...m, starred: true } : { id: item.id, skill: item.skill, item, count: 0, lastWrong: Date.now(), starred: true };
      this.aiMistakes.set(item.id, next);
      this.queue.put('aiMistakes', next);
    }
    this.emit();
  }

  isStarred(id: string) {
    return !!this.saved.get(id)?.starred;
  }

  private putSaved(x: SavedItem) {
    this.saved.set(x.id, x);
    this.queue.put('saved', x);
  }

  /** 阅读 / 听力 / 翻译题收藏 / 取消收藏（make 只在新建时调用） */
  toggleStar(id: string, make: () => SavedItem) {
    const m = this.saved.get(id);
    if (m?.starred) {
      if (m.wrong > 0) {
        const next = { ...m };
        delete next.starred;
        this.putSaved(next);
      } else this.removeSaved(id, false);
    } else this.putSaved(m ? { ...m, starred: true } : { ...make(), id, wrong: 0, starred: true, t: Date.now() });
    this.emit();
  }

  /** 交卷 / 结束时把答错的题记进错题本（已有的次数 +1，用最新的作答） */
  addWrong(list: SavedItem[]) {
    if (!list.length) return;
    const now = Date.now();
    for (const x of list) {
      const prev = this.saved.get(x.id);
      this.putSaved({ ...x, wrong: (prev?.wrong || 0) + 1, t: now, ...(prev?.starred ? { starred: true } : {}), ...(prev?.last ? { last: prev.last } : {}) } as SavedItem);
    }
    this.emit();
  }

  /** 改判或报告了批改问题：答错次数减回去，减到 0 又没收藏就移出 */
  undoWrong(id: string) {
    const m = this.saved.get(id);
    if (!m) return;
    if (m.wrong <= 1 && !m.starred) return this.removeSaved(id);
    this.putSaved({ ...m, wrong: Math.max(0, m.wrong - 1) });
    this.emit();
  }

  /** 重练结果：只记录，不自动移出；答错次数 +1 */
  recordSaved(id: string, right: boolean, patch?: Partial<SavedItem>) {
    const m = this.saved.get(id);
    if (!m) return;
    const now = Date.now();
    const next = { ...m, ...patch, last: { t: now, right, ...(patch?.last || {}) } } as SavedItem;
    if (!right) {
      next.wrong = m.wrong + 1;
      next.t = now;
    }
    this.putSaved(next);
    this.emit();
  }

  removeSaved(id: string, emit = true) {
    this.saved.delete(id);
    this.queue.delete('saved', id);
    if (emit) this.emit();
  }

  addSession(s: Session) {
    this.mergeSessions([s]);
    this.emit();
  }

  /** 记下练过的日子；比已存的（saved 天）多了才写 */
  private addDays(list: unknown[], saved = this.days.size) {
    for (const d of list) if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) this.days.add(d);
    if (this.days.size > saved) this.queue.put('kv', [...this.days], 'days');
  }

  /** 并进来、按时间排好，超过上限的去掉最旧的 */
  private mergeSessions(list: Session[]) {
    const have = new Set(this.sessions.map((s) => s.id));
    const fresh = list.filter((s) => !have.has(s.id) && have.add(s.id));
    this.addDays(fresh.map((s) => dayKey(s.t)));
    const all = [...fresh, ...this.sessions].sort((a, b) => b.t - a.t);
    this.sessions = all.slice(0, MAX_SESSIONS);
    const keep = new Set(this.sessions.map((s) => s.id));
    fresh.forEach((s) => keep.has(s.id) && this.queue.put('sessions', s));
    all.slice(MAX_SESSIONS).forEach((s) => this.queue.delete('sessions', s.id));
  }

  /** 改一条练习记录（例如听力复盘时把有问题的题标掉） */
  patchSession(id: string, patch: Partial<Session>) {
    const i = this.sessions.findIndex((x) => x.id === id);
    if (i < 0) return;
    const next = { ...this.sessions[i], ...patch };
    this.sessions = this.sessions.map((x, k) => (k === i ? next : x));
    this.queue.put('sessions', next);
    this.emit();
  }

  getCard(id: string) {
    return this.cards.get(id);
  }

  // ------------------------------------------------------------------ 备份

  /** 设置（含各模块偏好）；默认去掉 API Key */
  private settingsForExport(includeKeys = false) {
    return includeKeys ? this.settings : deepMerge(this.settings, { ai: { apiKey: '' }, tts: { apiKey: '' } });
  }

  /** 只有设置的文件（自动存档里的 设置.json），也能用“导入备份”导入 */
  exportSettings(includeKeys = false) {
    return { app: 'xiyu-assistant', format: 1, kind: 'settings' as const, exportedAt: new Date().toISOString(), settingsAt: this.settingsAt, settings: this.settingsForExport(includeKeys) };
  }

  exportBackup(includeKeys = false) {
    return {
      app: 'xiyu-assistant',
      format: 1,
      exportedAt: new Date().toISOString(),
      settingsAt: this.settingsAt,
      settings: this.settingsForExport(includeKeys),
      libraries: this.libraries.filter((l) => !l.builtin),
      cards: [...this.cards.values()],
      aiMistakes: [...this.aiMistakes.values()],
      aiFlags: [...this.aiFlags.values()],
      saved: [...this.saved.values()],
      examples: Object.fromEntries(this.examples),
      confusables: Object.fromEntries(this.confusables),
      logs: this.logs,
      sessions: this.sessions,
      days: [...this.days],
    };
  }

  /** 导入新版备份或旧版错题存档：和现有数据合并，较新的为准。返回一句说明。 */
  importData(data: unknown): string {
    if (isLegacyArchive(data)) {
      const result = migrateLegacy(data.mistakeStorage, BUILTIN_LIBRARY, this.libraries.filter((l) => !l.builtin));
      this.applyMigration(result);
      this.upgradeLibraries();
      this.emit();
      const s = result.stats;
      return `已导入旧版错题：单词 ${s.vocabMistakes} 题、变位 ${s.verbMistakes} 题、语法 ${s.aiMistakes} 题`;
    }
    const d = data as Partial<Record<string, unknown>> | null;
    if (!d || typeof d !== 'object' || d.app !== 'xiyu-assistant') throw new Error('不是西语助手的备份文件');
    const ok = checker();
    // 旧备份里的词库是文本格式、卡片用旧编号：先升级，再合并
    const fileLibs = ok.libraries(d.libraries).flatMap((l) => {
      try {
        const lib = upgradeLibrary(l);
        toVocab(lib.data);
        toVerbs(lib.data);
        return [lib];
      } catch {
        ok.bad++;
        return [];
      }
    });
    const libs = fileLibs.filter((l) => !this.libraries.some((x) => x.id === l.id));
    libs.forEach((l) => this.queue.put('libraries', l));
    this.libraries = [...this.libraries, ...libs];
    const maps = idMapsOf([...this.libraries, ...fileLibs]);
    const cards = ok.cards(d.cards).map((c) => upgradeCard(c, maps));
    for (const c of cards) {
      const prev = this.cards.get(c.id);
      const [next, other] = !prev || (c.srs.last || 0) > (prev.srs?.last || 0) ? [c, prev] : [prev, c];
      // “算我对”记住的写法两边都留
      const taught = [...new Set([...(other?.ok ?? []), ...(next.ok ?? [])])].slice(-MAX_OK);
      if (taught.length > (next.ok?.length ?? 0)) this.putCard({ ...next, ok: taught });
      else if (next === c) this.putCard(c);
    }
    let mistakes = 0;
    for (const raw of Array.isArray(d.aiMistakes) ? d.aiMistakes : []) {
      const m = toAiMistake(raw);
      if (!m) {
        ok.bad++;
        continue;
      }
      mistakes++;
      const prev = this.aiMistakes.get(m.id);
      const newer = !prev || m.lastWrong > prev.lastWrong ? m : prev;
      const merged = prev ? { ...newer, count: Math.max(prev.count, m.count), ...(prev.starred || m.starred ? { starred: true } : {}) } : m;
      this.aiMistakes.set(m.id, merged);
      this.queue.put('aiMistakes', merged);
    }
    // 例句、易混词：只收现有词库的；同一个词以备份里的为准
    const hasLib = (id: string) => this.libraries.some((l) => l.id === id);
    const examples = twoLevel<Example[]>(d.examples).filter(([lib]) => hasLib(lib));
    examples.forEach(([lib, m]) => this.examples.set(lib, { ...(this.examples.get(lib) || {}), ...m }));
    if (examples.length) this.saveExamples();
    const confusables = twoLevel<ConfuseEntry>(d.confusables).filter(([lib]) => hasLib(lib));
    confusables.forEach(([lib, m]) => this.confusables.set(lib, { ...(this.confusables.get(lib) || {}), ...m }));
    if (confusables.length) this.saveConfusables();
    for (const x of ok.saved(d.saved)) {
      const prev = this.saved.get(x.id);
      if (!prev) this.putSaved(x);
      else if (x.t > prev.t || (x.starred && !prev.starred)) this.putSaved({ ...(x.t > prev.t ? x : prev), ...(x.starred || prev.starred ? { starred: true } : {}) });
    }
    for (const f of ok.flags(d.aiFlags)) {
      if (this.aiFlags.has(f.id)) continue;
      this.aiFlags.set(f.id, f);
      this.queue.put('aiFlags', f);
    }
    const known = new Set(this.logs.map((l) => `${l.t}:${l.id}`));
    for (const raw of ok.logs(d.logs)) {
      const l = upgradeLog(raw, maps);
      if (known.has(`${l.t}:${l.id}`)) continue;
      known.add(`${l.t}:${l.id}`);
      this.logs.push(l);
      this.queue.add('logs', l);
    }
    this.logs.sort((a, b) => a.t - b.t);
    this.mergeSessions(ok.sessions(d.sessions));
    this.addDays(Array.isArray(d.days) ? d.days : []);
    const keyDropped = this.importSettings(d.settings, d.kind === 'settings' ? Infinity : Number(d.settingsAt) || Date.parse(String(d.exportedAt)) || 0);
    this.emit();
    const tail = `${ok.bad ? `，跳过 ${ok.bad} 条无效记录` : ''}${keyDropped ? '。接口地址已更换，需重新填写 API Key' : ''}`;
    if (d.kind === 'settings') return `已导入设置${tail}`;
    return `已导入备份：${cards.length} 张卡片、${mistakes} 题语法错题、${libs.length} 套词库${tail}`;
  }

  /**
   * 合并文件里的设置，一块一块地取：文件里没改过的不动现在的；现在没改过的用文件里的；
   * 两边都改过的，较新的为准。at：文件里的设置是什么时候的（只含设置的文件是 Infinity，照用）。
   * Key 只留给原来的接口地址：文件把地址换掉时，不把现有的 Key 带给新地址。
   * 返回是否因此清掉了 Key
   */
  private importSettings(raw: unknown, at: number): boolean {
    if (!isPlain(raw)) return false;
    const { grammar: g, ...patch } = raw as Partial<Settings>;
    const rest = sameShape(DEFAULT_SETTINGS, patch) as Partial<Settings>;
    const untouched = (k: keyof Settings, s: Settings) =>
      k === 'ai' ? !s.ai.baseUrl : JSON.stringify(k === 'tts' ? { ...s.tts, apiKey: '', rememberKey: false } : s[k]) === JSON.stringify(DEFAULT_SETTINGS[k]);
    const theirs = this.withGrammarMigrated({ ...rest, grammar: g });
    /** 这一块留现在的，不用文件里的 */
    const keep = (k: keyof Settings) =>
      untouched(k, theirs) ? at !== Infinity || k === 'ai' || k === 'tts' : !untouched(k, this.settings) && this.settingsAt > at;
    const before = this.settings;
    const file: { ai?: { baseUrl?: string; apiKey?: string }; tts?: { baseUrl?: string; apiKey?: string } } = { ai: rest.ai, tts: rest.tts };
    for (const k of Object.keys(rest) as (keyof Settings)[]) if (k in DEFAULT_SETTINGS && keep(k)) delete rest[k];
    const site = (u?: string) => (u || '').trim().replace(/\/+$/, '').toLowerCase();
    const keyFor = (k: 'ai' | 'tts') => {
      const cur = before[k];
      const next = file[k];
      if (next?.baseUrl === undefined || site(next.baseUrl) === site(cur.baseUrl)) return cur.apiKey || next?.apiKey || '';
      return rest[k] ? next.apiKey || '' : cur.apiKey;
    };
    const ai = keyFor('ai');
    const tts = keyFor('tts');
    this.settings = deepMerge(before, { ...rest, ai: { ...rest.ai, apiKey: ai }, tts: { ...rest.tts, apiKey: tts } });
    if (g && !keep('grammar')) this.settings = { ...this.settings, grammar: theirs.grammar };
    this.fixCurrentLibrary();
    this.saveSettings(Math.max(this.settingsAt, at === Infinity ? Date.now() : at));
    return (!!before.ai.apiKey && !ai) || (!!before.tts.apiKey && !tts);
  }

  /** 清空主库和内存。题库、录音等其他库由调用方清（lib/db/reset.ts） */
  async resetAll() {
    for (const name of ['libraries', 'cards', 'aiMistakes', 'logs', 'sessions', 'kv', 'aiBank', 'aiFlags', 'saved'] as const) this.queue.clear(name);
    this.queue.put('kv', true, 'initialized');
    this.cards.clear();
    this.aiMistakes.clear();
    this.bank.clear();
    this.aiFlags.clear();
    this.saved.clear();
    this.examples.clear();
    this.confusables.clear();
    this.parsed.clear();
    this.heads = null;
    this.aiSeen = [];
    this.logs = [];
    this.sessions = [];
    this.days.clear();
    this.libraries = [BUILTIN_LIBRARY];
    this.settings = DEFAULT_SETTINGS;
    this.settingsAt = 0;
    this.migration = null;
    try {
      sessionStorage.removeItem(SESSION_KEY_NAME);
      sessionStorage.removeItem(SESSION_TTS_KEY);
    } catch {
      /* ignore */
    }
    await this.queue.flush();
    this.emit();
  }

  /** 把排队的写入提交掉。now：页面要关了，等不了上一次提交 */
  flush(now = false) {
    return this.queue.flush(now);
  }

  /** 有写入失败、还没补上的记录 */
  get failing() {
    return this.queue.failing;
  }

  /** 还有没写进去的记录 */
  get unsaved() {
    return this.queue.unsaved;
  }
}

export const store = new AppStore();

export type { SrsState };
