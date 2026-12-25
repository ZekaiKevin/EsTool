import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLibraryFile, exportLibraryFile } from '../../src/lib/spanish/libraryFile';
import { BUILTIN_LIBRARY } from '../../src/lib/db/store';
import { TEXTBOOK3_VOCAB, TEXTBOOK3_VERBS } from '../../tools/library/textbook3';

test('导出的词库文件（新格式）能原样导回', () => {
  const text = exportLibraryFile({ name: '第二册', data: BUILTIN_LIBRARY.data });
  const back = parseLibraryFile(text, '第二册.json');
  assert.deepEqual(back.data.lessons, BUILTIN_LIBRARY.data.lessons);
  assert.deepEqual(back.data.verbs, BUILTIN_LIBRARY.data.verbs);
  assert.equal(back.name, '第二册');
  assert.equal(back.issues.length, 0);
});

test('旧格式 .js 导入时转成新格式，和内置词库一致', () => {
  const js = `window.VocabRawData = ${JSON.stringify(TEXTBOOK3_VOCAB)};\nwindow.VerbRawData = ${JSON.stringify(TEXTBOOK3_VERBS)};\n`;
  const lib = parseLibraryFile(js, 'data3.js');
  assert.deepEqual(lib.data.lessons, BUILTIN_LIBRARY.data.lessons);
  assert.equal(lib.issues.filter((i) => !i.level).length, 0);
});

test('纯文本单词表 / 动词表也能导入；乱码文件给出明确错误', () => {
  assert.equal(parseLibraryFile('LECCIÓN 1\nhola,你好,interj.,\n', 'a.txt').data.lessons[0].words[0].es, 'hola');
  assert.ok(parseLibraryFile('hablar | 说 | hablo, hablas, habla, hablamos, habláis, hablan', 'b.txt').data.verbs.hablar);
  assert.throws(() => parseLibraryFile('随便写点什么', 'c.txt'), /没认出/);
  assert.throws(() => parseLibraryFile('{"format":"xiyu-library","version":3,"lessons":[]}', 'd.json'), /版本/);
});
