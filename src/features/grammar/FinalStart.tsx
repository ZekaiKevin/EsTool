// 期末模拟 · 选套：内置的几套课程期末单选（介词 10 + 综合 30），不需要 AI。右侧是本套往次成绩和开始按钮。
import { useRef } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { PAPERS, ROMAN, paperTotals } from '../../lib/ai/exam';
import { FINAL_SET_COUNT, finalName } from '../../lib/ai/finalExam';
import { Card, Kbd, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { useEnterToStart } from '../setupParts';
import { MobileStartBar } from '../PartsCard';
import { prefsOf } from './GrammarSetup';
import { Spark, fmtDate, fmtScore } from './ExamStart';
import { examHistory, startFinal, useExam } from './exam';

export const FinalStart = () => {
  const s = useSettings();
  const g = prefsOf(s.grammar);
  const set = Math.min(g.finalSet ?? 0, FINAL_SET_COUNT - 1);
  const spec = PAPERS.final;
  const totals = paperTotals(spec);
  const running = useExam();
  const aside = useRef<HTMLElement>(null);
  const all = useDerived(() => examHistory('final'), []);
  const history = all.filter((h) => (h.exam!.set ?? 0) === set);
  const bestOf = (n: number) => {
    const hs = all.filter((h) => (h.exam!.set ?? 0) === n);
    return hs.length ? Math.max(...hs.map((h) => h.exam!.score)) : null;
  };
  const setSet = (n: number) => store.updateSettings({ grammar: { ...g, finalSet: n } as never });

  const ongoing = running && running.paper === 'final' && running.set === set ? running : null;
  const answered = ongoing ? Object.values(ongoing.answers).filter((v) => v.trim()).length : 0;

  const start = async () => {
    if (ongoing) return navigate('/grammar/exam');
    if (running && Object.values(running.answers).some((v) => v.trim()) && !(await confirmDialog({ title: `放弃未完成的${running.paper === 'final' ? running.title : PAPERS[running.paper].name}？`, confirmText: '放弃' }))) return;
    startFinal(set);
    navigate('/grammar/exam');
  };
  const restart = async () => {
    if (answered && !(await confirmDialog({ title: '重新开始这一套？', body: `已答的 ${answered} 题不会保存。`, confirmText: '重新开始' }))) return;
    startFinal(set);
    navigate('/grammar/exam');
  };
  useEnterToStart(() => void start(), true);

  const max = totals.count;
  const best = history.length ? Math.max(...history.map((h) => h.exam!.score)) : null;
  const label = ongoing ? `继续作答 · 已答 ${answered}` : `开始${finalName(set)}`;

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        <div role="radiogroup" aria-label="试卷" className="intro grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-3">
          {Array.from({ length: FINAL_SET_COUNT }, (_, n) => {
            const on = n === set;
            const b = bestOf(n);
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setSet(n)}
                className={cx(
                  'press flex min-h-[120px] cursor-pointer flex-col justify-between gap-4 rounded-[20px] border-[1.5px] p-5 text-left',
                  on ? 'border-hero bg-hero text-hero-ink' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="text-[22px] leading-tight font-black tracking-[0.02em]">{finalName(n)}</span>
                  <span aria-hidden className={cx('grid size-[22px] shrink-0 place-items-center rounded-full border-2', on ? 'border-hero-ink' : 'border-line-strong')}>
                    <span className={cx('size-2.5 rounded-full transition-transform duration-(--dur-glide) ease-(--spring-glide)', on ? 'scale-100 bg-hero-ink' : 'scale-0')} />
                  </span>
                </span>
                <span className={cx('tabular font-mono text-[13px] font-semibold', on ? 'text-hero-ink-2' : 'text-ink-3')}>{b != null ? `最高 ${fmtScore(b)} / ${max}` : `${max} 题`}</span>
              </button>
            );
          })}
        </div>

        <Card as="section" aria-labelledby="final-parts-h" className="intro overflow-hidden p-0 [animation-delay:50ms]">
          <h2 id="final-parts-h" className="px-5 pt-4.5 pb-3 text-[15px] font-bold sm:px-6">
            卷面
          </h2>
          {spec.sections.map((sec, i) => (
            <div key={sec.id} className="animate-rise flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-line px-5 py-4 sm:px-6" style={{ animationDelay: `${i * 50}ms` }}>
              <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-2 text-[15px] font-black text-ink-2">{ROMAN[i]}</span>
              <span className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
                <span className="text-base font-bold">{sec.name}</span>
                <span className="text-[13px] text-ink-3">{sec.form}</span>
              </span>
              <span className="flex flex-[1_1_180px] items-center gap-3">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="bar-grow block h-full rounded-full bg-accent" style={{ width: `${Math.round((sec.count / totals.count) * 100)}%` }} />
                </span>
                <span className="tabular min-w-[96px] text-right font-mono text-[13px] font-semibold text-ink-2">{sec.count} 题</span>
              </span>
            </div>
          ))}
          <div className="flex items-baseline justify-between border-t border-line bg-surface-2/40 px-5 py-3.5 sm:px-6">
            <span className="text-sm text-ink-3">合计</span>
            <span className="tabular font-mono text-sm font-semibold">{totals.count} 题</span>
          </div>
        </Card>
      </div>

      <aside ref={aside} className="intro flex min-w-0 flex-[1_1_300px] flex-col gap-5 rounded-[22px] bg-hero p-6 text-hero-ink [animation-delay:60ms] lg:sticky lg:top-8">
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-hero-ink-2">{finalName(set)} · 往次成绩</span>
          {best != null ? (
            <div className="flex items-baseline gap-2">
              <span className="tabular font-display text-[60px] leading-none font-bold tracking-[-0.04em]">{fmtScore(best)}</span>
              <span className="text-[15px] text-hero-ink-2">最高 · 满 {max} 题</span>
            </div>
          ) : (
            <span className="py-3 text-[15px] text-hero-ink-2">暂无记录</span>
          )}
        </div>
        <Spark values={history.slice(0, 8).map((h) => h.exam!.score).reverse()} max={max} />
        {history.length > 0 && (
          <ul className="-mt-2 flex flex-col">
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
                  <span className="tabular w-14 font-mono text-[13px] text-hero-ink-2">{fmtDate(h.t)}</span>
                  <span className="flex-1">{finalName(set)}</span>
                  <span className="tabular font-mono font-semibold">
                    {fmtScore(h.exam!.score)} / {max}
                  </span>
                  <IconChevronRight size={15} className="text-hero-ink-2" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={() => void start()} className="press flex min-h-[54px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90">
          {label}
          <Kbd tone="inverse">Enter</Kbd>
        </button>
        {ongoing && (
          <button type="button" onClick={() => void restart()} className="press -mt-2 min-h-10 cursor-pointer rounded-xl text-[13px] font-semibold text-hero-ink-2 hover:text-hero-ink">
            放弃并重新开始
          </button>
        )}
      </aside>
      <MobileStartBar watch={aside} label={label} onClick={() => void start()} big={ongoing ? undefined : totals.count} sub={ongoing ? '' : '题'} />
    </div>
  );
};
