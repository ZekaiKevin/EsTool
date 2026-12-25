import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeForm, buildTextbookIndex, cleanWord, lookup, parseDictFile, personLabel, splitClitics, type DictMap, type FormsMap } from '../../src/lib/dict/dict';
import type { VerbObj } from '../../src/lib/spanish/verbs';
import type { Word } from '../../src/lib/spanish/vocab';

const DICT_JSON = {
  meta: { source: 'English Wiktionary via kaikki.org', license: 'CC BY-SA 4.0', built: '2026-10-28', model: 'test', entries: 7 },
  d: {
    fuera: [{ p: '副', s: [{ z: '在外面；向外' }] }],
    ser: [{ p: '动', s: [{ z: '是' }, { z: '（事件）发生；举行' }] }],
    ir: [{ p: '动', s: [{ z: '去；前往', t: ['不及物'] }, { z: '离开；走掉', t: ['代词式'] }] }],
    hablar: [{ p: '动', s: [{ z: '说；讲' }] }],
    casa: [{ p: '名', g: 'f', s: [{ z: '房子；家' }] }],
    caso: [{ p: '名', g: 'm', s: [{ z: '情况；案例' }] }],
    levantar: [{ p: '动', s: [{ z: '举起；抬起', t: ['及物'] }, { z: '起床', t: ['代词式'] }] }],
    dar: [{ p: '动', s: [{ z: '给' }] }],
    tener: [{ p: '动', s: [{ z: '有' }] }],
    bonito: [{ p: '形', s: [{ z: '漂亮的', u: 1 }] }],
  },
};
const FORMS_JSON = {
  fuera: ['ser', 'ir', 'fuera'],
  da: ['dar'],
  tendría: ['tener'],
  fuese: [{ l: 'ser', t: ['first-person', 'imperfect', 'singular', 'subjunctive'] }],
};

const parsed = () => {
  const d = parseDictFile(DICT_JSON);
  const f = parseDictFile(FORMS_JSON);
  assert.equal(d.kind, 'dict');
  assert.equal(f.kind, 'forms');
  return { dict: (d as { d: DictMap }).d, forms: (f as { forms: FormsMap }).forms };
};

test('导入：认出词典和变形表，拿不准的义项保留标记', () => {
  const d = parseDictFile(DICT_JSON);
  assert.equal(d.kind, 'dict');
  if (d.kind !== 'dict') return;
  assert.equal(d.words, 10);
  assert.equal(d.meta.license, 'CC BY-SA 4.0');
  assert.equal(d.d.bonito[0].s[0].u, 1);
  const f = parseDictFile({ forms: FORMS_JSON });
  assert.equal(f.kind, 'forms');
  if (f.kind === 'forms') assert.deepEqual(f.forms.fuera.map((r) => r.l), ['ser', 'ir', 'fuera']);
  assert.throws(() => parseDictFile({ hello: { x: 1 } }), /认不出/);
  assert.throws(() => parseDictFile([1, 2]), /不是 JSON 对象/);
});

test('fuera：词条本身 + 两个动词原形，带变位说明', () => {
  const r = lookup('¿Fuera,', parsed())!;
  assert.equal(r.query, 'fuera');
  assert.deepEqual(r.candidates.map((c) => c.lemma), ['fuera', 'ser', 'ir']);
  const ser = r.candidates[1];
  assert.equal(ser.pos, '动');
  assert.ok(ser.parses.includes('虚拟式过去未完成时 · 第一/三人称单数'), ser.parses.join(' | '));
  assert.equal(r.candidates[0].parses.length, 0);
});

test('变形表带 kaikki 英文标签时按标签说明', () => {
  const r = lookup('fuese', parsed())!;
  assert.deepEqual(r.candidates[0].parses, ['虚拟式过去未完成时 · 第一人称单数']);
});

test('没有变形表也能倒推规则动词', () => {
  const { dict } = parsed();
  const r = lookup('hablaban', { dict })!;
  assert.equal(r.candidates[0].lemma, 'hablar');
  assert.deepEqual(r.candidates[0].parses, ['过去未完成时 · 第三人称复数']);
  const fut = lookup('hablaré', { dict })!;
  assert.equal(fut.candidates[0].lemma, 'hablar');
  assert.ok(fut.candidates[0].parses[0].startsWith('陈述式将来未完成时'));
});

test('附着代词：dámelo → dar，levantaos → levantar', () => {
  const r = lookup('dámelo', parsed())!;
  assert.equal(r.candidates[0].lemma, 'dar');
  assert.equal(r.candidates[0].clitics, 'me lo');
  assert.ok(r.candidates[0].parses.some((p) => p.startsWith('命令式 · 第二人称单数')), r.candidates[0].parses.join(' | '));
  const l = lookup('levantaos', { dict: parsed().dict })!;
  assert.equal(l.candidates[0].lemma, 'levantar');
  assert.ok(l.candidates[0].parses.includes('命令式 · 第二人称复数'), l.candidates[0].parses.join(' | '));
});

