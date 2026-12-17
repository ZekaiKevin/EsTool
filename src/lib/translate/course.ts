// 课内翻译：课本每课课后的中译西句子（Antigravity 整理成导入文件）。
// 导入文件 {format:'xiyu-bank', version:1, kind:'course', book, entries:[{lesson, no, zh, es, ref, alt?, note?}]}；
// 题库导出的完整条目（带 id、attempts）也认。练习时转成 TransSentence，走句子翻译的作答页和批改。
import type { CourseEntry } from '../bank/model';
import type { CourseRefFrom, TransSentence } from './model';

export type CourseScope = 'todo' | 'wrong' | 'all';
export type CourseOrder = 'book' | 'shuffle';

export const courseId = (book: string, lesson: number, no: number) => `c:${book}:${lesson}:${no}`;

const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};
const FROM: CourseRefFrom[] = ['book', 'teacher', 'ai'];

/** 导入文件 → 条目；格式不对的句子跳过（bad 计数）。同一课同一句出现两次，以后面的为准 */
export const normalizeCourseFile = (data: { book?: unknown; entries?: unknown[] }, now = Date.now()): { entries: CourseEntry[]; bad: number } => {
  const fileBook = str(data.book);
  const out = new Map<string, CourseEntry>();
  let bad = 0;
  for (const raw of Array.isArray(data.entries) ? data.entries : []) {
    const r = (raw || {}) as Record<string, unknown>;
    const book = str(r.book) || fileBook;
    const lesson = num(r.lesson);
    const no = num(r.no);
    const zh = str(r.zh);
    const es = str(r.es);
    if (!book || !lesson || !no || !zh || !es) {
      bad++;
      continue;
    }
    const ref = FROM.includes(r.ref as CourseRefFrom) ? (r.ref as CourseRefFrom) : 'ai';
    const alt = (Array.isArray(r.alt) ? r.alt : typeof r.alt === 'string' ? [r.alt] : []).map(str).filter((x) => x && x !== es);
    const note = str(r.note);
    const id = courseId(book, lesson, no);
    const e: CourseEntry = {
      id,
      kind: 'course',
      t: Number.isFinite(Number(r.t)) && Number(r.t) > 0 ? Number(r.t) : now + lesson * 1000 + no,
      model: str(r.model),
      source: 'book',
      attempts: Array.isArray(r.attempts) ? (r.attempts as CourseEntry['attempts']) : [],
      book,
      lesson,
      no,
      zh,
      es,
      ref,
      ...(alt.length ? { alt: [...new Set(alt)] } : {}),
      ...(note ? { note } : {}),
      ...(typeof r.flagged === 'number' ? { flagged: r.flagged } : {}),
    };
    out.set(id, e);
  }
  return { entries: [...out.values()], bad };
};

/** 最近一次作答：ok = 做对（7 分以上 / 自己判记住了） */
export const lastOf = (e: CourseEntry) => e.attempts[e.attempts.length - 1];
export const doneOf = (e: CourseEntry) => lastOf(e)?.right === 1;

export const inScope = (e: CourseEntry, scope: CourseScope) => (scope === 'all' ? true : scope === 'wrong' ? e.attempts.some((a) => a.right === 0) : !doneOf(e));

export const byBookOrder = (a: CourseEntry, b: CourseEntry) => a.lesson - b.lesson || a.no - b.no;

/** 按课次、范围挑句子；n = 0 表示全部 */
export const pickCourse = (all: CourseEntry[], o: { book: string; lessons: number[]; scope: CourseScope; order: CourseOrder; n: number }, rand = Math.random): CourseEntry[] => {
  const pool = all.filter((e) => e.book === o.book && o.lessons.includes(e.lesson) && !e.flagged && inScope(e, o.scope)).sort(byBookOrder);
  if (o.order === 'shuffle') {
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
  }
  const picked = o.n > 0 ? pool.slice(0, o.n) : pool;
  // 按课本顺序：挑出来的仍按课本排；打乱：就按打乱的
  return o.order === 'book' ? picked.sort(byBookOrder) : picked;
};

/** 每本书每课的句数和做对数 */
export const courseStats = (all: CourseEntry[], book: string) => {
  const m = new Map<number, { n: number; done: number }>();
  for (const e of all) {
    if (e.book !== book || e.flagged) continue;
    const s = m.get(e.lesson) || { n: 0, done: 0 };
    s.n++;
    if (doneOf(e)) s.done++;
    m.set(e.lesson, s);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([lesson, s]) => ({ lesson, ...s }));
};

export const booksOf = (all: CourseEntry[]) => [...new Set(all.map((e) => e.book))].sort((a, b) => a.localeCompare(b, 'zh'));

/** 条目 → 练习用的句子（要点用 note；没有就没有要点） */
export const toSentence = (e: CourseEntry): TransSentence => ({
  id: e.id,
  dir: 'zh-es',
  level: 4,
  src: e.zh,
  ref: e.es,
  ...(e.alt?.length ? { alt: e.alt.join(' / ') } : {}),
  points: e.note ? [{ k: e.note, hint: e.note }] : [],
  topic: `第 ${e.lesson} 课`,
  origin: 'bank',
  course: { book: e.book, lesson: e.lesson, no: e.no, from: e.ref },
});

/** 课次写成一句话：第 5、6、7 课 / 8 课 */
export const lessonsLine = (lessons: number[]) => {
  const s = [...lessons].sort((a, b) => a - b);
  if (!s.length) return '未选';
  if (s.length > 4) return `${s.length} 课`;
  return `第 ${s.join('、')} 课`;
};
