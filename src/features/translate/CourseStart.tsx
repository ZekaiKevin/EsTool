// 翻译 · 课内：课本课后的中译西（设置 → 题库 → 导入「课内翻译」文件）。
// 选课本（单选 / 多选，和单词默写的词库一样）、每本的课次范围、范围、顺序、批改方式和题量。
import { useEffect, useRef, useState } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Button, Card, Kbd, Notice, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { CheckChip, LessonStrip, SectionHead, useEnterToStart } from '../setupParts';
import { lessonRangeLabel } from '../vocab/build';
import { Pills } from '../listen/ListenStart';
import { MobileStartBar } from '../PartsCard';
import { bank } from '../../lib/bank/store';
import { useBank } from '../bank/SourceCard';
import { booksOf, courseStats, pickCourse, type CourseSel } from '../../lib/translate/course';
import type { CourseEntry } from '../../lib/bank/model';
import type { CoursePrefs } from '../../lib/db/types';
import { courseSessions, discardTrans, loadTrans, startCourse, transConfigError, useTrans } from './run';

const DEFAULT: CoursePrefs = { books: [], multi: false, ranges: {}, scope: 'todo', order: 'book', grade: 'ai', count: 10 };

/** 一本课本的课次范围（和单词默写的课次条一样：点起点再点终点；快捷：最近一课 / 已学 / 全部） */
const BookLessons = ({
  all,
  book,
  title,
  range,
  onRange,
  anchor,
  onAnchor,
  scope,
}: {
  all: CourseEntry[];
  book: string;
  title: string;
  range: [number, number];
  onRange: (f: number, t: number) => void;
  anchor: number | null;
  onAnchor: (n: number | null) => void;
  scope: CoursePrefs['scope'];
}) => {
  const stats = courseStats(all, book);
  const [lo, hi] = [Math.min(...range), Math.max(...range)];
  const inR = stats.filter((x) => x.lesson >= lo && x.lesson <= hi);
  const n = inR.reduce((k, x) => k + x.n, 0);
  const todo = pickCourse(all, { sel: [{ book, from: lo, to: hi }], scope, order: 'book', n: 0 }).length;
  const tried = stats.filter((x) => x.tried > 0).map((x) => x.lesson);
  const lastSeen = tried.length ? tried[tried.length - 1] : null;
  const first = stats[0]?.lesson ?? 1;
  const last = stats[stats.length - 1]?.lesson ?? 1;
  const quick = [
    ...(lastSeen ? [{ label: `最近一课 · 第 ${lastSeen} 课`, f: lastSeen, t: lastSeen }] : []),
    ...(lastSeen && lastSeen > first ? [{ label: `已学 · ${first}–${lastSeen} 课`, f: first, t: lastSeen }] : []),
    ...(stats.length > 1 ? [{ label: `全部 ${stats.length} 课`, f: first, t: last }] : []),
  ];
  const pending = anchor !== null;
  const pick = (k: number) => {
    if (anchor === null) {
      onAnchor(k);
      onRange(k, k);
    } else {
      onRange(anchor, k);
      onAnchor(null);
    }
  };
  return (
    <div className="flex flex-col gap-3.5">
      <SectionHead
        title={title}
        aside={
          <div className="flex flex-wrap gap-1.5">
            {quick.map((q) => {
              const on = !pending && lo === q.f && hi === q.t;
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    onAnchor(null);
                    onRange(q.f, q.t);
                  }}
                  className={cx('press min-h-8 cursor-pointer rounded-full border px-3 text-[13px] font-medium', on ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong bg-surface text-ink-2 hover:text-ink')}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        }
      >
        <span aria-live="polite" className="text-[15px] font-semibold text-accent-strong">
          {lessonRangeLabel(lo, hi)}
        </span>
        {pending ? (
          <span className="flex items-center gap-1.5 text-[13px] text-accent-strong">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
            选择终点课 · Esc 取消
          </span>
        ) : (
          <span className="text-[13px] text-ink-3">
            {n} 句{scope !== 'all' && todo < n ? ` · ${todo} ${scope === 'todo' ? '没做对' : '做错过'}` : ''}
          </span>
        )}
      </SectionHead>
      <LessonStrip
        unit="句"
        pctLabel="做对"
        cells={stats.map((x) => ({ lesson: x.lesson, words: x.n, pct: x.tried ? Math.round((x.done / x.n) * 100) : null }))}
        from={range[0]}
        to={range[1]}
        anchor={anchor}
        onPick={pick}
        onCancel={() => onAnchor(null)}
      />
    </div>
  );
};

const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
};

export const CourseStart = () => {
  const s = useSettings();
  const active = useTrans();
  // 另一个分页的练习不在这里“继续”，开始新的时一样要确认
  const running = !!active?.course ? active : null;
  const aside = useRef<HTMLElement>(null);
  useBank();
  useEffect(() => {
    void loadTrans();
  }, []);
  const [anchor, setAnchor] = useState<{ book: string; n: number } | null>(null);
  const all = bank.list('course');
  const books = booksOf(all);
  const saved = { ...DEFAULT, ...s.translate.course };
  // 选了的书（导入后删掉的不算）；单选时只留第一本；一本都没选就选第一本
  let picked = (Array.isArray(saved.books) ? saved.books : []).filter((b) => books.includes(b));
  if (!saved.multi) picked = picked.slice(0, 1);
  if (!picked.length && books.length) picked = [books[0]];
  const c: CoursePrefs = { ...saved, books: picked, ranges: saved.ranges || {} };
  const set = (p: Partial<CoursePrefs>) => store.updateSettings({ translate: { course: { ...c, ...p } } });
  /** 每本书的范围：没设过就是全部课；超出这本书的课号收回来 */
  const rangeOf = (b: string): [number, number] => {
    const st = courseStats(all, b);
    const first = st[0]?.lesson ?? 1;
    const last = st[st.length - 1]?.lesson ?? 1;
    const r = c.ranges[b] ?? [first, last];
    const clamp = (x: number) => Math.min(last, Math.max(first, x));
    return [clamp(r[0]), clamp(r[1])];
  };
  const sel: CourseSel[] = picked.map((b) => {
    const [f, t] = rangeOf(b);
    return { book: b, from: f, to: t };
  });
  const pickBook = (b: string) => {
    setAnchor(null);
    if (!c.multi) return set({ books: [b] });
    const on = picked.includes(b);
    if (on && picked.length === 1) return;
    set({ books: on ? picked.filter((x) => x !== b) : books.filter((x) => x === b || picked.includes(x)) });
  };
  const pool = pickCourse(all, { sel, scope: c.scope, order: c.order, n: 0 }).length;
  const take = c.count > 0 ? Math.min(pool, c.count) : pool;
  const mine = all.filter((e) => picked.includes(e.book) && !e.flagged);
  const done = mine.filter((e) => e.attempts[e.attempts.length - 1]?.right === 1).length;
  const total = mine.length;
  const history = useDerived(() => courseSessions(), []);
  const aiErr = c.grade === 'ai' ? transConfigError() : '';
  const doneN = running ? running.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length : 0;
  const activeDone = active ? active.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length : 0;
  const empty = !take;

  const go = async () => {
    if (aiErr || empty) return;
    if (active && activeDone && !(await confirmDialog({ title: '放弃这组练习？', body: `已做的 ${activeDone} 题不会保存。`, confirmText: '放弃' }))) return;
    await discardTrans();
    if (startCourse({ ...c, sel }, s.translate)) navigate('/translate/quiz');
  };
  const start = () => (running ? navigate('/translate/quiz') : void go());
  useEnterToStart(start, (!aiErr && !empty) || !!running);

  if (!all.length) {
    return (
      <Card className="intro flex flex-col items-start gap-3 p-6">
        <h2 className="text-lg font-bold">题库里没有课内翻译</h2>
        <p className="text-sm text-ink-2">导入课本课后翻译的题库文件</p>
        <Button onClick={() => navigate('/settings')}>去导入</Button>
      </Card>
    );
  }

  const label = running ? `继续 · 已做 ${doneN} 题` : empty ? '这几课没有要做的' : `开始 ${take} 句`;
  const multi = picked.length > 1;

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        {books.length > 1 && (
          <section aria-label="课本" className="intro flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[15px] font-bold">课本</h2>
              <Pills
                label="课本选择方式"
                value={c.multi ? 'multi' : 'single'}
                onChange={(v) => {
                  setAnchor(null);
                  set(v === 'multi' ? { multi: true, books: books } : { multi: false });
                }}
                options={[
                  { value: 'single', label: '单选' },
                  { value: 'multi', label: '多选' },
                ]}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {books.map((b) => (
                <CheckChip key={b} on={picked.includes(b)} onClick={() => pickBook(b)} count={`${all.filter((e) => e.book === b).length} 句`}>
                  {b}
                </CheckChip>
              ))}
            </div>
          </section>
        )}

        <Card as="section" aria-label="课次" className="intro flex flex-col gap-7 p-5 sm:p-6">
          {picked.map((b) => (
            <BookLessons
              key={b}
              all={all}
              book={b}
              title={multi ? b : books.length > 1 ? '课次' : `课次 · ${b}`}
              range={rangeOf(b)}
              onRange={(f, t) => set({ ranges: { ...c.ranges, [b]: [f, t] } })}
              anchor={anchor?.book === b ? anchor.n : null}
              onAnchor={(n) => setAnchor(n === null ? null : { book: b, n })}
              scope={c.scope}
            />
          ))}
        </Card>

        <Card as="section" aria-label="范围和顺序" className="intro flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 [animation-delay:40ms] sm:px-6">
          <span className="w-12 shrink-0 text-[15px] font-bold">范围</span>
          <Pills
            label="范围"
            value={c.scope}
            onChange={(scope) => set({ scope })}
            options={[
              { value: 'todo', label: '没做对的' },
              { value: 'wrong', label: '做错过的' },
              { value: 'all', label: '全部' },
            ]}
          />
          <span className="ml-auto flex items-center gap-3">
            <span className="text-[15px] font-bold">顺序</span>
            <Pills
              label="顺序"
              value={c.order}
              onChange={(order) => set({ order })}
              options={[
                { value: 'book', label: '课本顺序' },
                { value: 'shuffle', label: '打乱' },
              ]}
            />
          </span>
        </Card>

        <Card as="section" aria-labelledby="course-grade" className="intro flex flex-col gap-3 px-5 py-4.5 [animation-delay:80ms] sm:px-6">
          <h2 id="course-grade" className="text-[15px] font-bold">
            批改
          </h2>
          <div role="radiogroup" aria-labelledby="course-grade" className="grid gap-2 sm:grid-cols-2">
            {(
              [
                { value: 'ai', name: 'AI 批改', desc: '对照课本译文打分，指出和课本不同的地方' },
                { value: 'self', name: '自己对照', desc: '不调 AI：显示课本译文，自己判记住没' },
              ] as const
            ).map((g) => {
              const on = c.grade === g.value;
              return (
                <button
                  key={g.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set({ grade: g.value })}
                  className={cx('press flex min-h-[72px] cursor-pointer flex-col gap-1.5 rounded-xl border-[1.5px] px-4 py-3 text-left', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-line-strong')}
                >
                  <span className={cx('text-[15px] font-bold', on ? 'text-accent-strong' : 'text-ink')}>{g.name}</span>
                  <span className="text-[13px] text-ink-3">{g.desc}</span>
                </button>
              );
            })}
          </div>
        </Card>

        {aiErr && !running && (
          <Notice tone="warn" action={<Button size="sm" variant="secondary" onClick={() => navigate('/settings')}>去设置</Button>}>
            {aiErr}
          </Notice>
        )}
      </div>

      <aside ref={aside} className="intro flex min-w-0 flex-[1_1_300px] flex-col gap-4 rounded-[22px] bg-hero p-6 text-hero-ink [animation-delay:60ms] lg:sticky lg:top-8">
        <span className="text-[13px] text-hero-ink-2">本组</span>
        <div className="flex items-baseline gap-2">
          <span className="tabular font-display text-[60px] leading-none font-bold tracking-[-0.04em]">{take}</span>
          <span className="text-[15px] text-hero-ink-2">句</span>
        </div>
        <div className="flex justify-between border-t border-hero-track pt-3.5 text-sm text-hero-ink-2">
          <span>课次</span>
          <span className="truncate text-right text-hero-ink">{multi ? `${picked.length} 本` : lessonRangeLabel(sel[0]?.from ?? 1, sel[0]?.to ?? 1)}</span>
        </div>
        <div className="flex items-center justify-between gap-3 text-sm text-hero-ink-2">
          <span>题量</span>
          <div role="radiogroup" aria-label="题量" className="flex rounded-[10px] bg-hero-track p-[3px]">
            {[10, 20, 0].map((n) => {
              const on = c.count === n;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set({ count: n })}
                  className={cx('press min-h-[34px] cursor-pointer rounded-lg px-3 text-[13px] font-bold', on ? 'bg-hero-ink text-hero' : 'text-hero-ink-2 hover:text-hero-ink')}
                >
                  {n || '全部'}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex justify-between text-sm text-hero-ink-2">
          <span>已掌握</span>
          <span className="tabular font-mono text-hero-ink">
            {done} / {total}
          </span>
        </div>
        {history.length > 0 && (
          <ul className="flex flex-col">
            {history.slice(0, 3).map((h) => (
              <li key={h.id}>
                <a
                  href={`#/result/${h.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/result/${h.id}`);
                  }}
                  className="press flex min-h-11 items-center gap-3 border-t border-hero-track text-sm"
                >
                  <span className="tabular w-12 font-mono text-[13px] text-hero-ink-2">{fmtDate(h.t)}</span>
                  <span className="flex-1 truncate">{h.title.replace('课内翻译 · ', '')}</span>
                  <span className="tabular font-mono text-[13px] font-semibold">
                    {h.right}/{h.total}
                  </span>
                  <IconChevronRight size={15} className="text-hero-ink-2" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          disabled={(!!aiErr || empty) && !running}
          onClick={start}
          className="press flex min-h-[54px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {label}
          <Kbd tone="inverse">Enter</Kbd>
        </button>
        {running && (
          <button type="button" onClick={() => void go()} disabled={!!aiErr || empty} className="press -mt-2 min-h-10 cursor-pointer rounded-xl text-[13px] font-semibold text-hero-ink-2 hover:text-hero-ink disabled:opacity-45">
            重新开始
          </button>
        )}
      </aside>
      <MobileStartBar watch={aside} label={label} disabled={(!!aiErr || empty) && !running} onClick={start} big={running || empty ? undefined : take} sub={running ? '未完成' : '句 · 课内'} />
    </div>
  );
};
