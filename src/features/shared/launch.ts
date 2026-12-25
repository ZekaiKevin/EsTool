// 不经过开始页、直接开一组：成绩页的“重练 / 再来一组”、错题本、首页薄弱点、考试成绩单、专项页的快捷按钮都走这里。
// 没做完的一组会先问；接口没配好时直接到要改的设置页。
import { navigate } from '../../app/router';
import { setActiveSession, type ActiveSession } from '../../app/session';
import { toast } from '../../components/ui';
import { validateSettings } from '../../lib/ai/client';
import { FORMATS, type Format, type Item, type Level, type Plan } from '../../lib/ai/model';
import { planSlots } from '../../lib/ai/scheduler';
import { SKILLS, skillName } from '../../lib/ai/skills';
import { bank } from '../../lib/bank/store';
import { DEFAULT_SOURCE, type SourcePref } from '../../lib/bank/model';
import { store } from '../../lib/db/store';
import { tenseAccuracy, todayQueue, type WeakPoint } from '../../lib/db/stats';
import { pickRedo } from '../../lib/db/mistakes';
import type { AiMistake, GrammarPrefs, Session, VerbPrefs, VocabPrefs } from '../../lib/db/types';
import { AXIS } from '../../lib/spanish/tenseAxis';
import { TENSES, type TenseId } from '../../lib/spanish/verbs';
import { POS_LABELS } from '../../lib/spanish/vocab';
import { startGrammarRun, startReplay } from '../grammar/run';
import { mayReplace } from './ResumeStrip';
import { AXIS_KEY, buildAxisSession, buildVerbSession } from '../verb/build';
import { buildMultiReviewSession, buildVocabSession, readReviewKey, type LibRange } from '../vocab/build';

/** 重练一组最多几题 */
export const REDO_MAX = 20;

// ------------------------------------------------------------------ 单词、变位

export const openSession = async (s: ActiveSession | string) => {
  if (typeof s === 'string') return void toast(s, 'bad');
  if (!(await mayReplace('vocab'))) return;
  setActiveSession(s);
  navigate(`/${s.kind}/quiz`);
};

const everyLesson = (): LibRange[] =>
  store.libraries.map((l) => {
    const p = store.parsedLibrary(l);
    return { p, from: p.lessons[0] ?? 1, to: p.lessons[p.lessons.length - 1] ?? 1 };
  });
/** 单独记一个 compareKey：成绩只和同样条件的比，“再来一组”也找得回条件 */
const keyed = (s: ActiveSession | string, compareKey: string) => (typeof s === 'string' ? s : { ...s, compareKey });

/** 单词错题：所有词库一起，不动开始页的选择；给了词性就只练这一种 */
export const redoVocab = (pos?: string) => {
  const kinds = Object.fromEntries(Object.keys(POS_LABELS).map((k) => [k, !pos || k === pos])) as VocabPrefs['pos'];
  return openSession(keyed(buildVocabSession({ ...store.settings.vocab, scope: 'mistakes', count: REDO_MAX, pos: kinds }, everyLesson()), pos ? `vocab:mistakes:${pos}` : 'vocab:mistakes'));
};

/** 变位错题 */
export const redoVerb = () => openSession(buildVerbSession({ ...store.settings.verb, scope: 'mistakes', count: REDO_MAX }, store.libraries.map((l) => store.parsedLibrary(l))));

/** 只练一种时态，做错过的优先 */
const drillTense = (id: TenseId, lib = store.currentLibrary) =>
  openSession(
    keyed(
      buildVerbSession({ ...store.settings.verb, scope: 'mixed', weighted: true, count: 10, tenses: Object.fromEntries(TENSES.map((t) => [t.id, t.id === id])) as VerbPrefs['tenses'] }, [store.parsedLibrary(lib)]),
      `verb:tense:${id}:${lib.id}`,
    ),
  );

/** 今日复习的下一组：剩下几个词、怎么开始。没有剩的返回 null */
export const nextReview = (key: string): { left: number; build: () => ActiveSession | string } | null => {
  const { ids, dir, mode } = readReviewKey(key);
  const libs = ids.flatMap((id) => store.libraries.find((l) => l.id === id) ?? []);
  const entries = libs.map((l) => ({ p: store.parsedLibrary(l), queue: todayQueue(store, store.parsedLibrary(l)) }));
  const left = entries.reduce((n, x) => n + x.queue.due.length + x.queue.fresh.length, 0);
  if (!left) return null;
  return { left, build: () => buildMultiReviewSession(entries, dir, undefined, mode) };
};

