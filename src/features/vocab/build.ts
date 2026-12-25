// 单词默写出题：按课 / 错题 / 今日复习。按课沿用旧版（加权、去重）；错题按复习到期先后轮换，见 pickMistakes。
import { shuffle } from '../../lib/spanish/text';
import { getVocabCategory, type Word } from '../../lib/spanish/vocab';
import { store, vocabCardId, type ParsedLibrary } from '../../lib/db/store';
import { pickMistakes } from '../../lib/db/mistakes';
import type { Session, VocabMode, VocabPrefs } from '../../lib/db/types';
import { buildChoice } from '../../lib/spanish/choice';
import type { TodayQueue } from '../../lib/db/stats';
import { isMiss, missedRefs, newId, type ActiveSession, type VocabQ } from '../../app/session';

/** 今日复习一组最多几个词 */
export const REVIEW_MAX = 60;

const pickDir = (d: VocabPrefs['direction']): VocabQ['dir'] => (d === 'mixed' ? (Math.random() > 0.5 ? 'cn_to_es' : 'es_to_cn') : d);

const toQ = (w: Word, p: ParsedLibrary, dir: VocabQ['dir'], mode: VocabMode = 'type'): VocabQ => {
  const card = store.cards.get(vocabCardId(p.lib.id, w.entryId));
  const q: VocabQ = { kind: 'vocab', word: w, libId: p.lib.id, libName: p.lib.name, dir, isNew: !card || card.srs.reps === 0 };
  if (mode === 'choice') {
    // 凑不齐选项（词库太小）时这题照常默写
    const known = store.confusablesFor(p.lib.id, w.entryId);
    const avoids = (a: string, b: string) => !!store.confusablesFor(p.lib.id, a)?.avoid?.includes(b);
    const choice = buildChoice(w, p.words, dir, {
      confused: card?.confused || (card?.lastInput ? [card.lastInput] : []),
      confusables: known?.confuse,
      avoid: known?.avoid,
      tooClose: (a, b) => avoids(a, b) || avoids(b, a),
    });
    if (choice) q.choice = choice;
  }
  return q;
};

const DIR_LABEL = { cn_to_es: '中 → 西', es_to_cn: '西 → 中', mixed: '混合' };
export const vocabTitle = (prefs: Pick<VocabPrefs, 'direction' | 'mode'>) => `${prefs.mode === 'choice' ? '单词选择' : '单词默写'} · ${DIR_LABEL[prefs.direction]}`;

export const lessonRangeLabel = (from: number, to: number) => (from === to ? `第 ${from} 课` : `第 ${Math.min(from, to)}–${Math.max(from, to)} 课`);

/** 一本词库和它的课次范围 */
export interface LibRange {
  p: ParsedLibrary;
  from: number;
  to: number;
}

export const buildVocabSession = (prefs: VocabPrefs, libs: LibRange[]): ActiveSession | string => {
  if (!Object.values(prefs.pos).some(Boolean)) return '至少选一种词性';
  type Item = { w: Word; p: ParsedLibrary };
  let pool: Item[] = [];
  const mistakeOf = (it: Item) => store.cards.get(vocabCardId(it.p.lib.id, it.w.entryId));

  if (prefs.scope === 'mistakes') {
    for (const { p } of libs) for (const w of p.words) pool.push({ w, p });
    pool = pool.filter((it) => (mistakeOf(it)?.wrong || 0) > 0);
    if (!pool.length) return '没有错题';
  } else {
    for (const { p, from, to } of libs) for (let l = Math.min(from, to); l <= Math.max(from, to); l++) for (const w of p.vocab[l] || []) pool.push({ w, p });
  }
  pool = pool.filter((it) => prefs.pos[getVocabCategory(it.w.type)]);
  if (!pool.length) return '范围内没有单词';

  const limit = prefs.count === 'all' ? pool.length : Math.min(prefs.count, pool.length);
  const key = (it: Item) => `${it.p.lib.id}::${it.w.entryId}`;
  let selected: Item[] = [];
  if (prefs.scope === 'mistakes') {
    const unique = [...new Map(pool.map((it) => [key(it), it])).values()];
    selected = pickMistakes(unique, mistakeOf, limit);
  } else {
    let weighted = pool;
    if (prefs.weighted) {
      weighted = [];
      for (const it of pool) {
        weighted.push(it);
        const w = Math.min((mistakeOf(it)?.wrong || 0) * 3, 9);
        for (let k = 0; k < w; k++) weighted.push(it);
      }
    }
    const seen = new Set<string>();
    for (const it of shuffle([...weighted])) {
      if (seen.has(key(it))) continue;
      seen.add(key(it));
      selected.push(it);
      if (selected.length >= limit) break;
    }
  }

  const ranges = libs.map((r) => ({ id: r.p.lib.id, name: r.p.lib.name, range: lessonRangeLabel(r.from, r.to) }));
  return {
    id: newId(),
    kind: 'vocab',
    title: vocabTitle(prefs),
    subtitle: prefs.scope === 'mistakes' ? '错题重练' : ranges.map((r) => `${r.name} · ${r.range}`).join(' + '),
    // 只选一本时和以前的写法一样，成绩记录能接着比
    compareKey: prefs.scope === 'mistakes' ? 'vocab:mistakes' : `vocab:${ranges.map((r) => `${r.id}:${r.range}`).join('+')}:${prefs.direction}${prefs.mode === 'choice' ? ':choice' : ''}`,
    questions: selected.map((it) => toQ(it.w, it.p, pickDir(prefs.direction), prefs.mode)),
    fromMistakes: prefs.scope === 'mistakes',
    home: '/vocab',
  };
};

