// 统一导入：按内容认文件；“文件格式”里的每个示例都真的导得进去；AI 整理的文件只写题目也行；有问题全部列出来。
import test from 'node:test';
import assert from 'node:assert/strict';
import { importFiles, jsonBreak, pickFromFolder, problemText, sniff } from '../../src/lib/import';
import { FILE_FORMATS, formatText } from '../../src/lib/import/formats';
import { importBankFiles } from '../../src/lib/bank/io';
import { bank } from '../../src/lib/bank/store';
import { parseLibraryFile } from '../../src/lib/spanish/libraryFile';
import { readExamplesFile } from '../../src/lib/spanish/examples';
import { readConfuseFile } from '../../src/lib/spanish/confusables';
import { parseCorpusFile } from '../../src/lib/read/corpus';
import { parseDictFile } from '../../src/lib/dict/dict';
import { parseBankFile } from '../../src/lib/translate/bank';
import { normalizeCourseFile } from '../../src/lib/translate/course';
import { store } from '../../src/lib/db/store';

const json = (x: unknown, name = 'a.json', path = '') => {
  const f = new File([typeof x === 'string' ? x : JSON.stringify(x)], name, { type: 'application/json' });
  if (path) Object.defineProperty(f, 'webkitRelativePath', { value: path });
  return f;
};
const none = async () => null;
const item = (text: string, answer: string, options: string[], skill = 'prep') => ({ skill, text, gaps: [{ answer, options }], expl: '说明' });

test('认文件：看内容，不看文件名', () => {
  const kind = (x: unknown) => sniff(typeof x === 'string' ? x : JSON.stringify(x)).kind;
  assert.equal(kind({ format: 'xiyu-library', version: 2, lessons: [] }), 'library');
  assert.equal(kind({ format: 'xiyu-examples', items: {} }), 'examples');
  assert.equal(kind({ format: 'xiyu-confuse', items: {} }), 'confuse');
  assert.equal(kind({ format: 'xiyu-bank', entries: [] }), 'bank');
  assert.equal(kind({ app: 'xiyu-assistant', cards: [] }), 'backup');
  assert.equal(kind({ mistakeStorage: {} }), 'backup');
  assert.equal(kind({ d: { ser: [] } }), 'dict');
  assert.equal(kind({ venga: ['venir'], fuera: ['ser', 'ir'] }), 'dict');
  assert.equal(kind({ venga: [{ l: 'venir', t: ['subj'] }] }), 'dict');
  assert.equal(kind({ forms: { venga: 'venir' } }), 'dict');
  assert.equal(kind([{ dir: 'zh-es', src: '你好', ref: 'Hola' }]), 'bank');
  assert.equal(kind([{ title: 'a', text: 'b' }]), 'corpus');
  assert.equal(kind({ articles: [{ title: 'a', text: 'b' }] }), 'corpus');
  assert.equal(kind('LECCIÓN 1\nhola,你好,interj.,\n'), 'library');
  assert.equal(kind('window.VocabRawData = `LECCIÓN 1`;'), 'library');
});

test('认不出的说清楚为什么', () => {
  const err = (x: string) => sniff(x).error || '';
  assert.match(err(''), /空的/);
  assert.match(err('{"a": 1,}'), /JSON 有误（第 1 行）/);
  assert.match(err('{"a": [1, 2'), /不完整/);
  assert.match(err('{\n"a": 1,\n"b": oops\n}'), /第 3 行/);
  assert.match(err('{"format":"xiyu-foo"}'), /xiyu-foo/);
  assert.match(err('{"lunes":{"a":1}}'), /认不出/);
  assert.match(err('hola'), /认不出/);
  // 别的软件的配置文件：不能当成变形表，不然会把词典里的整张表换掉
  assert.match(err('{"name":"x","version":"1.0","description":"hi"}'), /认不出/);
  assert.match(err('{"apiKey":"k","baseUrl":"u"}'), /认不出/);
  assert.match(err('{"name":"hola","title":"libro"}'), /认不出/);
});

