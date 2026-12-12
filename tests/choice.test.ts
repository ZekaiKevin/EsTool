import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChoice, meaningOverlap, spellingSimilarity } from '../src/lib/spanish/choice';
import { toVocab } from '../src/lib/spanish/library';
import { BUILTIN_LIBRARY } from '../src/lib/db/store';
import { getVocabCategory } from '../src/lib/spanish/vocab';

const words = Object.values(toVocab(BUILTIN_LIBRARY.data)).flat();
const byEs = (es: string) => words.find((w) => w.es === es)!;
const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test('意思重叠：义项相同、去掉“的/地”后相同、两字以上包含都算', () => {
  assert.ok(meaningOverlap('快，迅速', '快'));
  assert.ok(meaningOverlap('飞快地，迅速地', '快，迅速'));
  assert.ok(meaningOverlap('简单的', '简单'));
  assert.ok(meaningOverlap('快', '飞快地'));
  assert.ok(!meaningOverlap('快', '快乐的事情'));
  assert.ok(!meaningOverlap('唯一的', '简单的'));
  assert.ok(spellingSimilarity('modo', 'moda') > 0.7);
});

test('选择题：四个选项、答案对得上、干扰项和答案不撞意思、词性一致', () => {
  for (const dir of ['es_to_cn', 'cn_to_es'] as const) {
    let n = 0;
    for (const w of words.filter((_, i) => i % 7 === 0)) {
      const c = buildChoice(w, words, dir, { rand: seeded(n + 1) });
      assert.ok(c, w.es);
      n++;
      assert.equal(c.options.length, 4);
      assert.equal(c.options[c.answer], dir === 'es_to_cn' ? w.cn : w.es);
      assert.equal(new Set(c.options).size, 4, `${w.es} 选项重复`);
      for (const [i, o] of c.options.entries()) {
        if (i === c.answer) continue;
        const d = words.find((x) => (dir === 'es_to_cn' ? x.cn : x.es) === o)!;
        assert.ok(!meaningOverlap(d.cn, w.cn), `${w.es}（${w.cn}）的干扰项 ${d.es}（${d.cn}）意思重叠`);
      }
    }
  }
  // 词性一致：形容词都配形容词
  const adj = byEs('simple');
  const c = buildChoice(adj, words, 'es_to_cn', { rand: seeded(3) })!;
  for (const o of c.options) assert.equal(getVocabCategory(words.find((x) => x.cn === o)!.type), 'adj');
});

test('选择题：自己混过的词优先当干扰项；易混词数据也会用上', () => {
  const w = byEs('despertarse');
  const c = buildChoice(w, words, 'es_to_cn', { confused: ['洗漱'], rand: seeded(5) })!;
  assert.ok(c.options.includes('洗漱'));
  const d = buildChoice(w, words, 'cn_to_es', { confused: ['vestirse'], rand: seeded(5) })!;
  assert.ok(d.options.includes('vestirse'));
  const e = buildChoice(w, words, 'es_to_cn', { confusables: ['alejarse', 'aproximarse'], rand: seeded(9) })!;
  assert.ok(e.options.includes('远离') && e.options.includes('靠近，接近'));
  // 和答案同义的输入不会被当成干扰项
  const r = buildChoice(byEs('rapidez'), words, 'es_to_cn', { confused: ['快'], rand: seeded(2) })!;
  assert.ok(!r.options.some((o) => o === '快' || o === '飞快地，迅速地'));
});
