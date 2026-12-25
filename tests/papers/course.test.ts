// 课内翻译：导入文件解析、再导入更新、按课次 / 范围挑句、批改提示词和解析。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importBankFiles } from '../../src/lib/bank/io';
import { bank } from '../../src/lib/bank/store';
import { courseId, courseLabel, courseStats, lessonsLine, normalizeCourseFile, pickCourse, toSentence } from '../../src/lib/translate/course';
import { buildGradePrompt, parseGrade } from '../../src/lib/translate/prompt';
import type { CourseEntry } from '../../src/lib/bank/model';

const BOOK = '现代西班牙语 第三册';
const file = (entries: unknown[], book = BOOK) => ({ format: 'xiyu-bank', version: 1, kind: 'course', book, entries });

test('课内翻译文件：必填项缺了跳过；alt 可以是字符串；ref 不认识当 ai；同一句以后面的为准', () => {
  const r = normalizeCourseFile(
    file([
      { lesson: 1, no: 1, zh: '他昨天没来。', es: 'Ayer no vino.', ref: 'book', alt: 'No vino ayer.', note: '简单过去时' },
      { lesson: 1, no: 2, zh: '缺译文', es: '' },
      { lesson: 0, no: 3, zh: '课次不对', es: 'x' },
      { lesson: 2, no: 1, zh: '第一版', es: 'Uno.', ref: 'xx' },
      { lesson: 2, no: 1, zh: '第二版', es: 'Dos.', ref: 'teacher', alt: ['Dos.', 'Otra.'] },
    ]),
  );
  assert.equal(r.bad, 2);
  assert.equal(r.entries.length, 2);
  const [a, b] = r.entries;
  assert.equal(a.id, courseId(BOOK, 1, 1));
  assert.deepEqual(a.alt, ['No vino ayer.']);
  assert.equal(a.note, '简单过去时');
  assert.equal(a.ref, 'book');
  assert.equal(b.zh, '第二版');
  assert.equal(b.ref, 'teacher');
  assert.deepEqual(b.alt, ['Otra.']);
});

test('课内翻译：导入进题库；再导入时句子以文件为准，作答记录保留', async () => {
  const { text: msg } = await importBankFiles([new File([JSON.stringify(file([{ lesson: 3, no: 1, zh: '原句', es: 'Original.', ref: 'book' }]))], 'course.json')]);
  assert.match(msg, /已导入 1 题/);
  const id = courseId(BOOK, 3, 1);
  bank.record(id, { t: 1, right: 0, total: 1, score: 3 });
  const fixed = async () => (await importBankFiles([new File([JSON.stringify(file([{ lesson: 3, no: 1, zh: '原句', es: 'Corregido.', ref: 'book', note: '改过' }]))], 'course.json')])).text;
  assert.equal(await fixed(), '已导入 0 题，更新 1 题');
  assert.equal(await fixed(), '已导入 0 题，合并 1 题的作答记录');
  const e = bank.get(id) as CourseEntry;
  assert.equal(e.es, 'Corregido.');
  assert.equal(e.note, '改过');
  assert.equal(e.attempts.length, 1);
});

const mk = (lesson: number, no: number, attempts: CourseEntry['attempts'] = []): CourseEntry => ({ id: courseId(BOOK, lesson, no), kind: 'course', t: 0, model: '', source: 'book', attempts, book: BOOK, lesson, no, zh: `${lesson}-${no}`, es: 'x', ref: 'book' });

test('课内翻译：按课本和课次范围挑句；课本顺序；题量；每课统计；几本书一起', () => {
  const ok = [{ t: 1, right: 1, total: 1 }];
  const bad = [{ t: 1, right: 0, total: 1 }];
  const all = [mk(2, 2), mk(1, 1, ok), mk(1, 2, bad), mk(1, 3), mk(2, 1, [...bad, ...ok]), mk(3, 1)];
  const ids = (xs: CourseEntry[]) => xs.map((e) => `${e.lesson}-${e.no}`);
  const one = [{ book: BOOK, from: 2, to: 1 }];
  assert.deepEqual(ids(pickCourse(all, { sel: one, scope: 'todo', order: 'book', n: 0 })), ['1-2', '1-3', '2-2']);
  assert.deepEqual(ids(pickCourse(all, { sel: one, scope: 'wrong', order: 'book', n: 0 })), ['1-2', '2-1']);
  assert.deepEqual(ids(pickCourse(all, { sel: one, scope: 'all', order: 'book', n: 3 })), ['1-1', '1-2', '1-3']);
  assert.equal(pickCourse(all, { sel: [{ book: BOOK, from: 1, to: 3 }], scope: 'all', order: 'shuffle', n: 0 }).length, 6);
  assert.deepEqual(courseStats(all, BOOK), [
    { lesson: 1, n: 3, done: 1, tried: 2 },
    { lesson: 2, n: 2, done: 1, tried: 1 },
    { lesson: 3, n: 1, done: 0, tried: 0 },
  ]);
  // 两本书：按选书的顺序排，再按课、句
  const B2 = '西班牙语阅读 第二册';
  const other = { ...mk(5, 1), id: courseId(B2, 5, 1), book: B2 };
  const both = pickCourse([...all, other], { sel: [{ book: B2, from: 5, to: 5 }, { book: BOOK, from: 3, to: 3 }], scope: 'all', order: 'book', n: 0 });
  assert.deepEqual(both.map((e) => `${e.book === B2 ? 'B2' : 'B1'}-${e.lesson}`), ['B2-5', 'B1-3']);
  assert.equal(courseLabel(both, true), `${B2} 第 5 课 + ${BOOK} 第 3 课`);
  assert.equal(courseLabel(pickCourse(all, { sel: one, scope: 'all', order: 'book', n: 0 }), false), '第 1–2 课');
  assert.equal(lessonsLine([7, 5, 6]), '第 5、6、7 课');
});

test('课内翻译批改：课本译文当标准答案、列出和课本不同的说法；AI 翻的只当参考', () => {
  const e = { ...mk(6, 5), zh: '要是你早点告诉我就好了。', es: 'Si me lo hubieras dicho antes.', note: '与过去事实相反的条件句' };
  const s = toSentence(e);
  assert.equal(s.course?.lesson, 6);
  assert.equal(s.points.length, 1);
  const p = buildGradePrompt(s, 'Si me dijeras antes.');
  assert.match(p, /课本译文（标准答案）/);
  assert.match(p, /variants/);
  const pa = buildGradePrompt(toSentence({ ...e, ref: 'ai' }), 'x');
  assert.match(pa, /只作参考/);
  assert.doesNotMatch(pa, /标准答案的关键结构/);
  const g = parseGrade({ points: [{ ok: false, note: '' }], errors: [], variants: [{ yours: 'recogerte', book: 'buscarte' }, { yours: 'a', book: 'a' }], corrected: 'x', score: 9, comment: '' }, s, 'Si me dijeras antes.');
  assert.ok(g);
  // 漏了要点：上限 8 分
  assert.equal(g!.score, 8);
  assert.deepEqual(g!.variants, [{ yours: 'recogerte', book: 'buscarte' }]);
});
