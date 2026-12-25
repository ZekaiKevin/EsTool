// 变位特训出题，规则沿用旧版：
//   · 动词数少于题量时按“时态 × 人称”交叉采样，小词库也能出满
//   · 错题加权（错一次权重 +3，上限 9），同一题不重复
//   · 错题模式直接从错题全集出题，不受当前词库 / 时态筛选影响
import { shuffle } from '../../lib/spanish/text';
import { PERSONS, axisItemFor, axisVerb, planAxis, type AxisItem, type AxisPlan } from '../../lib/spanish/tenseAxis';
import { AXIS_PHRASES } from '../../data/axisVerbs';
import { TENSES, EXPERIENCER_PRONOUNS, classifyVerbRegularity, type Tense, type VerbObj } from '../../lib/spanish/verbs';
import { store, verbCardId, type ParsedLibrary } from '../../lib/db/store';
import { pickMistakes } from '../../lib/db/mistakes';
import type { Card, Session, VerbCardMeta, VerbPrefs } from '../../lib/db/types';
import { isMiss, missedRefs, newId, type ActiveSession, type VerbQ } from '../../app/session';

export const makeVerbQ = (verbObj: VerbObj, libId: string, t: Tense, forced: number | null = null): VerbQ => {
  const forms = verbObj[t.id] || [];
  const random = t.nonFinite ? 0 : Math.floor(Math.random() * forms.length);
  const pIndex = forced !== null && forced >= 0 && forced < forms.length ? forced : random;
  const experiencer = verbObj.verb.trim().toLowerCase() === 'ocurrirse';
  const pronoun = t.nonFinite
    ? ''
    : experiencer
      ? EXPERIENCER_PRONOUNS[t.id === 'imperativeNeg' ? pIndex + 1 : pIndex] || ''
      : forms.length === 1 && t.id !== 'imperative'
        ? 'Él/Ella/Usted'
        : t.pronouns[pIndex] || '';
  return { kind: 'verb', libId, verbObj, typeId: t.id, pIndex, pronoun, correct: forms[pIndex] };
};

export const trainableVerbs = (p: ParsedLibrary, scope: VerbPrefs['scope']) => {
  const verbs = p.verbs.filter((v) => !v.isVerbPhrase);
  return scope === 'irregular' ? verbs.filter((v) => classifyVerbRegularity(v).isIrregular) : verbs;
};

/** 变位卡片 → 题目。先在卡片自己的词库里找这个动词，没有再找别的词库 */
const fromCards = (cards: Card[]): VerbQ[] => {
  const lookup = new Map<string, { v: VerbObj; lib: string }>();
  for (const p of store.libraries.map((l) => store.parsedLibrary(l))) {
    for (const v of p.verbs) {
      lookup.set(`${p.lib.id}::${v.verb}`, { v, lib: p.lib.id });
      if (!lookup.has(v.verb)) lookup.set(v.verb, { v, lib: p.lib.id });
    }
  }
  // 时间轴练过、词库里没有的常用动词
  for (const { verb } of AXIS_PHRASES) if (!lookup.has(verb)) lookup.set(verb, { v: axisVerb(verb)!, lib: 'default' });
  return cards.flatMap((c) => {
    const m = c.meta as VerbCardMeta;
    const hit = lookup.get(`${c.libId}::${m.verb}`) || lookup.get(m.verb);
    const t = TENSES.find((x) => x.id === m.typeId);
    return hit && t ? [makeVerbQ(hit.v, hit.lib, t, m.pIndex)] : [];
  });
};

/** 以前的记录没存是哪一题：从题面“hacer · 陈述式现在时 · Yo”找回卡片 */
const cardOfPrompt = (prompt: string): Card | undefined => {
  const [verb, tense, who = ''] = prompt.split(' · ');
  const t = TENSES.find((x) => x.fullLabel === tense);
  const own = [...store.cards.values()].filter((c) => c.kind === 'verb' && (c.meta as VerbCardMeta).verb === verb && (c.meta as VerbCardMeta).typeId === t?.id);
  return own.find((c) => fromCards([c])[0]?.pronoun === who);
};

/** 时间轴的题记在哪本词库名下：当前词库有这个动词就用它，再找别的，都没有算内置词库的 */
const axisQ = (x: AxisItem): VerbQ => {
  const libs = [store.currentLibrary, ...store.libraries];
  const lib = libs.find((l) => store.parsedLibrary(l).verbs.some((v) => v.verb === x.verb.verb));
  return { kind: 'verb', libId: lib?.id || 'default', verbObj: x.verb, typeId: x.typeId, pIndex: x.pIndex, pronoun: PERSONS[x.pIndex].label, correct: x.correct, axis: x.cue };
};

export const AXIS_KEY = 'verb:axis';

export const buildAxisSession = (plan: AxisPlan): ActiveSession | string => {
  const questions = planAxis(plan).map(axisQ);
  if (!questions.length) return '没有可出的题';
  return {
    id: newId(),
    kind: 'verb',
    title: '时态时间轴',
    subtitle: `${plan.only ? '单个位置' : '所有位置'} · ${plan.mood === 'sub' ? '虚拟式' : '陈述式、虚拟式'}`,
    compareKey: AXIS_KEY,
    questions,
    fromMistakes: false,
    home: '/verb',
  };
};

