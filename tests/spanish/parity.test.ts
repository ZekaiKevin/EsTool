// 对拍测试：和旧版在整套默认词库上比。只比至今没有有意改过的部分；判分、推导、诊断改过，各有自己的测试（judge / derive / diagnosis）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLegacy } from './legacy';
import { TEXTBOOK3_VOCAB, TEXTBOOK3_VERBS } from '../../tools/library/textbook3';
import { parseVocabData, getVocabCategory, splitSpanishHeadwordVariants } from '../../src/lib/spanish/vocab';
import { parseVerbData, classifyVerbRegularity, buildRegularForms } from '../../src/lib/spanish/verbs';
import { normalizeAiQuestion, checkAiAnswer, checkAiBlankAnswers, normalizeAiTopic } from '../../src/lib/ai/questions';

const legacy = loadLegacy();
const skip = legacy ? false : '找不到旧版源码，跳过对拍';
// 旧代码在 vm 沙箱里创建的对象原型不同，先序列化再比较
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const vocab = parseVocabData(TEXTBOOK3_VOCAB);
const words = Object.values(vocab).flat();
const verbs = parseVerbData(TEXTBOOK3_VERBS);

test('词库解析与旧版逐字段一致（1,100 词）', { skip }, () => {
  assert.equal(words.length, 1100);
  assert.deepEqual(plain(vocab), plain(legacy!.parseVocabData(TEXTBOOK3_VOCAB)));
});

test('动词表解析与旧版一致（含推导出的将来时 / 副动词 / 分词）', { skip }, () => {
  assert.equal(verbs.length, 247);
  assert.deepEqual(plain(verbs), plain(legacy!.parseVerbData(TEXTBOOK3_VERBS)));
});

test('词性分类、词头变体与旧版一致', { skip }, () => {
  for (const w of words) {
    assert.equal(getVocabCategory(w.type), legacy!.getVocabCategory(w.type), w.es);
    assert.deepEqual(plain(splitSpanishHeadwordVariants(w.es)), plain(legacy!.splitSpanishHeadwordVariants(w.es)), w.es);
  }
});

test('规则变位和规则性分类与旧版一致', { skip }, () => {
  for (const v of verbs) {
    for (const t of ['indicative', 'preterite', 'imperfect', 'futureImperfect', 'subjunctive', 'gerund', 'participle']) assert.deepEqual(plain(buildRegularForms(v.verb, t)), plain(legacy!.buildRegularForms(v.verb, t)), `${t} ${v.verb}`);
    assert.deepEqual(plain(classifyVerbRegularity(v)), plain(legacy!.classifyVerbRegularity(v)), v.verb);
  }
});

test('AI 题目校验与判分与旧版一致', { skip }, () => {
  const samples = [
    { type: 'fill', topic: '介词辨析', text: 'Se casó ___ un ingeniero.', answer: 'con', hint: 'h', expl: 'e', trans: 't' },
    { type: 'fill', topic: '介词冠词填空', text: 'Voy ____ cine.', answer: 'al', hint: '', expl: '', trans: '' },
    { type: 'fill', topic: '冠词', text: 'Entró ___ casa.', answer: 'en / a', hint: '', expl: '', trans: '' },
    { type: 'choice', topic: '时态辨析', text: 'Es posible que ___ a nevar.', options: ['empieza', 'empiece', 'empezará', 'empezaría'], answer: 'empiece' },
    { type: 'choice', topic: 'x', text: 'A ___ B', options: ['a', 'a', 'b'], answer: 'a' },
    { type: 'choice', topic: '代词使用', text: 'No ___ vayas.', options: ['te me', 'me te', 'se te', 'te se'], answer: 'te me' },
    { type: 'fill', topic: '熟词生意', text: 'no blank here', answer: 'x' },
    { type: 'verb_context', text: 'Cuando ___ (llegar), ___ (llover) y ___ (hacer) frío.', blanks: [{ infinitive: 'llegar', answer: 'llegué' }, { answer: 'llovía' }, { answer: 'hacía' }] },
    { type: 'verb_context', text: 'A ___ (x) B ___ (y)', blanks: [{ answer: 'a' }, { answer: 'b' }] },
    { type: 'fill', text: 'Mira ___ ventana.', answer: '-' },
  ];
  for (const s of samples) {
    const mine = normalizeAiQuestion(s, '时态辨析');
    const old = legacy!.normalizeAiQuestion(s, '时态辨析');
    if (mine && old && mine.options) {
      // 选项顺序是随机打乱的，比较集合
      assert.deepEqual([...mine.options].sort(), [...old.options].sort());
      assert.deepEqual(plain({ ...mine, options: undefined }), plain({ ...old, options: undefined }));
    } else {
      assert.deepEqual(plain(mine), plain(old), s.text);
    }
  }
  const pairs: [string, string][] = [['con', 'con'], ['Con', 'con'], ['-', '-'], ['不填', '-'], ['', '-'], ['al', 'a / al'], ['empezará', 'empezara'], ['se lo', 'se lo'], ['selo', 'se lo']];
  for (const [u, a] of pairs) assert.deepEqual(plain(checkAiAnswer(u, a)), plain(legacy!.checkAiAnswer(u, a)), `${u} vs ${a}`);
  const blanks = [{ index: 1, infinitive: 'llegar', answer: 'llegué', hint: '', expl: '' }, { index: 2, infinitive: '', answer: 'llovía', hint: '', expl: '' }];
  assert.deepEqual(plain(checkAiBlankAnswers(['llegue', 'llovía'], blanks)), plain(legacy!.checkAiBlankAnswers(['llegue', 'llovía'], blanks)));
  for (const t of ['介词辨析', '冠词使用', '熟词生意', 'ser/estar 辨析', '未知', '前置词搭配']) assert.equal(normalizeAiTopic(t), legacy!.normalizeAiTopic(t));
});
