// 对拍测试：新代码与旧版在整套默认词库上必须给出完全一致的结果。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLegacy } from './legacy';
import { TEXTBOOK3_VOCAB, TEXTBOOK3_VERBS } from '../src/data/textbook3';
import { parseVocabData, getVocabCategory, splitSpanishHeadwordVariants } from '../src/lib/spanish/vocab';
import {
  parseVerbData, deriveGerund, deriveParticiple, deriveFutureImperfect, classifyVerbRegularity,
  buildRegularForms, findOrBuildVerbObject, diagnoseVerbAnswer, TENSES,
} from '../src/lib/spanish/verbs';
import { checkStrictMatch, checkMeaningMatch, checkSpanishCandidates, normalizeAnswer, stripAccents } from '../src/lib/spanish/text';
import { normalizeAiQuestion, checkAiAnswer, checkAiBlankAnswers, normalizeAiTopic } from '../src/lib/ai/questions';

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
  assert.equal(verbs.length, 244);
  assert.deepEqual(plain(verbs), plain(legacy!.parseVerbData(TEXTBOOK3_VERBS)));
});

test('词性分类、词头变体与旧版一致', { skip }, () => {
  for (const w of words) {
    assert.equal(getVocabCategory(w.type), legacy!.getVocabCategory(w.type), w.es);
    assert.deepEqual(plain(splitSpanishHeadwordVariants(w.es)), plain(legacy!.splitSpanishHeadwordVariants(w.es)), w.es);
  }
});

test('规则推导与规则性分类与旧版一致（所有动词 + 词表里的所有词头）', { skip }, () => {
  const lemmas = new Set([...verbs.map((v) => v.verb), ...words.map((w) => w.es), 'bendecir', 'maldecir', 'sonreír', 'desleír', 'contradecir', 'freír', 'oír', 'ir']);
  for (const l of lemmas) {
    assert.deepEqual(plain(deriveGerund(l)), plain(legacy!.deriveGerund(l)), `gerund ${l}`);
    assert.deepEqual(plain(deriveParticiple(l)), plain(legacy!.deriveParticiple(l)), `participle ${l}`);
    assert.deepEqual(plain(deriveFutureImperfect(l, ['x', 'x', 'x', 'x', 'x', 'x'])), plain(legacy!.deriveFutureImperfect(l, ['x', 'x', 'x', 'x', 'x', 'x'])), `future ${l}`);
    for (const t of ['indicative', 'preterite', 'imperfect', 'futureImperfect', 'subjunctive', 'gerund', 'participle']) {
      assert.deepEqual(plain(buildRegularForms(l, t)), plain(legacy!.buildRegularForms(l, t)), `${t} ${l}`);
    }
  }
  for (const v of verbs) assert.deepEqual(plain(classifyVerbRegularity(v)), plain(legacy!.classifyVerbRegularity(v)), v.verb);
});

test('单词默写里自动补全的变位表与旧版一致', { skip }, () => {
  let built = 0;
  for (const w of words) {
    if (getVocabCategory(w.type) !== 'verb' && !w.conjugationNote) continue;
    const mine = findOrBuildVerbObject(w.es, w.cn, w.conjugationNote, [verbs]);
    const old = legacy!.findOrBuildVerbObject(w.es, w.cn, w.conjugationNote, verbs, []);
    assert.deepEqual(plain(mine), plain(old), w.es);
    if (mine) built++;
  }
  assert.ok(built > 200);
});

test('判分（中→西、西→中、重音宽容）与旧版一致', { skip }, () => {
  for (const w of words) {
    const inputs = [w.es, w.es.toUpperCase(), stripAccents(w.es), `${w.es}s`, w.es.slice(0, -1), ...w.acceptedEs, ` ${w.es}. `, w.cn, w.cn.slice(0, 2), ''];
    for (const input of inputs) {
      assert.deepEqual(plain(checkSpanishCandidates(input, w.acceptedEs, w.es)), plain(legacy!.checkSpanishCandidates(input, w.acceptedEs, w.es)), `${w.es} ← ${input}`);
      assert.deepEqual(plain(checkMeaningMatch(input, w.cn)), plain(legacy!.checkMeaningMatch(input, w.cn)), `${w.cn} ← ${input}`);
      assert.deepEqual(plain(checkStrictMatch(input, w.es)), plain(legacy!.checkStrictMatch(input, w.es)));
      assert.equal(normalizeAnswer(input), legacy!.normalizeAnswer(input));
    }
  }
});

test('变位判对 / 判错 / 只差重音与旧版一致（所有动词 × 所有时态 × 所有人称）', { skip }, () => {
  let cases = 0;
  for (const v of verbs) {
    for (const t of TENSES) {
      const forms = v[t.id];
      if (!forms) continue;
      forms.forEach((correct, pIndex) => {
        if (!correct) return;
        const q = { correct, typeId: t.id, pIndex, verbObj: v };
        const others = [correct, stripAccents(correct), forms[(pIndex + 1) % forms.length], v.indicative[pIndex] || '', `${correct}s`];
        for (const input of others) {
          const mine = diagnoseVerbAnswer(input, q);
          const old = legacy!.diagnoseVerbAnswer(input, q, TENSES);
          assert.equal(mine.isCorrect, old.isCorrect, `${v.verb} ${t.id} ${pIndex} ← ${input}`);
          assert.equal(!!mine.isFuzzy, !!old.isFuzzy, `${v.verb} ${t.id} ${pIndex} ← ${input}`);
          cases++;
        }
      });
    }
  }
  assert.ok(cases > 10000);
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
