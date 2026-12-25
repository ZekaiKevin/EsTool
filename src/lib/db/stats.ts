// 由作答记录推导出的统计：今日复习队列、各课掌握度、薄弱点、连续学习天数。
// 旧版设置页里的“掌握度”是写死的假数字（mockRate），这里全部来自真实作答。
import { retrievability, startOfDay, endOfToday, dayKey, CardState, type SrsState } from '../srs/fsrs';
import { POS_LABELS, type PosCategory, type Word } from '../spanish/vocab';
import { tenseById } from '../spanish/verbs';
import { LEGACY_TOPIC_TO_SKILL } from '../ai/model';
import { skillName } from '../ai/skills';
import { CloneCorpus } from '../ai/filters';
import type { AppStore, ParsedLibrary } from './store';
import { vocabCardId } from './store';
import type { Card, LogEntry, Session, VerbCardMeta, VocabCardMeta } from './types';

const DAY = 86_400_000;

export const effectiveLogs = (logs: LogEntry[]): LogEntry[] => {
  const out: LogEntry[] = [];
  const lastIdx = new Map<string, number>();
  for (const l of logs) {
    if (l.fix) {
      const i = lastIdx.get(l.id);
      if (i !== undefined) out[i] = { ...out[i], v: l.v };
      continue;
    }
    lastIdx.set(l.id, out.length);
    out.push(l);
  }
  return out;
};

const isRight = (l: LogEntry) => l.v === 'right' || l.v === 'override';

/** 练过的日子（本地日期）：单词、变位、语法看作答日志，听力、阅读、翻译、模拟卷看练习记录；更早的在 store.days 里 */
export const activeDays = (store: Pick<AppStore, 'logs' | 'sessions' | 'days'>): Set<string> => {
  const days = new Set(store.days);
  // 日志按时间排好，同一天的不重复换算。换夏令时那天不是 24 小时，结束时间按下一个零点算
  let [start, end] = [0, 0];
  for (const l of store.logs) {
    if (l.t >= start && l.t < end) continue;
    start = startOfDay(l.t);
    end = startOfDay(start + 1.5 * DAY);
    days.add(dayKey(l.t));
  }
  for (const s of store.sessions) days.add(dayKey(s.t));
  return days;
};

export const streakDays = (days: Set<string>, now = Date.now()): number => {
  let day = startOfDay(now);
  if (!days.has(dayKey(day))) day = startOfDay(day - DAY / 2); // 今天还没练也不算断
  let n = 0;
  while (days.has(dayKey(day))) {
    n++;
    day = startOfDay(day - DAY / 2);
  }
  return n;
};

export interface WeekDay {
  label: string;
  done: boolean;
  today: boolean;
  future: boolean;
}

export const weekActivity = (days: Set<string>, now = Date.now()): WeekDay[] => {
  const today = startOfDay(now);
  const d = new Date(today);
  const dow = (d.getDay() + 6) % 7; // 周一 = 0
  const monday = today - dow * DAY;
  const labels = ['一', '二', '三', '四', '五', '六', '日'];
  return labels.map((label, i) => {
    const day = startOfDay(monday + i * DAY + DAY / 2);
    return { label, done: days.has(dayKey(day)), today: day === today, future: day > today };
  });
};

export interface TodayQueue {
  due: { word: Word; card: Card }[];
  fresh: Word[];
  mistakesDue: number;
  newLesson: number | null;
}

export const todayQueue = (store: AppStore, parsed: ParsedLibrary, now = Date.now()): TodayQueue => {
  const end = endOfToday(now);
  const libId = parsed.lib.id;
  const due: { word: Word; card: Card }[] = [];
  const unseen: Word[] = [];
  for (const w of parsed.words) {
    const card = store.cards.get(vocabCardId(libId, w.entryId));
    if (!card || card.srs.state === CardState.New) unseen.push(w);
    else if (card.srs.due < end) due.push({ word: w, card });
  }
  due.sort((a, b) => a.card.srs.due - b.card.srs.due);
  const dayStart = startOfDay(now);
  const introduced = store.logs.filter((l) => l.k === 'vocab' && l.isNew && l.lib === libId && l.t >= dayStart).length;
  const fresh = unseen.slice(0, Math.max(0, store.settings.newPerDay - introduced));
  return {
    due,
    fresh,
    mistakesDue: due.filter((d) => d.card.wrong > 0).length,
    newLesson: fresh[0]?.lesson ?? null,
  };
};

