// 翻译 · 课内：课本课后的中译西（设置 → 题库 → 导入「课内翻译」文件）。选课次、范围、顺序、批改方式和题量。
import { useEffect, useRef } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Button, Card, Kbd, Notice, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { useEnterToStart } from '../setupParts';
import { Pills } from '../listen/ListenStart';
import { MobileStartBar } from '../PartsCard';
import { bank } from '../../lib/bank/store';
import { useBank } from '../bank/SourceCard';
import { booksOf, courseStats, lessonsLine, pickCourse } from '../../lib/translate/course';
import type { CoursePrefs } from '../../lib/db/types';
import { courseSessions, discardTrans, loadTrans, startCourse, transConfigError, useTrans } from './run';

const DEFAULT: CoursePrefs = { book: '', lessons: [], scope: 'todo', order: 'book', grade: 'ai', count: 10 };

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
  const all = bank.list('course');
  const books = booksOf(all);
  const saved = { ...DEFAULT, ...s.translate.course };
  const book = books.includes(saved.book) ? saved.book : books[0] || '';
  const c: CoursePrefs = { ...saved, book };
  const set = (p: Partial<CoursePrefs>) => store.updateSettings({ translate: { course: { ...c, ...p } } });
  const stats = courseStats(all, book);
  const lessons = c.lessons.filter((l) => stats.some((x) => x.lesson === l));
  const pool = pickCourse(all, { ...c, lessons, n: 0 }).length;
  const take = c.count > 0 ? Math.min(pool, c.count) : pool;
  const done = stats.reduce((k, x) => k + x.done, 0);
  const total = stats.reduce((k, x) => k + x.n, 0);
  const history = useDerived(() => courseSessions(), []);
  const aiErr = c.grade === 'ai' ? transConfigError() : '';
  const doneN = running ? running.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length : 0;
  const activeDone = active ? active.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length : 0;
  const empty = !take;

  const go = async () => {
    if (aiErr || empty) return;
    if (active && activeDone && !(await confirmDialog({ title: '放弃这组练习？', body: `已做的 ${activeDone} 题不会保存。`, confirmText: '放弃' }))) return;
    await discardTrans();
    if (startCourse({ ...c, lessons }, s.translate)) navigate('/translate/quiz');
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

  const label = running ? `继续 · 已做 ${doneN} 题` : empty ? (lessons.length ? '这几课没有要做的' : '先选课次') : `开始 ${take} 句`;
  const toggle = (l: number) => set({ lessons: lessons.includes(l) ? lessons.filter((x) => x !== l) : [...lessons, l].sort((a, b) => a - b) });

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        <Card as="section" aria-labelledby="course-lessons" className="intro flex flex-col gap-4 px-5 py-4.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 id="course-lessons" className="text-[15px] font-bold">
              课次
            </h2>
            {books.length > 1 ? (
              <Pills label="课本" value={book} onChange={(b) => set({ book: b, lessons: [] })} options={books.map((b) => ({ value: b, label: b }))} />
            ) : (
              <span className="text-[13px] text-ink-3">{book}</span>
            )}
            <span className="ml-auto flex gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => set({ lessons: stats.map((x) => x.lesson) })}>
                全选
              </Button>
              <Button size="sm" variant="secondary" onClick={() => set({ lessons: [] })}>
                清空
              </Button>
            </span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
            {stats.map((x) => {
              const on = lessons.includes(x.lesson);
              return (
                <button
                  key={x.lesson}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(x.lesson)}
                  className={cx('press flex min-h-[74px] cursor-pointer flex-col justify-between gap-1 rounded-xl border-[1.5px] px-3 py-2.5 text-left', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-line-strong')}
                >
                  <span className={cx('text-[15px] font-bold', on ? 'text-accent-strong' : 'text-ink')}>第 {x.lesson} 课</span>
                  <span className="tabular font-mono text-xs text-ink-3">
                    {x.done}/{x.n}
                  </span>
                  <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-surface-2">
                    <span className="block h-full rounded-full bg-ok" style={{ width: `${Math.round((x.done / x.n) * 100)}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
          <span className="text-[13px] text-ink-3">数字是做对 / 总句数</span>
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
          <span className="text-hero-ink">{lessonsLine(lessons)}</span>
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
      <MobileStartBar watch={aside} label={label} disabled={(!!aiErr || empty) && !running} onClick={start} big={running || empty ? undefined : take} sub={running ? '' : '句 · 课内'} />
    </div>
  );
};
