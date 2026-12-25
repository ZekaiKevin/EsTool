import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChoice, meaningOverlap, optionText, spellingSimilarity } from '../../src/lib/spanish/choice';
import { toVocab } from '../../src/lib/spanish/library';
import { AppStore, BUILTIN_LIBRARY } from '../../src/lib/db/store';
import { readConfuseFile } from '../../src/lib/spanish/confusables';
import { getVocabCategory } from '../../src/lib/spanish/vocab';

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
      assert.equal(c.options[c.answer], optionText(w, dir));
      assert.equal(new Set(c.options).size, 4, `${w.es} 选项重复`);
      for (const [i, o] of c.options.entries()) {
        if (i === c.answer) continue;
        const d = words.find((x) => x !== w && optionText(x, dir) === o)!;
        assert.ok(!meaningOverlap(d.cn, w.cn), `${w.es}（${w.cn}）的干扰项 ${d.es}（${d.cn}）意思重叠`);
      }
    }
  }
  // 括号注释不出现在选项里，不能靠它认出答案
  const coche = byEs('coche');
  assert.equal(optionText(coche, 'es_to_cn'), '轿车');
  for (let k = 1; k < 30; k++) assert.ok(!buildChoice(coche, words, 'es_to_cn', { rand: seeded(k) })!.options.some((o) => /[（(…]/.test(o)));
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
  const e = buildChoice(w, words, 'es_to_cn', { confusables: [byEs('alejarse').entryId, byEs('aproximarse').entryId], rand: seeded(9) })!;
  assert.ok(e.options.includes('远离') && e.options.includes('靠近，接近'));
  // 和答案同义的输入不会被当成干扰项
  const r = buildChoice(byEs('rapidez'), words, 'es_to_cn', { confused: ['快'], rand: seeded(2) })!;
  assert.ok(!r.options.some((o) => o === '快' || o === '飞快地，迅速地'));
});

test('易混词文件：avoid 里的词不当干扰项；读文件时去掉自己和重复', () => {
  const w = byEs('despertarse');
  const near = words.filter((x) => x !== w && getVocabCategory(x.type) === getVocabCategory(w.type) && Math.abs(x.lesson - w.lesson) <= 1);
  const avoid = near.map((x) => x.entryId);
  for (let k = 1; k < 20; k++) {
    const c = buildChoice(w, words, 'cn_to_es', { avoid, rand: seeded(k) })!;
    for (const o of c.options.filter((o) => o !== w.es)) assert.ok(!near.some((x) => x.es === o), o);
  }
  // 只标在对方那边的“意思太近”也算
  const close = byEs('levantarse') || near[0];
  for (let k = 1; k < 20; k++) {
    const c = buildChoice(w, words, 'cn_to_es', { confusables: [close.entryId], tooClose: (a, b) => (a === close.entryId && b === w.entryId) || (b === close.entryId && a === w.entryId), rand: seeded(k) })!;
    assert.ok(!c.options.includes(close.es));
  }
  const f = readConfuseFile({ format: 'xiyu-confuse', version: 1, library: '二', items: { a: { confuse: ['b', 'a', 'b', 3], avoid: ['b', 'c'] }, d: { confuse: [] } } });
  assert.deepEqual(f.items, { a: { confuse: ['b'], avoid: ['c'] } });
  assert.throws(() => readConfuseFile({ format: 'xiyu-confuse', version: 2, items: {} }), /版本/);
});

test('导入易混词文件：挂到对应的词库，对不上的词丢掉；备份带着；删词库一起删', () => {
  const s = new AppStore();
  const id = (es: string) => byEs(es).entryId;
  const msg = s.importConfusables({ format: 'xiyu-confuse', version: 1, library: '默认词库（第二册）', items: { [id('despertarse')]: { confuse: [id('alejarse'), 'zz-nada'] }, 'zz-otro': { confuse: [id('alejarse')] } } });
  assert.match(msg, /导入 1 个词的易混词，1 个词没对上/);
  assert.deepEqual(s.confusablesFor('default', id('despertarse')), { confuse: [id('alejarse')] });
  assert.equal(s.confusableWords('default'), 1);
  const t = new AppStore();
  t.importData(JSON.parse(JSON.stringify(s.exportBackup())));
  assert.deepEqual(t.confusablesFor('default', id('despertarse')), { confuse: [id('alejarse')] });
  assert.throws(() => s.importConfusables({ format: 'xiyu-confuse', version: 1, items: { 'zz-a': { confuse: ['zz-b'] } } }), /没有找到对应的词库/);
});