export interface LessonMastery {
  lesson: number;
  total: number;
  seen: number;
  pct: number | null;
}

/** 能记住这么多天才算掌握 */
const KNOWN_DAYS = 7;
/** 一个词掌握了多少（0–1）：能记多久 × 现在还记得的概率。刚答错的接近 0，隔几天还答对的才到 1 */
export const wordMastery = (srs: SrsState, now: number) => Math.min(1, srs.stability / KNOWN_DAYS) * retrievability(srs, now);

export const lessonMastery = (store: AppStore, parsed: ParsedLibrary, now = Date.now()): LessonMastery[] =>
  parsed.lessons.map((lesson) => {
    const list = parsed.vocab[lesson] || [];
    let seen = 0;
    let sum = 0;
    for (const w of list) {
      const card = store.cards.get(vocabCardId(parsed.lib.id, w.entryId));
      if (!card || card.srs.state === CardState.New) continue;
      seen++;
      sum += wordMastery(card.srs, now);
    }
    return { lesson, total: list.length, seen, pct: seen ? Math.round((100 * sum) / list.length) : null };
  });

export interface WeakPoint {
  key: string;
  name: string;
  pct: number;
  attempts: number;
  note: string;
  kind: 'vocab' | 'verb' | 'ai';
}

const cardLabel = (card: Card | undefined): string => {
  if (!card) return '';
  if (card.kind === 'vocab') return (card.meta as VocabCardMeta).es;
  const m = card.meta as VerbCardMeta;
  return `${m.verb}（${tenseById(m.typeId)?.label || m.typeId}）`;
};

export const weakPoints = (store: AppStore, now = Date.now(), days = 14): WeakPoint[] => {
  const since = now - days * DAY;
  const logs = effectiveLogs(store.logs).filter((l) => l.t >= since);
  const groups = new Map<string, { kind: LogEntry['k']; name: string; n: number; ok: number; misses: Map<string, number> }>();
  const add = (key: string, kind: LogEntry['k'], name: string, l: LogEntry) => {
    if (!groups.has(key)) groups.set(key, { kind, name, n: 0, ok: 0, misses: new Map() });
    const g = groups.get(key)!;
    g.n++;
    if (isRight(l)) g.ok++;
    else g.misses.set(l.id, (g.misses.get(l.id) || 0) + 1);
  };
  let accentMisses = 0;
  let vocabTotal = 0;
  for (const l of logs) {
    if (l.k === 'vocab') {
      vocabTotal++;
      if (l.v === 'accent') accentMisses++;
      add(`pos:${l.g}`, 'vocab', `${POS_LABELS[l.g as PosCategory] || l.g}默写`, l);
    } else if (l.k === 'verb') {
      add(`tense:${l.g}`, 'verb', tenseById(l.g)?.fullLabel || l.g, l);
    } else {
      const sk = logSkill(l.g);
      add(`skill:${sk}`, 'ai', skillName(sk), l);
    }
  }
  const out: WeakPoint[] = [];
  for (const [key, g] of groups) {
    if (g.n < 5) continue;
    const worst = [...g.misses.entries()].sort((a, b) => b[1] - a[1])[0];
    let note = `近 ${days} 天 ${g.n} 题`;
    if (worst && g.kind !== 'ai') note = `常错：${cardLabel(store.cards.get(worst[0]))}`;
    out.push({ key, name: g.name, pct: Math.round((100 * g.ok) / g.n), attempts: g.n, note, kind: g.kind });
  }
  if (vocabTotal >= 10 && accentMisses >= 3) {
    out.push({
      key: 'accent',
      name: '重音位置',
      pct: Math.round(100 * (1 - accentMisses / vocabTotal)),
      attempts: vocabTotal,
      note: `只差重音 ${accentMisses} 次`,
      kind: 'vocab',
    });
  }
  return out.filter((w) => w.pct < 90).sort((a, b) => a.pct - b.pct).slice(0, 4);
};