test('常用不规则形式、词根变音和拼写变化：时态不猜错', () => {
  const t = (f: string, l: string) => analyzeForm(f, l).map((x) => x.split(' · ')[0]);
  for (const [f, l, want] of [
    ['era', 'ser', '过去未完成时'], ['esté', 'estar', '虚拟式现在时'], ['dice', 'decir', '陈述式现在时'], ['quiera', 'querer', '虚拟式现在时'], ['hay', 'haber', '陈述式现在时'],
    ['entiendo', 'entender', '陈述式现在时'], ['duerme', 'dormir', '陈述式现在时'], ['pidió', 'pedir', '简单过去时'], ['elijo', 'elegir', '陈述式现在时'], ['sigo', 'seguir', '陈述式现在时'],
    ['utilice', 'utilizar', '虚拟式现在时'], ['busqué', 'buscar', '简单过去时'], ['conozca', 'conocer', '虚拟式现在时'],
  ]) assert.ok(t(f, l).includes(want), `${f} ← ${l}：${t(f, l).join('、')}`);
  assert.ok(!t('era', 'ser').includes('虚拟式过去未完成时'));
});

test('不规则词干：tendría 的条件式', () => {
  const r = lookup('tendría', parsed())!;
  assert.equal(r.candidates[0].lemma, 'tener');
  assert.deepEqual(r.candidates[0].parses, ['条件式 · 第一/三人称单数']);
});

test('名词复数不会被当成 -o 名词的阴性；形容词阴性可以', () => {
  const r = lookup('casas', { dict: parsed().dict })!;
  assert.deepEqual(r.candidates.map((c) => c.lemma), ['casa']);
  assert.deepEqual(r.candidates[0].parses, ['复数']);
  const adj = lookup('bonitas', { dict: parsed().dict })!;
  assert.equal(adj.candidates[0].lemma, 'bonito');
  assert.deepEqual(adj.candidates[0].parses, ['阴性复数']);
});

test('课本：词头释义与变位表', () => {
  const words: Word[] = [{ entryId: 'x', es: 'decir', cn: '说', type: 'tr.', conjugationNote: '', lesson: 1, rowInLesson: 1, senseIndex: 1, acceptedEs: ['decir'] }];
  const verbs: VerbObj[] = [
    {
      verb: 'decir',
      meaning: '说',
      indicative: ['digo', 'dices', 'dice', 'decimos', 'decís', 'dicen'],
      imperative: ['di', 'diga', 'digamos', 'decid', 'digan'],
      subjunctive: ['diga', 'digas', 'diga', 'digamos', 'digáis', 'digan'],
      preterite: ['dije', 'dijiste', 'dijo', 'dijimos', 'dijisteis', 'dijeron'],
      imperfect: ['decía', 'decías', 'decía', 'decíamos', 'decíais', 'decían'],
      futureImperfect: ['diré', 'dirás', 'dirá', 'diremos', 'diréis', 'dirán'],
      gerund: ['diciendo'],
      participle: ['dicho'],
      isVerbPhrase: false,
    },
  ];
  const textbook = buildTextbookIndex(words, verbs);
  const r = lookup('dijeron', { textbook })!;
  assert.equal(r.candidates[0].lemma, 'decir');
  assert.deepEqual(r.candidates[0].textbook, ['说']);
  assert.deepEqual(r.candidates[0].parses, ['简单过去时 · 第三人称复数']);
  const di = lookup('di', { textbook })!;
  assert.ok(di.candidates[0].parses.includes('命令式 · 第二人称单数'));
  const diciendole = lookup('diciéndole', { textbook })!;
  assert.equal(diciendole.candidates[0].lemma, 'decir');
  assert.equal(diciendole.candidates[0].clitics, 'le');
});

test('小工具', () => {
  assert.equal(cleanWord('«¡Qué'), 'qué');
  assert.equal(cleanWord('123'), '');
  assert.equal(personLabel([0, 2]), '第一/三人称单数');
  assert.equal(personLabel([2, 5]), '第三人称单数；第三人称复数');
  assert.ok(splitClitics('vámonos').some((x) => x.base === 'vamos' && x.clitics === 'nos'));
  assert.deepEqual(analyzeForm('fuera', 'ir'), ['虚拟式过去未完成时 · 第一/三人称单数']);
  assert.deepEqual(analyzeForm('dijo', 'decir'), ['简单过去时 · 第三人称单数']);
});

test('查不到时返回空候选，不抛错', () => {
  const r = lookup('xyzzy', parsed())!;
  assert.equal(r.candidates.length, 0);
  assert.equal(lookup('  ', parsed()), null);
});

test('和 JS 内置属性同名的词（constructor、toString）不会出错', () => {
  const p = parseDictFile({ d: { constructor: [{ p: '名', g: 'm', s: [{ z: '建造者；建筑商' }] }], hola: [{ p: '叹', s: [{ z: '你好' }] }] } });
  assert.equal(p.kind, 'dict');
  if (p.kind !== 'dict') return;
  assert.equal(p.words, 2);
  assert.equal(lookup('constructor', { dict: p.d })!.candidates[0].entries[0].s[0].z, '建造者；建筑商');
  assert.equal(lookup('toString', { dict: p.d })!.candidates.length, 0);
  const plain = JSON.parse(JSON.stringify(p.d));
  assert.equal(lookup('valueOf', { dict: plain })!.candidates.length, 0);
});
