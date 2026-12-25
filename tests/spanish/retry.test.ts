// 成绩页“重练”：只练刚错的；以前的记录没存是哪题，按题面找回来
import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../../src/lib/db/store';
import { buildVocabRetry } from '../../src/features/vocab/build';
import { buildVerbRetry, makeVerbQ } from '../../src/features/verb/build';
import { TENSES, tenseById } from '../../src/lib/spanish/verbs';
import type { Session } from '../../src/lib/db/types';

const lib = store.parsedLibrary(store.libraries[0]);
const session = (kind: 'vocab' | 'verb', items: Partial<Session['items'][number]>[]): Session => ({
  id: 's', t: 1, kind, title: '', subtitle: '', total: items.length, right: 0, accent: 0, durationMs: 0, bestStreak: 0, compareKey: '',
  items: items.map((x) => ({ prompt: '', answer: '', user: '', verdict: 'wrong', tag: '', ...x })) as Session['items'],
});

test('单词：没存编号的旧记录按题面和答案找，方向不变；做对的不练', () => {
  const [a, b, c] = lib.words;
  const s = session('vocab', [
    { prompt: a.cn, answer: a.es },
    { prompt: b.es, answer: b.cn, verdict: 'accent' },
    { prompt: c.cn, answer: c.es, verdict: 'right' },
    { prompt: '词库里没有的词', answer: 'nada' },
  ]);
  const qs = buildVocabRetry(s)!.questions as { word: { es: string }; dir: string }[];
  assert.deepEqual(qs.map((q) => `${q.word.es}:${q.dir}`).sort(), [`${a.es}:cn_to_es`, `${b.es}:es_to_cn`].sort());
  assert.equal(buildVocabRetry(session('vocab', [{ prompt: 'x', answer: 'y' }])), null);
});

test('变位：旧记录按“动词 · 时态 · 人称”找', () => {
  const pick = (verb: string, tense: string, i: number) => {
    const v = lib.verbs.find((x) => x.verb === verb)!;
    const q = makeVerbQ(v, 'default', tenseById(tense as (typeof TENSES)[number]['id'])!, i);
    store.recordVerb('default', verb, q.typeId, q.pIndex, 'wrong', 'x');
    return q;
  };
  const verb = lib.verbs.find((v) => !v.isVerbPhrase && v.indicative.length === 6 && v.gerund?.length)!.verb;
  const asked = [pick(verb, 'indicative', 0), pick(verb, 'indicative', 4), pick(verb, 'subjPerfect', 2), pick(verb, 'gerund', 0)];
  // 同一个动词的另一格也错过，但不在这一组里
  pick(verb, 'preterite', 1);
  const s = session('verb', asked.map((q) => ({ prompt: `${verb} · ${tenseById(q.typeId)!.fullLabel}${q.pronoun ? ` · ${q.pronoun}` : ''}`, answer: q.correct })));
  const qs = buildVerbRetry(s)!.questions as { typeId: string; pIndex: number }[];
  assert.deepEqual(qs.map((q) => `${q.typeId}:${q.pIndex}`).sort(), asked.map((q) => `${q.typeId}:${q.pIndex}`).sort());
});