/** 日志里的考点键：新版是 skill id；旧版日志是中文考点名，按映射表换成 skill id */
export const logSkill = (g: string) => LEGACY_TOPIC_TO_SKILL[g] || g;

const accuracyBy = (store: AppStore, kind: LogEntry['k'], keyOf: (g: string) => string, now: number): Record<string, number | null> => {
  const since = now - 30 * DAY;
  const map = new Map<string, { n: number; ok: number }>();
  for (const l of effectiveLogs(store.logs)) {
    if (l.k !== kind || l.t < since) continue;
    const key = keyOf(l.g);
    const g = map.get(key) || { n: 0, ok: 0 };
    g.n++;
    if (isRight(l)) g.ok++;
    map.set(key, g);
  }
  const out: Record<string, number | null> = {};
  for (const [k, g] of map) out[k] = g.n >= 3 ? Math.round((100 * g.ok) / g.n) : null;
  return out;
};

/** 每个语法考点（skill id）近 30 天的正确率；少于 3 题返回 null（显示为“新”）。 */
export const skillAccuracy = (store: AppStore, now = Date.now()) => accuracyBy(store, 'ai', logSkill, now);
/** 每个时态近 30 天的正确率；少于 3 题是 null */
export const tenseAccuracy = (store: AppStore, now = Date.now()) => accuracyBy(store, 'verb', (g) => g, now);

/** @deprecated 用 skillAccuracy（键已改为 skill id） */
export const topicAccuracy = skillAccuracy;

export const mistakeCounts = (store: AppStore) => {
  let vocab = 0;
  let verb = 0;
  for (const c of store.cards.values()) {
    if (c.wrong <= 0) continue;
    if (c.kind === 'vocab') vocab++;
    else verb++;
  }
  const by = { read: 0, listen: 0, trans: 0 };
  for (const x of store.saved.values()) by[x.kind]++;
  const ai = store.aiMistakes.size;
  return { vocab, verb, ai, ...by, total: vocab + verb + ai + by.read + by.listen + by.trans };
};

export const tone = (pct: number | null): 'good' | 'ok' | 'weak' | 'none' =>
  pct === null ? 'none' : pct >= 80 ? 'good' : pct >= 60 ? 'ok' : 'weak';

// ---------------------------------------------------------------------------
// 实验对比：先构思再出题 开 / 关
// ---------------------------------------------------------------------------

export interface BrainstormSide {
  /** 组数 */
  n: number;
  /** 句式重复度：组内每道题与同组其他题的最高实义词重合率，取平均（0–100） */
  repeat: number | null;
  /** 每出 10 道能用的题作废几次 */
  rejectPer10: number | null;
}

/** 最近 60 天的 AI 练习 / 模拟考试按实验开关分两边统计 */
export const brainstormStats = (sessions: Session[], now = Date.now()): { on: BrainstormSide; off: BrainstormSide } => {
  const side = (flag: boolean): BrainstormSide => {
    const list = sessions.filter((s) => s.kind === 'ai' && s.brainstorm === flag && now - s.t < 60 * DAY);
    const scores: number[] = [];
    let rejected = 0;
    let made = 0;
    for (const s of list) {
      const prompts = s.items.map((it) => it.prompt).filter(Boolean);
      prompts.forEach((p, i) => {
        const others = new CloneCorpus(prompts.filter((_, k) => k !== i));
        scores.push(others.score(p));
      });
      rejected += Object.values(s.rejected || {}).reduce((n: number, k) => n + (k || 0), 0);
      made += s.total;
    }
    return {
      n: list.length,
      repeat: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) : null,
      rejectPer10: made ? Math.round((rejected / made) * 100) / 10 : null,
    };
  };
  return { on: side(true), off: side(false) };
};
