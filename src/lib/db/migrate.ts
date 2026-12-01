// 从旧版（v9–v13）的 localStorage 数据或“错题存档 JSON”迁移到新版数据结构。
// 旧数据不会被删除：旧版本仍可继续打开使用。
import { parseVocabData, type Word } from '../spanish/vocab';
import { toVocab } from '../spanish/library';
import { TENSES, type TenseId } from '../spanish/verbs';
import { normalizeAiTopic, normalizeAiQuestion, aiQuestionId, aiMistakeTopic, DEFAULT_TOPIC_CONFIG, TOPICS, type AiQuestion, type TopicConfig } from '../ai/questions';
import { normalizeAnswer } from '../spanish/text';
import { CardState, type SrsState } from '../srs/fsrs';
import type { Card, LegacyAiMistake, LegacyGrammarPrefs, Library, Settings } from './types';

/** 迁移出来的设置补丁：语法偏好还是旧版结构，由 store 再转换成新版 */
export type MigratedSettings = Omit<Partial<Settings>, 'grammar'> & { grammar?: LegacyGrammarPrefs };

type Dict = Record<string, unknown>;

export const LEGACY_KEY_PATTERNS = [
  /^vocab_mistakes_/, /^verb_mistakes_/, /^ai_mistakes_/, /^libraries_v[23]$/, /^current_library_id/, /^custom_(vocab|verb)_data$/,
  /^app_(theme|sound|auto_speak|accent_tap)$/, /^ai_/,
];

export const isLegacyKey = (key: string) => LEGACY_KEY_PATTERNS.some((re) => re.test(key));

/** 把 localStorage 读成 { key: 解析后的值 }。 */
export const snapshotLocalStorage = (): Dict => {
  const out: Dict = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isLegacyKey(key)) continue;
      const raw = localStorage.getItem(key);
      try {
        out[key] = JSON.parse(raw ?? 'null');
      } catch {
        out[key] = raw;
      }
    }
  } catch {
    /* 无法访问 localStorage */
  }
  return out;
};

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const getCount = (e: unknown) => (typeof e === 'number' ? e : num((e as Dict)?.count));
const getLastWrong = (e: unknown) => (typeof e === 'number' ? 0 : num((e as Dict)?.lastWrong));

const mistakeSrs = (count: number, lastWrong: number, now: number): SrsState => ({
  // 旧错题：今天就安排复习
  due: now,
  stability: 1,
  difficulty: Math.min(10, 5 + count),
  reps: count,
  lapses: count,
  state: CardState.Relearning,
  last: lastWrong || now - 86_400_000,
});

export interface MigrationResult {
  libraries: Library[];
  cards: Card[];
  /** 旧版结构，store 读入时转换成新版统一题目格式 */
  aiMistakes: LegacyAiMistake[];
  settings: MigratedSettings;
  sessionApiKey: string;
  stats: { libraries: number; vocabMistakes: number; verbMistakes: number; aiMistakes: number };
}

const asLibraries = (v: unknown): Library[] =>
  Array.isArray(v)
    ? v
        .filter((l): l is Dict => !!l && typeof l === 'object' && (l as Dict).id !== 'default' && !(l as Dict).isBuiltin)
        .map((l) => ({
          id: String(l.id),
          name: String(l.name || '导入的词库'),
          vocab: String(l.vocab || ''),
          verb: String(l.verb || ''),
          createdAt: num(l.createdAt, Date.now()),
        }) as Library)
    : [];

/**
 * source：localStorage 快照，或旧版错题存档里的 mistakeStorage 对象。
 * builtin：内置词库（用于把旧错题对回具体词条）。
 */