/** 成绩页“重练”：只练这一组没做对的词，方向和原来一样。一个都找不到（词库删了）返回 null */
/** 这一组是默写还是选择：写在 compareKey 里，看不出来的照现在的设置 */
const modeOf = (s: Session): VocabMode => {
  const key = s.compareKey;
  if (key.startsWith('review:')) return readReviewKey(key).mode;
  if (/:choice$/.test(key)) return 'choice';
  if (/^vocab:(?!mistakes).*:(cn_to_es|es_to_cn|mixed)$/.test(key)) return 'type';
  const orig = key.startsWith('retry:') ? store.sessions.find((x) => x.id === key.slice(6)) : undefined;
  return orig ? modeOf(orig) : store.settings.vocab.mode;
};

export const buildVocabRetry = (s: Session): ActiveSession | null => {
  const mode = modeOf(s);
  const wanted = new Set(missedRefs(s.items));
  const asked = new Map(s.items.map((it) => [it.ref, it.prompt]));
  // 以前的记录没存是哪个词：按题面和答案对
  const pairs = new Set(s.items.filter((it) => isMiss(it) && !it.ref).map((it) => `${it.prompt}\n${it.answer}`));
  const questions = store.libraries.flatMap((l) => {
    const p = store.parsedLibrary(l);
    return p.words.flatMap((w) => {
      const id = vocabCardId(l.id, w.entryId);
      const dir = wanted.delete(id) ? (asked.get(id) === w.es ? 'es_to_cn' : 'cn_to_es') : pairs.delete(`${w.cn}\n${w.es}`) ? 'cn_to_es' : pairs.delete(`${w.es}\n${w.cn}`) ? 'es_to_cn' : null;
      return dir ? [toQ(w, p, dir, mode)] : [];
    });
  });
  if (!questions.length) return null;
  return { id: newId(), kind: 'vocab', title: '单词默写 · 错题重练', subtitle: `${questions.length} 题`, compareKey: `retry:${s.id}`, questions: shuffle(questions), fromMistakes: true, home: '/vocab' };
};

/** 默认（中 → 西、默写）只写词库，和以前的记录接得上 */
const reviewKey = (ids: string[], dir: VocabPrefs['direction'], mode: VocabMode) => `review:${ids.join('+')}${dir === 'cn_to_es' && mode === 'type' ? '' : `|${dir}|${mode}`}`;
export const readReviewKey = (key: string) => {
  const [ids, dir = 'cn_to_es', mode = 'type'] = key.replace(/^review:/, '').split('|');
  return { ids: ids.split('+'), dir: dir as VocabPrefs['direction'], mode: mode as VocabMode };
};

/** 多本词库一起复习：各本的到期词合在一起，新词总数仍按每天新词上限 */
export const buildMultiReviewSession = (entries: { queue: TodayQueue; p: ParsedLibrary }[], dir: VocabPrefs['direction'] = 'cn_to_es', max = REVIEW_MAX, mode: VocabMode = 'type'): ActiveSession | string => {
  if (entries.length === 1) return buildReviewSession(entries[0].queue, entries[0].p, dir, max, mode);
  const due = entries.flatMap(({ queue, p }) => queue.due.map((d) => ({ d, p }))).sort((a, b) => a.d.card.srs.due - b.d.card.srs.due).slice(0, max);
  const freshCap = Math.max(0, Math.min(max - due.length, newWordsLeftToday()));
  const fresh = entries.flatMap(({ queue, p }) => queue.fresh.map((w) => ({ w, p }))).slice(0, freshCap);
  const questions = [...shuffle(due.map(({ d, p }) => toQ(d.word, p, pickDir(dir), mode))), ...fresh.map(({ w, p }) => toQ(w, p, pickDir(dir), mode))];
  if (!questions.length) return '今日复习已完成';
  return {
    id: newId(),
    kind: 'vocab',
    title: '今日复习',
    subtitle: `${entries.map((e) => e.p.lib.name).join(' + ')} · 到期 ${due.length} · 新词 ${fresh.length}`,
    compareKey: reviewKey(entries.map((e) => e.p.lib.id), dir, mode),
    questions,
    fromMistakes: false,
    home: '/vocab',
  };
};

/** 今天还能学几个新词（所有词库合计） */
export const newWordsLeftToday = () => {
  const dayStart = new Date().setHours(0, 0, 0, 0);
  const introduced = store.logs.filter((l) => l.k === 'vocab' && l.isNew && l.t >= dayStart).length;
  return Math.max(0, store.settings.newPerDay - introduced);
};

/** 今日复习：到期的旧词在前（按到期先后），新词在后（按课文顺序）。 */
export const buildReviewSession = (queue: TodayQueue, p: ParsedLibrary, dir: VocabPrefs['direction'] = 'cn_to_es', max = REVIEW_MAX, mode: VocabMode = 'type'): ActiveSession | string => {
  const due = queue.due.slice(0, max).map((d) => toQ(d.word, p, pickDir(dir), mode));
  const fresh = queue.fresh.slice(0, Math.max(0, max - due.length)).map((w) => toQ(w, p, pickDir(dir), mode));
  const questions = [...shuffle(due), ...fresh];
  if (!questions.length) return '今日复习已完成';
  return {
    id: newId(),
    kind: 'vocab',
    title: '今日复习',
    subtitle: `${p.lib.name} · 到期 ${due.length} · 新词 ${fresh.length}`,
    compareKey: reviewKey([p.lib.id], dir, mode),
    questions,
    fromMistakes: false,
    home: '/',
  };
};
