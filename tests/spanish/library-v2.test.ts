import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTBOOK3_VOCAB, TEXTBOOK3_VERBS } from '../../tools/library/textbook3';
import { parseVocabData } from '../../src/lib/spanish/vocab';
import { parseVerbData } from '../../src/lib/spanish/verbs';
import { toVocab, toVerbs } from '../../src/lib/spanish/library';
import { fromLegacy } from '../../src/lib/spanish/libraryV2';
import { AppStore, BUILTIN_LIBRARY, vocabCardId } from '../../src/lib/db/store';
import { newSrs } from '../../src/lib/srs/fsrs';

test('内置词库换成新格式后：动词完全一样；单词只在三个带括号的词上更宽松', () => {
  assert.deepEqual(toVerbs(BUILTIN_LIBRARY.data), parseVerbData(TEXTBOOK3_VERBS));
  const a = Object.values(parseVocabData(TEXTBOOK3_VOCAB)).flat();
  const b = Object.values(toVocab(BUILTIN_LIBRARY.data)).flat();
  assert.equal(a.length, b.length);
  const changed: string[] = [];
  a.forEach((x, i) => {
    assert.equal(b[i].es, x.es);
    assert.equal(b[i].cn, x.cn);
    assert.equal(b[i].lesson, x.lesson);
    if ([...x.acceptedEs].sort().join('|') !== [...b[i].acceptedEs].sort().join('|')) changed.push(x.es);
  });
  assert.deepEqual(changed, ['ocurrírsele (a uno una cosa)', 'consistir (en)', 'en lugar de (en vez de)']);
  const enLugar = b.find((w) => w.es === 'en lugar de (en vez de)')!;
  assert.deepEqual(enLugar.acceptedEs.sort(), ['en lugar de', 'en vez de'], '旧版会接受 “en lugar de en vez de”');
});

test('第一册式的写法：不再把 “a”“Esp.”“mal” 当成答案，阴性形式算对', () => {
  const r = fromLegacy(
    'LECCIÓN 1\nbueno/a,好,adj.,\nquién/es,谁,pron.,\nordenador (Esp.),电脑（西班牙）,m.,\nquedarle a uno bien (mal),穿戴合适,-,-\n"lleno, na",满的,adj.,\nmío, a,我的,adj.,\nese/sa,那个,adj.,\n',
    '',
    { name: 't' },
  );
  const ws = Object.values(toVocab(r.library)).flat();
  const acc = (es: string) => ws.find((w) => w.entryId.endsWith(es))!.acceptedEs.sort();
  assert.deepEqual(acc('bueno'), ['buena', 'bueno']);
  assert.deepEqual(acc('quien'), ['quién', 'quiénes']);
  assert.deepEqual(acc('ordenador'), ['ordenador']);
  assert.deepEqual(acc('quedarle-a-uno-bien'), ['quedarle a uno bien', 'quedarle a uno mal']);
  assert.deepEqual(acc('lleno'), ['llena', 'lleno']);
  assert.deepEqual(acc('mio'), ['mía', 'mío']);
  assert.deepEqual(acc('ese'), ['esa', 'ese']);
  assert.equal(ws.find((w) => w.entryId.endsWith('ordenador'))!.type, 'm.(Esp.)');
});

test('旧备份导入：卡片和作答日志的旧编号换成新 id，词库转成新格式；再导一次不重复', () => {
  const s = new AppStore();
  const old = Object.values(parseVocabData(TEXTBOOK3_VOCAB)).flat().find((w) => w.es === 'despertarse')!;
  const card = (libId: string, entryId: string) => ({ id: vocabCardId(libId, entryId), kind: 'vocab', libId, srs: { ...newSrs(), reps: 2, last: 5 }, wrong: 1, lastWrong: 5, meta: { es: 'x', cn: 'y', type: 'm.', lesson: 1, entryId } });
  const backup = {
    app: 'xiyu-assistant',
    format: 1,
    libraries: [{ id: 'lib_x', name: '旧词库', vocab: 'LECCIÓN 1\nhola,你好,interj.,\nadiós,再见,interj.,\n', verb: '', createdAt: 1 }],
    cards: [card('default', old.entryId), card('lib_x', 'L01-R0002-S01')],
    logs: [{ t: 10, k: 'vocab', id: vocabCardId('default', old.entryId), v: 'right', g: 'verb', lib: 'default', lesson: 1 }],
  };
  s.importData(JSON.parse(JSON.stringify(backup)));
  assert.ok(s.cards.has('v::default::1-despertarse'));
  assert.ok(s.cards.has('v::lib_x::1-adios'));
  assert.equal((s.cards.get('v::lib_x::1-adios')!.meta as { entryId: string }).entryId, '1-adios');
  assert.equal(s.logs[0].id, 'v::default::1-despertarse');
  const lib = s.libraries.find((l) => l.id === 'lib_x')!;
  assert.ok(lib.data && !lib.vocab && lib.legacyIds);
  assert.equal(s.parsedLibrary(lib).words.length, 2);
  s.importData(JSON.parse(JSON.stringify(backup)));
  assert.equal(s.cards.size, 2);
  assert.equal(s.logs.length, 1);
});

test('升级时（读本地数据）：旧格式词库就地转换，卡片和日志换成新 id', () => {
  const s = new AppStore();
  const old = Object.values(parseVocabData(TEXTBOOK3_VOCAB)).flat().find((w) => w.es === 'examen')!;
  const id = vocabCardId('default', old.entryId);
  s.libraries.push({ id: 'lib_y', name: '旧', vocab: 'LECCIÓN 2\nsol,太阳,m.,\n', verb: '', createdAt: 1 } as never);
  s.cards.set(id, { id, kind: 'vocab', libId: 'default', srs: { ...newSrs(), reps: 3 }, wrong: 2, lastWrong: 1, meta: { es: 'examen', cn: '考试', type: 'm.', lesson: 1, entryId: old.entryId } });
  s.logs = [{ t: 1, k: 'vocab', id, v: 'wrong', g: 'noun' }];
  (s as unknown as { upgradeLibraries: () => void }).upgradeLibraries();
  const c = s.cards.get('v::default::1-examen')!;
  assert.equal(c.srs.reps, 3);
  assert.equal(c.wrong, 2);
  assert.equal(s.cards.has(id), false);
  assert.equal(s.logs[0].id, 'v::default::1-examen');
  assert.equal(s.parsedLibrary(s.libraries.find((l) => l.id === 'lib_y')!).words[0].entryId, '2-sol');
});
