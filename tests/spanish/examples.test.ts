import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findForm, matchLibrary, pickExample, readExamplesFile, type Example } from '../../src/lib/spanish/examples';
import { buildHeadIndex, headForms, sameMeaning, sharedExamples } from '../../src/lib/spanish/sharedExamples';
import type { Word } from '../../src/lib/spanish/vocab';
import { AppStore, BUILTIN_LIBRARY } from '../../src/lib/db/store';
import { exportLibraryFile, parseLibraryFile, splitExamples } from '../../src/lib/spanish/libraryFile';

const file = (items: unknown, library = '') => ({ format: 'xiyu-examples', version: 1, library, items });

test('例句文件：不合格的句子跳过；w 找不到时句子留着、不高亮', () => {
  const r = readExamplesFile(
    file({
      '1-a': [
        { es: 'Dejé las llaves sobre la mesa.', cn: '我把钥匙放在桌上了。', w: 'sobre', sense: 0 },
        { es: 'Dejé las llaves sobre la mesa.', cn: '重复', w: 'sobre' },
        { es: '', cn: '缺西语' },
        { es: 'Hablamos sobre el viaje.', cn: '我们谈了旅行的事。', w: 'acerca' },
      ],
    }),
  );
  assert.equal(r.sentences, 2);
  assert.equal(r.skipped, 2);
  assert.equal(r.items['1-a'][1].w, undefined);
  assert.throws(() => readExamplesFile(file({})), /没有例句/);
  assert.throws(() => readExamplesFile({ format: 'xiyu-examples', version: 2, items: {} }), /版本/);
});

test('高亮按整词匹配，不分大小写；不会匹配到别的词里面', () => {
  assert.deepEqual(findForm('¡Hola! ¿Qué tal?', 'hola'), [1, 5]);
  assert.equal(findForm('Es una casa grande.', 'cas'), null);
  assert.deepEqual(findForm('Me di cuenta de que llovía.', 'me di cuenta'), [0, 12]);
});

test('每次复习换一句：按复习次数轮换', () => {
  const list = [{ es: 'a', cn: '1' }, { es: 'b', cn: '2' }, { es: 'c', cn: '3' }];
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => pickExample(list, n)!.ex.es), ['a', 'b', 'c', 'a', 'b']);
  assert.equal(pickExample([], 0), null);
});

test('例句文件挂到词 id 对得上的词库；同样多时按词库名', () => {
  const libs = [
    { lib: { id: 'x', name: '第一册', createdAt: 1 }, ids: new Set(['1-a', '1-b']) },
    { lib: { id: 'y', name: '第二册', createdAt: 2 }, ids: new Set(['1-a', '1-b', '1-c']) },
    { lib: { id: 'z', name: '第二册副本', createdAt: 3 }, ids: new Set(['1-a', '1-b', '1-c']) },
  ];
  const items = { '1-a': [], '1-b': [], '1-c': [] };
  assert.equal(matchLibrary(items, libs, '第二册')!.lib.id, 'y');
  assert.equal(matchLibrary(items, libs)!.lib.id, 'z', '没写名字：新导入的优先');
  assert.equal(matchLibrary({ '9-q': [], '9-r': [] }, libs), null);
});

test('导入例句、备份导出导入、词库导出导入都带着例句', () => {
  const s = new AppStore();
  const msg = s.importExamples(file({ '1-atareado': [{ es: 'Hoy estoy muy atareado.', cn: '我今天很忙。', w: 'atareado' }], 'zz-nada': [{ es: 'x y z w.', cn: '无' }] }, '默认词库（第二册）'));
  assert.match(msg, /导入 1 个词的 1 句例句，1 个词没对上/);
  assert.equal(s.examplesFor('default', '1-atareado')![0].w, 'atareado');
  const t = new AppStore();
  t.importData(JSON.parse(JSON.stringify(s.exportBackup())));
  assert.equal(t.examplesFor('default', '1-atareado')![0].es, 'Hoy estoy muy atareado.');
  const text = exportLibraryFile({ name: '二', data: BUILTIN_LIBRARY.data }, s.examples.get('default'));
  const back = splitExamples(parseLibraryFile(text, '二.json').data);
  assert.equal(back.examples['1-atareado'][0].es, 'Hoy estoy muy atareado.');
  assert.equal(back.data.lessons[0].words[0].ex, undefined, '词库本身不再带 ex');
});

