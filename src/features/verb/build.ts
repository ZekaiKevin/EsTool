// 变位特训出题，规则沿用旧版：
//   · 动词数少于题量时按“时态 × 人称”交叉采样，小词库也能出满
//   · 错题加权（错一次权重 +3，上限 9），同一题不重复
//   · 错题模式直接从错题全集出题，不受当前词库 / 时态筛选影响
import { shuffle } from '../../lib/spanish/text';
import { TENSES, EXPERIENCER_PRONOUNS, classifyVerbRegularity, type Tense, type VerbObj } from '../../lib/spanish/verbs';
import { store, verbCardId, type ParsedLibrary } from '../../lib/db/store';
import type { VerbCardMeta, VerbPrefs } from '../../lib/db/types';
import { newId, type ActiveSession, type VerbQ } from '../../app/session';

export const makeVerbQ = (verbObj: VerbObj, libId: string, t: Tense, forced: number | null = null): VerbQ => {
  const forms = verbObj[t.id] || [];
  const random = t.nonFinite ? 0 : Math.floor(Math.random() * forms.length);
  const pIndex = forced !== null && forced >= 0 && forced < forms.length ? forced : random;
  const experiencer = verbObj.verb.trim().toLowerCase() === 'ocurrirse';
  const pronoun = t.nonFinite
    ? ''
    : experiencer
      ? EXPERIENCER_PRONOUNS[pIndex] || ''
      : forms.length === 1 && t.id !== 'imperative'
        ? 'Él/Ella/Usted'
        : t.pronouns[pIndex] || '';
  return { kind: 'verb', libId, verbObj, typeId: t.id, pIndex, pronoun, correct: forms[pIndex] };
};

export const trainableVerbs = (p: ParsedLibrary, scope: VerbPrefs['scope']) => {
  const verbs = p.verbs.filter((v) => !v.isVerbPhrase);
  return scope === 'irregular' ? verbs.filter((v) => classifyVerbRegularity(v).isIrregular) : verbs;
};

export const buildVerbSession = (prefs: VerbPrefs, libs: ParsedLibrary[]): ActiveSession | string => {
  let pool: VerbQ[] = [];
  const qKey = (q: VerbQ) => verbCardId(q.libId, q.verbObj.verb, q.typeId, q.pIndex);
  const wrongOf = (q: VerbQ) => store.cards.get(qKey(q))?.wrong || 0;

  if (prefs.scope === 'mistakes') {
    const lookup = new Map<string, { v: VerbObj; lib: string }>();
    for (const p of store.libraries.map((l) => store.parsedLibrary(l))) {
      for (const v of p.verbs) {
        lookup.set(`${p.lib.id}::${v.verb}`, { v, lib: p.lib.id });
        if (!lookup.has(v.verb)) lookup.set(v.verb, { v, lib: p.lib.id });
      }
    }
    const cards = [...store.cards.values()].filter((c) => c.kind === 'verb' && c.wrong > 0);
    if (!cards.length) return '没有错题';
    for (const c of cards) {
      const m = c.meta as VerbCardMeta;
      const hit = lookup.get(`${c.libId}::${m.verb}`) || lookup.get(m.verb);
      const t = TENSES.find((x) => x.id === m.typeId);
      if (hit && t) pool.push(makeVerbQ(hit.v, hit.lib, t, m.pIndex));
    }
    pool.sort((a, b) => {
      const ca = store.cards.get(qKey(a))!;
      const cb = store.cards.get(qKey(b))!;
      return cb.wrong - ca.wrong || cb.lastWrong - ca.lastWrong;
    });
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
    questions = shuffle(pool.slice(0, limit));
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
  return {
    id: newId(),
    kind: 'verb',
    title: `变位特训 · ${scopeLabel}`,
    subtitle: prefs.scope === 'mistakes' ? `${questions.length} 题` : `${libs.map((p) => p.lib.name).join(' + ')}${prefs.weighted ? ' · 错题优先' : ''}`,
    compareKey: `verb:${prefs.scope}:${libs.map((p) => p.lib.id).join('+')}`,
    questions,
    fromMistakes: prefs.scope === 'mistakes',
    home: '/verb',
  };
};
