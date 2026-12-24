// 句子翻译 · 成绩：平均分、过关句数、逐句复盘（展开看批改）、按考点、重练 / 再来一组。
import { useMemo, useState } from 'react';
import { navigate } from '../../app/router';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { DIR_LABEL, PASS, avgOf, passes, toggleOverride, type TransItem } from '../../lib/translate/model';
import { Card, cx, toast } from '../../components/ui';
import { IconChevronLeft } from '../../components/icons';
import { fmtDuration, RollNumber } from '../common';
import { Feedback, scoreTone } from './TranslateQuiz';
import { amendTrans, discardTrans, redoPool, startCourse, startTranslate, transConfigError, useTrans } from './run';
import { StarSaved } from '../mistakes/Star';
import { makeSavedTrans, transSavedId } from '../mistakes/saved';

export const TranslateReport = ({ s }: { s: Session }) => {
  const r = s.translate!;
  const running = useTrans();
  const [open, setOpen] = useState<number | null>(() => {
    const k = r.items.findIndex((x) => !x.grade || x.grade.score < PASS);
    return k >= 0 ? k : null;
  });
  // 报告过问题的句子不计分：总分、按考点、失分要点都不算它
  const counted = r.items.filter((x) => !x.flagged);
  const passed = counted.filter(passes).length;
  const topics = useMemo(() => {
    const m = new Map<string, TransItem[]>();
    for (const x of r.items) if (!x.flagged) m.set(x.s.topic, [...(m.get(x.s.topic) || []), x]);
    return [...m].map(([name, xs]) => ({ name, n: xs.length, avg: avgOf(xs) })).sort((a, b) => a.avg - b.avg);
  }, [r]);
  const missed = useMemo(() => r.items.flatMap((x) => (x.grade && !x.flagged && x.grade.was == null ? x.s.points.filter((_, i) => !x.grade!.points[i]?.ok).map((p) => p.hint) : [])), [r]);
  const course = r.course;
  const self = course?.grade === 'self';
  const courseRedo = course ? r.items.filter((x) => !x.flagged && (!x.grade || x.grade.score < PASS)).map((x) => x.s.id) : [];
  const redoN = course ? courseRedo.length : redoPool().length;
  const d = new Date(s.t);

  const again = async (redo: boolean) => {
    if (course) {
      if (!redo) return navigate('/translate');
      if (!self && transConfigError()) return toast(transConfigError(), 'bad');
      if (running) await discardTrans();
      const p = store.settings.translate;
      if (startCourse({ sel: [], scope: 'all', order: 'book', grade: course.grade, count: 0 }, p, courseRedo)) navigate('/translate/quiz');
      return;
    }
    const err = transConfigError();
    if (err) return toast(err, 'bad');
    if (running) await discardTrans();
    startTranslate(store.settings.translate, redo ? redoPool() : undefined);
    navigate('/translate/quiz');
  };
  const flag = (k: number) => {
    const flagged = !r.items[k].flagged;
    amendTrans(s, k, { flagged });
    toast(flagged ? '已报告，不计分' : '已撤销报告', 'ok');
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-4 border-b border-line bg-bg/90 px-4 py-3.5 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="回到翻译" onClick={() => navigate('/translate')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconChevronLeft />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-[15px] font-bold">{s.title} · 成绩</h1>
          <span className="truncate text-[13px] text-ink-3">
            {d.getMonth() + 1} 月 {d.getDate()} 日 · {course ? (self ? '自己对照' : 'AI 批改') : r.level === 8 ? '专八' : '专四'} · 用时 {fmtDuration(s.durationMs)}
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-9 sm:px-8">
        <section aria-label="总分" className="intro flex flex-wrap items-center gap-x-10 gap-y-6 rounded-[24px] bg-hero p-7 text-hero-ink sm:p-8">
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2.5" style={{ viewTransitionName: 'plan-bar' }}>
              <RollNumber text={self ? String(passed) : counted.length ? r.avg.toFixed(1) : '—'} className="font-display text-[96px] leading-[0.9] font-bold [--roll-lh:0.9]" />
              <span className="font-display text-[28px] font-semibold text-hero-ink-2">/ {self ? counted.length : 10}</span>
            </div>
            <span className="text-sm text-hero-ink-2">{self ? '记住了' : `平均分 · 过关 ${passed} / ${counted.length}`}</span>
          </div>
          <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1.5">
            {missed.length > 0 && (
              <>
                <span className="text-[13px] text-hero-ink-2">失分要点</span>
                <div className="flex flex-wrap gap-1.5">
                  {[...new Set(missed)].slice(0, 8).map((m) => (
                    <span key={m} className="rounded-full bg-hero-track px-3 py-1 text-[13px]">
                      {m}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="flex flex-[1_1_220px] flex-col gap-2.5">
            {redoN > 0 && (
              <button type="button" onClick={() => void again(true)} className="press min-h-[52px] cursor-pointer rounded-[14px] bg-hero-ink text-[15px] font-bold text-hero hover:opacity-90">
                {course ? `重练这组没过关的 ${redoN} 句` : `重练未过关的 ${redoN} 题`}
              </button>
            )}
            <button type="button" onClick={() => void again(false)} className="press min-h-[52px] cursor-pointer rounded-[14px] border border-hero-track text-[15px] font-medium text-hero-ink hover:bg-hero-track/40">
              {course ? '回到课内' : '再来一组'}
            </button>
          </div>
        </section>

        <div className="flex flex-wrap items-start gap-5">
          <Card as="section" aria-labelledby="tr-list-h" className="intro flex min-w-0 flex-[3_1_520px] flex-col p-6 [animation-delay:80ms]">
            <h2 id="tr-list-h" className="pb-2 text-base font-bold">
              逐题复盘
            </h2>
            {r.items.map((x, k) => {
              const on = open === k;
              return (
                <article key={k} className={cx('flex flex-col border-t border-line', x.flagged && 'opacity-60')}>
                  <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : k)} className="press flex cursor-pointer items-start gap-3 py-4 text-left">
                    <span className={cx('tabular w-10 shrink-0 font-display text-[22px] leading-none font-bold', x.grade ? scoreTone(x.grade.score) : 'text-ink-3')}>{x.grade ? (x.grade.self ? (x.grade.score >= PASS ? '✓' : '✗') : x.grade.score) : '—'}</span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        <span className="font-semibold">{DIR_LABEL[x.s.dir]}</span>· {x.s.course ? `第 ${x.s.course.lesson} 课 · 第 ${x.s.course.no} 句` : x.s.topic}
                        {x.s.origin === 'corpus' && <span className="rounded bg-ok-soft px-1 font-semibold text-ok">真实句子</span>}
                        {x.flagged && <span>· 不计分</span>}
                      </span>
                      <span lang={x.s.dir === 'zh-es' ? 'zh-CN' : 'es'} className={cx('text-[15.5px] leading-snug', x.s.dir === 'es-zh' && 'font-display')}>
                        {x.s.src}
                      </span>
                      {!on && <span className="truncate text-[13px] text-ink-3">{x.answer || (x.grade ? '没写' : '已跳过')}</span>}
                    </span>
                  </button>
                  {on && (
                    <div className="animate-rise flex flex-col gap-3 pb-5 pl-[52px]">
                      <Feedback it={x} />
                      {x.grade && (
                        <div className="-ml-2 flex flex-wrap items-center gap-1">
                          <StarSaved id={transSavedId(x.s.id)} make={() => makeSavedTrans(x)} />
                          {!x.flagged && !x.grade.self && (x.grade.was != null || !passes(x)) && (
                            <button type="button" onClick={() => amendTrans(s, k, { grade: toggleOverride(x.grade!) })} className="press min-h-9 w-fit cursor-pointer rounded-lg px-2 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink">
                              {x.grade.was != null ? '撤销改判' : '算我对'}
                            </button>
                          )}
                          <button type="button" onClick={() => flag(k)} className="press min-h-9 w-fit cursor-pointer rounded-lg px-2 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink">
                            {x.flagged ? '撤销报告' : '报告问题'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </Card>

          {topics.length > 1 && (
            <Card as="section" aria-labelledby="tr-topic-h" className="intro flex min-w-0 flex-[2_1_280px] flex-col gap-3.5 p-6 [animation-delay:140ms]">
              <h2 id="tr-topic-h" className="text-base font-bold">
                {course ? '按课次' : '按考点'}
              </h2>
              {topics.map((t) => (
                <div key={t.name} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm">
                    <span>
                      {t.name} <span className="text-ink-3">· {t.n} 题</span>
                    </span>
                    <span className={cx('tabular font-mono font-semibold', scoreTone(t.avg))}>{t.avg}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className={cx('bar-grow h-full rounded-full', t.avg >= PASS ? 'bg-accent' : 'bg-bad')} style={{ width: `${t.avg * 10}%` }} />
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      </main>
    </div>
  );
};