const word = (entryId: string, es: string, cn: string, type: string): Word => ({ entryId, es, cn, type, conjugationNote: '', lesson: 1, rowInLesson: 1, senseIndex: 1, acceptedEs: [es] });
const pool = (own: string, w: Word, libs: Record<string, { w: Word; ex: Example[] }[]>) =>
  sharedExamples(own, w, buildHeadIndex(Object.entries(libs).map(([id, l]) => ({ id, words: l.map((x) => x.w) }))), (l, id) => libs[l]?.find((x) => x.w.entryId === id)?.ex).map((e) => e.es);

test('例句跨词库：词头写法不同也对得上；同义词写法不算同一个词', () => {
  assert.deepEqual(headForms('famoso, famosa'), ['famoso']);
  assert.deepEqual(headForms('producir(se)'), ['producir', 'producirse']);
  assert.deepEqual(headForms('consistir (en)'), ['consistir', 'consistir en']);
  const papa = { ...word('p', 'papa', '土豆', 'f.'), acceptedEs: ['papa', 'patata'] };
  assert.deepEqual(pool('a', papa, { a: [{ w: papa, ex: [] }], b: [{ w: word('q', 'patata', '土豆', 'f.'), ex: [{ es: 'Pelo una patata.', cn: '我削土豆。' }] }] }), []);
});

test('例句跨词库：意思对得上才共用（重叠、近义写法），不同义的不混', () => {
  assert.ok(sameMeaning({ cn: '著名的', type: 'adj.' }, { cn: '知名的', type: 'adj.' }));
  assert.ok(sameMeaning({ cn: '货币，硬币', type: 'f.' }, { cn: '硬币', type: 'f.' }));
  assert.ok(!sameMeaning({ cn: '票（西班牙）', type: 'm.' }, { cn: '纸币', type: 'm.' }));
  assert.ok(!sameMeaning({ cn: '权利', type: 'm.' }, { cn: '右边的', type: 'adj.' }));
  assert.ok(!sameMeaning({ cn: '在……上面', type: 'prep.' }, { cn: '在……之后', type: 'prep.' }));
});

test('例句跨词库：自己的和别处的轮着来，重复的句子只留一次；写了义项的按义项比', () => {
  const a = word('1', 'orden', '命令', 'f.');
  const libs = {
    a: [{ w: a, ex: [{ es: 'A1', cn: '1' }, { es: 'A2', cn: '2' }] }],
    b: [{ w: word('1', 'orden', '秩序；命令', 'm.;f.'), ex: [{ es: 'B-秩序', cn: '', sense: 0 }, { es: 'B1', cn: '', sense: 1 }, { es: 'A2', cn: '', sense: 1 }] }],
    c: [{ w: word('9', 'orden', '次序', 'm.'), ex: [{ es: 'C1', cn: '' }] }],
  };
  assert.deepEqual(pool('a', a, libs), ['A1', 'B1', 'A2']);
  // 自己没有例句：用别处的
  assert.deepEqual(pool('a', a, { ...libs, a: [{ w: a, ex: [] }] }), ['B1', 'A2']);
});

test('练习用的例句：导入第二本词库和它的例句后，两本里都有的词能看到对方的例句', () => {
  const s = new AppStore();
  const w = s.parsedLibrary(BUILTIN_LIBRARY).words.find((x) => x.entryId === '1-atareado')!;
  s.importExamples(file({ '1-atareado': [{ es: 'Hoy estoy muy atareado.', cn: '我今天很忙。', w: 'atareado' }] }, BUILTIN_LIBRARY.name));
  assert.deepEqual(s.practiceExamples('default', w).map((e) => e.es), ['Hoy estoy muy atareado.']);
  const lib = s.addLibrary('第三册', { ...BUILTIN_LIBRARY.data!, name: '第三册', lessons: [{ n: 7, words: [{ id: '7-atareado', es: 'atareado', fem: 'atareada', cn: ['忙碌的', '繁忙的'], pos: ['adj'] }] }], verbs: {} });
  s.setExamples(lib.id, { '7-atareado': [{ es: 'Siempre anda atareada.', cn: '她总是忙忙碌碌。', w: 'atareada' }] });
  assert.deepEqual(s.practiceExamples('default', w).map((e) => e.es), ['Hoy estoy muy atareado.', 'Siempre anda atareada.']);
  // 自己那份不变：导出、统计仍只算本词库的
  assert.equal(s.examplesFor('default', '1-atareado')!.length, 1);
  s.deleteLibrary(lib.id);
  assert.equal(s.practiceExamples('default', w).length, 1);
});