/** 和这一组一样的条件再来一组；条件找不回来（词库删了）返回 null */
export const againOf = (s: Session): { label: string; start: () => void } | null => {
  const key = s.compareKey;
  if (key.startsWith('retry:')) {
    const orig = store.sessions.find((x) => x.id === key.slice(6));
    return orig ? againOf(orig) : null;
  }
  if (key.startsWith('review:')) {
    const next = nextReview(key);
    return next && { label: `下一组 · 剩 ${next.left} 个`, start: () => void openSession(next.build()) };
  }
  const redo = /^vocab:mistakes(?::(.+))?$/.exec(key);
  if (redo) return { label: '再来一组', start: () => void redoVocab(redo[1]) };
  const vocab = /^vocab:(.+):(cn_to_es|es_to_cn|mixed)(:choice)?$/.exec(key);
  if (vocab) {
    const libs = vocab[1].split('+').flatMap((x): LibRange[] => {
      const m = /^(.*):第 (\d+)(?:–(\d+))? 课$/.exec(x);
      const lib = m && store.libraries.find((l) => l.id === m[1]);
      return lib ? [{ p: store.parsedLibrary(lib), from: Number(m[2]), to: Number(m[3] || m[2]) }] : [];
    });
    if (!libs.length) return null;
    const prefs: VocabPrefs = { ...store.settings.vocab, scope: 'lessons', direction: vocab[2] as VocabPrefs['direction'], mode: vocab[3] ? 'choice' : 'type' };
    return { label: '再来一组', start: () => void openSession(buildVocabSession(prefs, libs)) };
  }
  if (key === AXIS_KEY) return { label: '再来一组', start: () => void openAxis() };
  const tense = /^verb:tense:([^:]+):(.*)$/.exec(key);
  if (tense) return { label: '再来一组', start: () => void drillTense(tense[1] as TenseId, store.libraries.find((l) => l.id === tense[2])) };
  const verb = /^verb:(mixed|irregular|mistakes):(.*)$/.exec(key);
  if (verb) {
    if (verb[1] === 'mistakes') return { label: '再来一组', start: () => void redoVerb() };
    const libs = verb[2].split('+').flatMap((id) => store.libraries.find((l) => l.id === id) ?? []).map((l) => store.parsedLibrary(l));
    return libs.length ? { label: '再来一组', start: () => void openSession(buildVerbSession({ ...store.settings.verb, scope: verb[1] as VerbPrefs['scope'] }, libs)) } : null;
  }
  if (key === 'ai:mistakes') return store.aiMistakes.size ? { label: '再来一组', start: () => void redoGrammar() } : null;
  const skills = /^ai:skills:(4|8):([^:]*):([^:]*)$/.exec(key);
  if (skills) return { label: '再来一组', start: () => void openSkills(skills[2].split(','), { level: Number(skills[1]) as Level, formats: skills[3].split(',') as Format[], count: s.asked || s.total || grammarPrefs().count }) };
  return null;
};

export const openAxis = () => {
  const a = store.settings.verb.axis || {};
  const base = a.base === 'past' ? 'past' : 'now';
  const stop = AXIS[base].find((x) => x.id === a.stop) || AXIS[base].find((x) => x.rel === 'same')!;
  return openSession(buildAxisSession({ count: a.count ?? 10, mood: a.mood ?? 'mix', only: a.only ? { base, stop: stop.id } : undefined, acc: tenseAccuracy(store) }));
};

// ------------------------------------------------------------------ 语法

const grammarPrefs = () => store.settings.grammar as GrammarPrefs;

export const openReplay = async (items: Item[], title?: string) => {
  if (!items.length || !(await mayReplace('grammar'))) return;
  startReplay(items, title ? { title } : {});
  navigate('/grammar/quiz');
};

/** 语法错题重练：list 不给就是整个错题本 */
export const redoGrammar = (list: AiMistake[] = [...store.aiMistakes.values()]) => openReplay(pickRedo(list, (m) => m.lastWrong, REDO_MAX).map((m) => m.item));

/** 按考点直接开一组。接口没配好时：题库里有就从题库出，没有才去设置 */
export const openSkills = async (ids: string[], o: { level?: Level; formats?: Format[]; count?: number; title?: string } = {}) => {
  const g = grammarPrefs();
  const known = SKILLS.filter((sk) => ids.includes(sk.id));
  if (!known.length) return navigate('/grammar');
  const level: Level = o.level ?? (known.some((sk) => sk.level === 8) || g.scope !== 'EEE4' ? 8 : 4);
  const plan = (formats: Format[]): Extract<Plan, { kind: 'skills' }> => ({ kind: 'skills', level, skills: known.map((sk) => sk.id), formats, count: o.count ?? 10 });
  // 选的题型这几个考点都不支持时，换成全部题型
  const want = o.formats?.length ? o.formats : g.formats?.length ? g.formats : FORMATS;
  const p = planSlots(plan(want)).length ? plan(want) : plan([...FORMATS]);
  let source: SourcePref = g.src ?? DEFAULT_SOURCE;
  const err = validateSettings(store.settings.ai);
  if (err || source.mode === 'bank') {
    const pool = (scope: SourcePref['scope']) => bank.grammarPool({ level, skills: p.skills, formats: p.formats }, scope).length;
    const scope = pool(source.scope) ? source.scope : 'all';
    if (!pool(scope)) {
      toast(err ? `AI 未配置：${err}` : '题库里没有符合条件的题', 'bad');
      return navigate(err ? '/settings/ai' : '/grammar');
    }
    source = { ...source, mode: 'bank', scope };
  }
  if (!(await mayReplace('grammar'))) return;
  const names = known.map((sk) => sk.name);
  startGrammarRun(p, store.settings.ai, {
    verify: g.verify,
    title: o.title ?? (known.length === 1 ? `语法 · ${skillName(known[0].id)}` : `语法 · ${known.length} 个考点`),
    subtitle: names.length > 3 ? `${names.slice(0, 3).join('、')} 等` : names.join('、'),
    source,
  });
  navigate('/grammar/quiz');
};

// ------------------------------------------------------------------ 首页薄弱点

/** 薄弱点这一项能不能直接练 */
export const openWeak = (w: WeakPoint) => {
  const [type, id] = w.key.split(/:(.*)/);
  if (type === 'skill') return void openSkills([id]);
  if (type === 'tense') return void drillTense(id as TenseId);
  return void redoVocab(type === 'pos' ? id : undefined);
};