export const migrateLegacy = (source: Dict, builtin: Library, existingLibraries: Library[] = [], now = Date.now()): MigrationResult => {
  // ---------- 词库 ----------
  const libraries: Library[] = [];
  const seen = new Set(existingLibraries.map((l) => l.id).concat(builtin.id));
  for (const lib of [...asLibraries(source.libraries_v3), ...asLibraries(source.libraries_v2)]) {
    if (seen.has(lib.id)) continue;
    seen.add(lib.id);
    libraries.push(lib);
  }
  const oldVocab = typeof source.custom_vocab_data === 'string' ? source.custom_vocab_data : '';
  const oldVerb = typeof source.custom_verb_data === 'string' ? source.custom_verb_data : '';
  if ((oldVocab || oldVerb) && ![...libraries, ...existingLibraries].some((l) => l.vocab === oldVocab && l.verb === oldVerb)) {
    libraries.push({ id: `migrated_${now}`, name: '导入的旧词库', vocab: oldVocab, verb: oldVerb, createdAt: now } as Library);
  }
  const allLibs = [builtin, ...existingLibraries, ...libraries];

  // ---------- 单词错题 ----------
  const allWords: (Word & { libId: string })[] = [];
  for (const lib of allLibs) {
    // v2 词库（内置）用新 id；旧版存档里的编号是旧格式，靠 legacyIds 反查
    const vocab = lib.data ? toVocab(lib.data) : parseVocabData(lib.vocab || '');
    for (const list of Object.values(vocab)) for (const w of list) allWords.push({ ...w, libId: lib.id });
  }
  const byKey = new Map(allWords.map((w) => [`${w.libId}::${w.entryId}`, w]));
  for (const lib of allLibs)
    if (lib.data && lib.legacyIds)
      for (const [old, id] of Object.entries(lib.legacyIds)) {
        const w = byKey.get(`${lib.id}::${id}`);
        if (w) byKey.set(`${lib.id}::${old}`, w);
      }
  const byLegacy = new Map<string, (Word & { libId: string })[]>();
  for (const w of allWords) {
    for (const form of new Set([w.es, ...(w.acceptedEs || [])].filter(Boolean))) {
      const k = `${w.libId}::${form}`;
      if (!byLegacy.has(k)) byLegacy.set(k, []);
      byLegacy.get(k)!.push(w);
    }
  }
  const vocabEntries = new Map<string, { w: Word & { libId: string }; count: number; lastWrong: number }>();
  const addVocab = (w: Word & { libId: string }, entry: unknown) => {
    const key = `${w.libId}::${w.entryId}`;
    const prev = vocabEntries.get(key);
    const count = Math.max(1, getCount(entry));
    vocabEntries.set(key, {
      w,
      count: Math.max(prev?.count || 0, count),
      lastWrong: Math.max(prev?.lastWrong || 0, getLastWrong(entry)),
    });
  };
  const absorbVocab = (value: unknown, fallbackLib: string) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const items = (value as Dict).items && typeof (value as Dict).items === 'object' ? ((value as Dict).items as Dict) : (value as Dict);
    for (const [storedKey, entry] of Object.entries(items)) {
      if (['version', 'updatedAt', 'items'].includes(storedKey)) continue;
      if (getCount(entry) <= 0) continue;
      const direct = byKey.get(storedKey);
      if (direct) {
        addVocab(direct, entry);
        continue;
      }
      const entryLib = (entry && typeof entry === 'object' && String((entry as Dict).sourceLibraryId || '')) || fallbackLib || 'default';
      let legacyLib = entryLib;
      let legacyEs = storedKey;
      const sep = storedKey.indexOf('::');
      if (sep >= 0) {
        legacyLib = storedKey.slice(0, sep) || entryLib;
        legacyEs = storedKey.slice(sep + 2);
      }
      const esFromEntry = entry && typeof entry === 'object' ? String((entry as Dict).es || '') : '';
      const candidates = byLegacy.get(`${legacyLib}::${legacyEs}`) || byLegacy.get(`${entryLib}::${esFromEntry || legacyEs}`) || [];
      candidates.forEach((w) => addVocab(w, entry));
    }
  };
  for (const [key, value] of Object.entries(source)) {
    if (key === 'vocab_mistakes_v3') absorbVocab(value, String(source.current_library_id_v3 || 'default'));
    else if (/^vocab_mistakes_/.test(key)) absorbVocab(value, key.slice('vocab_mistakes_'.length) || 'default');
  }

  const cards: Card[] = [];
  for (const { w, count, lastWrong } of vocabEntries.values()) {
    cards.push({
      id: `v::${w.libId}::${w.entryId}`,
      kind: 'vocab',
      libId: w.libId,
      srs: mistakeSrs(count, lastWrong, now),
      wrong: count,
      lastWrong,
      meta: { es: w.es, cn: w.cn, type: w.type, lesson: w.lesson, entryId: w.entryId },
    });
  }

  // ---------- 变位错题 ----------
  const tensePattern = TENSES.map((t) => t.id).join('|');
  const exactRe = new RegExp(`^(.*?)::(.*)::(${tensePattern})::(\\d+)$`);
  const legacyRe = new RegExp(`^(.*)_(${tensePattern})$`);
  const verbEntries = new Map<string, Card>();
  const absorbVerb = (value: unknown, fallbackLib: string) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const [rawKey, rawEntry] of Object.entries(value as Dict)) {
      const entry: Dict = typeof rawEntry === 'number' ? { count: rawEntry } : rawEntry && typeof rawEntry === 'object' ? { ...(rawEntry as Dict) } : {};
      const count = getCount(entry);
      if (count <= 0) continue;
      let libId = String(entry.sourceLibraryId || fallbackLib || 'default');
      let verb = String(entry.verb || '');
      let typeId = String(entry.typeId || '');
      let pIndex = Number.isInteger(entry.pIndex) && (entry.pIndex as number) >= 0 ? (entry.pIndex as number) : 0;
      const exact = rawKey.match(exactRe);
      if (exact) {
        libId = String(entry.sourceLibraryId || exact[1] || libId);
        verb = verb || exact[2];
        typeId = typeId || exact[3];
        if (!(Number.isInteger(entry.pIndex) && (entry.pIndex as number) >= 0)) pIndex = Number(exact[4]);
      } else {
        const legacy = rawKey.match(legacyRe);
        if (legacy) {
          typeId = typeId || legacy[2];
          const identity = legacy[1];
          const sep = identity.indexOf('::');
          if (sep >= 0) {
            libId = String(entry.sourceLibraryId || identity.slice(0, sep) || libId);
            verb = verb || identity.slice(sep + 2);
          } else verb = verb || identity;
        }
      }
      if (!verb || !TENSES.some((t) => t.id === typeId)) continue;
      const id = `c::${libId}::${verb}::${typeId}::${pIndex}`;
      const prev = verbEntries.get(id);
      const lastWrong = getLastWrong(entry);
      const merged = Math.max(prev?.wrong || 0, count);
      const lw = Math.max(prev?.lastWrong || 0, lastWrong);
      verbEntries.set(id, {
        id,
        kind: 'verb',
        libId,
        srs: mistakeSrs(merged, lw, now),
        wrong: merged,
        lastWrong: lw,
        meta: { verb, typeId: typeId as TenseId, pIndex },
      });
    }
  };
  for (const [key, value] of Object.entries(source)) {
    if (key === 'verb_mistakes_v3') absorbVerb(value, String(source.current_library_id_v3 || 'default'));
    else if (/^verb_mistakes_/.test(key)) absorbVerb(value, key.slice('verb_mistakes_'.length) || 'default');
  }
  cards.push(...verbEntries.values());

  // ---------- AI 错题 ----------
  const aiMap = new Map<string, LegacyAiMistake>();
  for (const [key, value] of Object.entries(source)) {
    if (!/^ai_mistakes_/.test(key) || key === 'ai_mistakes_count' || !Array.isArray(value)) continue;
    const topicFromKey = normalizeAiTopic(key.slice('ai_mistakes_'.length));
    for (const item of value as Dict[]) {
      if (!item || typeof item !== 'object') continue;
      const rawQ = (item.q || item) as Dict;
      // 旧题目已经是规范化后的结构；再走一遍校验，坏数据直接丢弃
      const q = (normalizeAiQuestion({ ...rawQ, options: rawQ.options }, topicFromKey) || null) as AiQuestion | null;
      if (!q) continue;
      if (rawQ.answer && q.type === 'choice') q.answer = String(rawQ.answer);
      q.topic = aiMistakeTopic(q);
      const id = aiQuestionId(q);
      const prev = aiMap.get(id);
      const lastWrong = num(item.lastWrong);
      aiMap.set(id, {
        id,
        topic: q.topic,
        q,
        count: Math.max(prev?.count || 1, num(item.count, 1)),
        lastWrong: Math.max(prev?.lastWrong || 0, lastWrong),
        lastInput: lastWrong >= (prev?.lastWrong || 0) ? (Array.isArray(item.lastInput) ? item.lastInput.join(' / ') : String(item.lastInput ?? '')) : prev?.lastInput,
      });
    }
  }

  // ---------- 设置 ----------
  const settings: MigratedSettings = {};
  const theme = source.app_theme;
  if (theme === 'light' || theme === 'dark') settings.theme = theme;
  if (source.app_sound === false || source.app_sound === 'false') settings.sound = false;
  if (source.app_auto_speak === true || source.app_auto_speak === 'true') settings.autoSpeak = true;
  if (source.app_accent_tap === true || source.app_accent_tap === 'true') settings.accentDoubleTap = true;
  const currentLib = source.current_library_id_v3 || source.current_library_id;
  if (typeof currentLib === 'string' && allLibs.some((l) => l.id === currentLib)) settings.currentLibraryId = currentLib;

  let sessionApiKey = '';
  const configs = source.ai_api_configs && typeof source.ai_api_configs === 'object' ? (source.ai_api_configs as Dict) : null;
  const modelId = typeof source.ai_model === 'string' ? source.ai_model : '';
  if (configs) {
    const cfg = ((modelId && configs[modelId]) || Object.values(configs).find((c) => c && (c as Dict).baseUrl) || {}) as Dict;
    const baseUrl = String(cfg.baseUrl || '');
    if (baseUrl) {
      const model = modelId === 'custom' ? String(cfg.customModelName || source.ai_custom_model_name || '') : modelId;
      const rememberKey = source.ai_persist_api_key === true || source.ai_persist_api_key === 'true';
      const apiKey = String(cfg.apiKey || '');
      if (apiKey && !rememberKey) sessionApiKey = apiKey;
      settings.ai = {
        baseUrl,
        protocol: cfg.protocol === 'messages_fast' ? 'anthropic' : 'openai',
        model,
        apiKey: rememberKey ? apiKey : '',
        rememberKey,
        authHeader: 'x-api-key',
      };
    }
  }
  if (source.ai_topic_configs && typeof source.ai_topic_configs === 'object') {
    const next: Record<string, TopicConfig> = {};
    TOPICS.forEach((t) => (next[t.id] = { ...DEFAULT_TOPIC_CONFIG[t.id], enabled: false }));
    for (const [topic, cfg] of Object.entries(source.ai_topic_configs as Dict)) {
      const target = normalizeAiTopic(topic, '');
      if (!target || !next[target] || !cfg || typeof cfg !== 'object') continue;
      const c = cfg as Dict;
      next[target] = {
        enabled: !!c.enabled || next[target].enabled,
        count: Math.min(15, Math.max(1, parseInt(String(c.count), 10) || 2)),
        type: c.type === 'choice' || c.type === 'fill' ? c.type : 'mixed',
      };
    }
    settings.grammar = { topicConfigs: next };
  }

  return {
    libraries,
    cards,
    aiMistakes: [...aiMap.values()],
    settings,
    sessionApiKey,
    stats: { libraries: libraries.length, vocabMistakes: vocabEntries.size, verbMistakes: verbEntries.size, aiMistakes: aiMap.size },
  };
};

/** 旧版“错题存档 JSON”：{ schemaVersion, mistakeStorage: {...} } */
export const isLegacyArchive = (data: unknown): data is { mistakeStorage: Dict } =>
  !!data && typeof data === 'object' && !!(data as Dict).mistakeStorage && typeof (data as Dict).mistakeStorage === 'object';

export const legacyWordKey = (es: string) => normalizeAnswer(es);
