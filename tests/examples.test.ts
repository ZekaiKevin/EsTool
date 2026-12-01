import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findForm, matchLibrary, pickExample, readExamplesFile } from '../src/lib/spanish/examples';
import { AppStore, BUILTIN_LIBRARY } from '../src/lib/db/store';
import { exportLibraryFile, parseLibraryFile, splitExamples } from '../src/lib/spanish/libraryFile';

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