test('JSON 坏在哪儿：引号没转义、少逗号、多逗号都指到那一行', () => {
  const near = (x: string) => sniff(x).near || '';
  const quote = '{\n  "a": 1,\n  "zh": "他说"你好"。"\n}';
  assert.match(sniff(quote).error!, /第 3 行/);
  assert.match(near(quote), /“你”这里：.*"他说"你好/);
  assert.match(sniff('[\n{"a": 1}\n{"a": 2}\n]').error!, /第 3 行/);
  assert.match(sniff('{"a": [1, 2,\n]}').error!, /第 2 行/);
  // 好的 JSON 一路走到底
  for (const x of ['{"a": [1, -2.5e3, true, null, "\\u00e1\\n"], "b": {}}', '[]', ' {"c": []} ']) assert.equal(jsonBreak(x), x.length);
});

test('文件格式的示例：认得出，也都读得进去', () => {
  const by = Object.fromEntries(FILE_FORMATS.map((f) => [f.id, f]));
  for (const f of FILE_FORMATS) {
    const s = sniff(f.sample);
    assert.equal(s.kind, f.kind, f.label);
    assert.ok(formatText(f).includes(f.sample));
    assert.equal(f.notes.every((n) => (n.split('`').length - 1) % 2 === 0), true, `${f.label} 的反引号没成对`);
  }
  const parse = (id: string) => JSON.parse(by[id].sample);
  const lib = parseLibraryFile(by.library.sample, 'a.json');
  assert.deepEqual(lib.issues, []);
  assert.equal(readExamplesFile(parse('examples')).skipped, 0);
  assert.equal(Object.keys(readConfuseFile(parse('confuse')).items).length, 1);
  assert.equal(normalizeCourseFile(parse('course')).bad, 0);
  assert.equal(parseBankFile(parse('trans')).skipped, 0);
  assert.equal(parseDictFile(parse('dict')).kind, 'dict');
  const art = parse('corpus');
  art.articles[0].text = Array(30).fill('Los niños leen un cuento largo.').join(' ');
  assert.equal(parseCorpusFile(art).articles.length, 1);
});

test('语法试卷、听力试卷的示例导进题库；同一套再导入是更新，不会变成两套', async () => {
  for (const id of ['fgram', 'final']) {
    const f = FILE_FORMATS.find((x) => x.id === id)!;
    const before = bank.entries.size;
    const [r] = await importFiles([json(f.sample, `${id}.json`)], none);
    assert.equal(r.state, 'ok', r.text);
    assert.match(r.text, /已导入 1 套/);
    assert.equal(bank.entries.size, before + 1);
    const again = JSON.parse(f.sample);
    if (id === 'fgram') again.entries[0].content.mix[0].expl = '改过的解析';
    const [r2] = await importFiles([json(again)], none);
    assert.equal(bank.entries.size, before + 1, `${id} 重复导入多出了一套`);
    if (id === 'fgram') assert.match(r2.text, /更新 1 套/);
  }
});

test('一套里有几处问题就列几处，好的那套照样导入', async () => {
  const file = {
    format: 'xiyu-bank',
    kind: 'fgram',
    entries: [
      { set: 2020, course: '专四真题', content: { prep: [item('Salió ___ casa.', 'de', ['de', 'en', 'a'])], mix: [] } },
      { set: 2021, course: '专四真题', content: { prep: [item('Pienso ___ ti.', 'en', ['a', 'de', 'con'])], mix: [item('Hoy ___ y ___.', 'fui', ['fui', 'iba', 'voy'], 'past'), item('No hay ___.', 'nadie', ['nadie', 'alguien'], 'nada')] } },
    ],
  };
  const [r] = await importFiles([json(file, '真题.json')], none);
  assert.equal(r.state, 'part');
  assert.match(r.text, /已导入 1 套；跳过 1 套/);
  assert.deepEqual(r.problems, ['2021 年：介词第 1 题答案不在选项里', '2021 年：综合第 1 题题干里有 2 个空', '2021 年：综合第 2 题的考点“nada”不存在']);
  const text = problemText(r);
  assert.match(text, /《真题\.json》/);
  assert.equal(text.split('\n- ').length - 1, 3);
});

test('题库文件里格式不对的条目要算进“跳过”，不能悄悄丢掉', async () => {
  const r = await importBankFiles([json({ format: 'xiyu-bank', kind: 'all', entries: [{ kind: 'grammar', id: 'x' }, null, { set: 3 }] })]).catch((e: Error) => ({ text: e.message }));
  assert.match(r.text, /跳过 3 题（格式不对/);
});