/** 成绩页“重练”：只练这一组没做对的。一题都找不到返回 null */
export const buildVerbRetry = (s: Session): ActiveSession | null => {
  const cards = new Set([...missedRefs(s.items).map((id) => store.cards.get(id)), ...s.items.filter((it) => isMiss(it) && !it.ref).map((it) => cardOfPrompt(it.prompt))]);
  const mine = [...cards].filter((c): c is Card => c?.kind === 'verb');
  // 时间轴的错题换一句话再问，不退回成“写出某时态”
  const again = s.compareKey === AXIS_KEY ? mine.map((c) => c.meta as VerbCardMeta).flatMap((m) => axisItemFor(m.verb, m.typeId, m.pIndex) || []).map(axisQ) : [];
  if (again.length) return { id: newId(), kind: 'verb', title: '时态时间轴 · 错题重练', subtitle: `${again.length} 题`, compareKey: AXIS_KEY, questions: shuffle(again), fromMistakes: true, home: '/verb' };
  const questions = shuffle(fromCards(mine).filter((q) => !!q.correct));
  if (!questions.length) return null;
  return { id: newId(), kind: 'verb', title: '变位特训 · 错题重练', subtitle: `${questions.length} 题`, compareKey: `retry:${s.id}`, questions, fromMistakes: true, home: '/verb' };
};

export const buildVerbSession = (prefs: VerbPrefs, libs: ParsedLibrary[]): ActiveSession | string => {
  let pool: VerbQ[] = [];
  const qKey = (q: VerbQ) => verbCardId(q.libId, q.verbObj.verb, q.typeId, q.pIndex);
  const wrongOf = (q: VerbQ) => store.cards.get(qKey(q))?.wrong || 0;

  if (prefs.scope === 'mistakes') {
    const cards = [...store.cards.values()].filter((c) => c.kind === 'verb' && c.wrong > 0);
    if (!cards.length) return '没有错题';
    pool = fromCards(cards);
  } else {
    const verbs = libs.flatMap((p) => trainableVerbs(p, prefs.scope).map((v) => ({ v, lib: p.lib.id })));
    if (!verbs.length) return prefs.scope === 'irregular' ? '所选词库中没有不规则动词' : '所选词库中没有动词';
    const tenses = TENSES.filter((t) => prefs.tenses[t.id]);
    if (!tenses.length) return '至少选一种时态';
    const target = prefs.count === 'all' ? verbs.length : prefs.count;
    if (verbs.length < target) {
      for (const { v, lib } of verbs)
        for (const t of tenses) {
          const forms = v[t.id] || [];
          if (!forms.length) continue;
          if (t.nonFinite) pool.push(makeVerbQ(v, lib, t, 0));
          else forms.forEach((_, i) => forms[i] && pool.push(makeVerbQ(v, lib, t, i)));
        }
    } else {
      for (const { v, lib } of verbs) {
        const avail = tenses.filter((t) => v[t.id]?.length);
        if (avail.length) pool.push(makeVerbQ(v, lib, avail[Math.floor(Math.random() * avail.length)]));
      }
    }
  }
  pool = pool.filter((q) => !!q.correct);
  if (!pool.length) return '没有可出的题';

  const limit = prefs.count === 'all' ? pool.length : Math.min(prefs.count, pool.length);
  let questions: VerbQ[] = [];
  if (prefs.scope === 'mistakes') {
    questions = pickMistakes(pool, (q) => store.cards.get(qKey(q)), limit);
  } else {
    let weighted = pool;
    if (prefs.weighted) {
      weighted = [];
      for (const q of pool) {
        weighted.push(q);
        for (let k = 0; k < Math.min(wrongOf(q) * 3, 9); k++) weighted.push(q);
      }
    }
    const seen = new Set<string>();
    for (const q of shuffle([...weighted])) {
      if (seen.has(qKey(q))) continue;
      seen.add(qKey(q));
      questions.push(q);
      if (questions.length >= limit) break;
    }
  }
  const scopeLabel = { mixed: '全部动词', irregular: '不规则动词', mistakes: '错题重练' }[prefs.scope];
  const picked = TENSES.filter((t) => prefs.tenses[t.id]);
  const tenseLabel = picked.length > 2 ? `${picked.length} 种时态` : picked.map((t) => t.fullLabel).join('、');
  const libLabel = libs.length > 1 || libs[0]?.lib.id !== store.currentLibrary.id ? `${libs.map((p) => p.lib.name).join(' + ')} · ` : '';
  return {
    id: newId(),
    kind: 'verb',
    title: `变位特训 · ${scopeLabel}`,
    subtitle: prefs.scope === 'mistakes' ? `${questions.length} 题` : `${libLabel}${tenseLabel}${prefs.weighted ? ' · 错题优先' : ''}`,
    compareKey: `verb:${prefs.scope}:${libs.map((p) => p.lib.id).join('+')}`,
    questions,
    fromMistakes: prefs.scope === 'mistakes',
    home: '/verb',
  };
};