test('一次选几种文件：先导词库再导例句，每个文件一行结果', async () => {
  const lib = { format: 'xiyu-library', version: 2, name: '导入测试', lessons: [{ n: 1, words: [{ id: '1-zumbar', es: 'zumbar', cn: ['嗡嗡响'], pos: ['intr'] }] }] };
  const ex = { format: 'xiyu-examples', version: 1, library: '导入测试', items: { '1-zumbar': [{ es: 'Las abejas zumban.', cn: '蜜蜂嗡嗡响。', w: 'zumban' }] } };
  const r = await importFiles([json(ex, '例句.json'), json({ x: 1 }, '别的.json'), json(lib, '词库.json')], async (f, text) => {
    const p = parseLibraryFile(text, f.name);
    store.addLibrary(p.name, p.data);
    return '已导入';
  });
  assert.deepEqual(r.map((x) => [x.name, x.kind, x.state]), [
    ['词库.json', 'library', 'ok'],
    ['例句.json', 'examples', 'ok'],
    ['别的.json', null, 'bad'],
  ]);
});

test('选整个存档文件夹：每天的备份只取最新一份，设置和笔记不单独导', () => {
  const f = (path: string) => json({}, path.split('/').pop()!, path);
  const got = pickFromFolder(
    ['存档/备份/西语助手备份-2026-12-01.json', '存档/备份/西语助手备份-2026-12-24.json', '存档/设置.json', '存档/错题本.md', '存档/练习记录/2026-12.md', '存档/题库/语法.json', '存档/题库/录音/a/b.ogg', '存档/.DS_Store'].map(f),
  ).map((x) => x.name);
  assert.deepEqual(got.sort(), ['b.ogg', '西语助手备份-2026-12-24.json', '语法.json'].sort());
  // 没有备份时，设置单独有用
  assert.deepEqual(pickFromFolder([f('存档/设置.json')]).map((x) => x.name), ['设置.json']);
  // 一个一个选的文件不受影响
  assert.equal(pickFromFolder([json({}, '备份1.json'), json({}, '备份2.json')]).length, 2);
});

test('整个存档文件夹：特意留下的备份也要，听力录音不当成题库录音', () => {
  const at = (path: string) => json({}, path.split('/').pop()!, `存档/${path}`);
  const files = ['备份/西语助手备份-2026-12-24.json', '备份/西语助手备份-2026-12-25.json', '备份/西语助手备份-2026-12-25-1830.json', '设置.json', '听力录音/2026-12-24 1010 DELE A2/T1-01.ogg', '题库/语法.json', '题库/录音/l_a/s1.ogg', '错题本.md'].map(at);
  assert.deepEqual(
    pickFromFolder(files).map((f) => f.name),
    ['西语助手备份-2026-12-25.json', '西语助手备份-2026-12-25-1830.json', '语法.json', 's1.ogg'],
  );
});

test('.gz 的题库和文章也能导', async () => {
  const gz = async (x: unknown, name: string) => new File([await new Response(new Blob([JSON.stringify(x)]).stream().pipeThrough(new CompressionStream('gzip'))).blob()], name);
  bank.entries.clear();
  const course = { format: 'xiyu-bank', version: 1, kind: 'course', book: '压缩的课本', entries: [{ lesson: 1, no: 1, zh: '你好。', es: 'Hola.', ref: 'book' }] };
  const [r] = await importFiles([await gz(course, 'course.json.gz')], none);
  assert.equal(r.state, 'ok');
  assert.match(r.text, /已导入 1 题/);
  // 文章：Node 里没有 IndexedDB，存不下；但不能说成“不是有效的 JSON”
  const [a] = await importFiles([await gz({ articles: [{ id: 'gz-1', title: 'Título', text: 'Texto del artículo. '.repeat(40) }] }, 'art.json.gz')], none);
  assert.equal(a.kind, 'corpus');
  assert.doesNotMatch(a.text, /有效的 JSON/);
});

test('同时选两份词典：只用后一份，前一份说明没导入', async () => {
  const dict = (w: string) => ({ d: { [w]: [{ p: '名', s: [{ z: '意思' }] }] } });
  const out = await importFiles([json(dict('uno'), '一.json'), json(dict('dos'), '二.json')], none);
  assert.deepEqual(out.map((r) => [r.name, r.state]), [['一.json', 'bad'], ['二.json', 'ok']]);
  assert.match(out[0].text, /二\.json/);
});
