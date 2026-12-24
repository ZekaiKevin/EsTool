// 语法 · 期末模拟：选套（课程期末单选，介词 + 综合），不需要 AI；右侧这一套的往次成绩和开始按钮。
// 题目从题库来（设置 → 题库 → 导入「期末语法」文件）。
import { useRef } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { PAPERS, ROMAN, paperTotals } from '../../lib/ai/exam';
import { Button, Card, Kbd, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { useEnterToStart } from '../setupParts';
import { MobileStartBar } from '../PartsCard';
import { prefsOf } from './GrammarSetup';
import { Spark, fmtDate, fmtScore } from './ExamStart';
import { examHistory, finalGrammarEntries, startFinal, useExam } from './exam';
import { useBank } from '../bank/SourceCard';
import { setLabel, startSetLabel } from '../../lib/bank/model';

export const FinalGrammarStart = () => {
  const s = useSettings();
  const g = prefsOf(s.grammar);
  useBank();
  const sets = finalGrammarEntries();
  const cur = sets.find((e) => e.set === g.finalSet) || sets[0];
  const spec = PAPERS.final;
  const counts = cur ? [cur.content.prep.length, cur.content.mix.length] : [0, 0];
  const secs = spec.sections.map((sec, i) => ({ ...sec, count: counts[i] })).filter((sec) => sec.count);
  const totals = paperTotals({ ...spec, sections: secs });
  const running = useExam();
  const aside = useRef<HTMLElement>(null);
  const all = useDerived(() => examHistory('final'), []);
  const history = cur ? all.filter((h) => h.exam!.entryId === cur.id) : [];
  const bestOf = (id: string) => {
    const hs = all.filter((h) => h.exam!.entryId === id);
    return hs.length ? Math.max(...hs.map((h) => h.exam!.score)) : null;
  };
  const setSet = (n: number) => store.updateSettings({ grammar: { ...g, finalSet: n } as never });

  const ongoing = running && cur && running.entryId === cur.id ? running : null;
  const answered = ongoing ? Object.values(ongoing.answers).filter((v) => v.trim()).length : 0;

  const start = async () => {
    if (ongoing) return navigate('/grammar/exam');
    if (!cur) return;
    if (running && Object.values(running.answers).some((v) => v.trim()) && !(await confirmDialog({ title: `放弃未完成的${running.paper === 'final' ? running.title : PAPERS[running.paper].name}？`, confirmText: '放弃' }))) return;
    if (startFinal(cur.id)) navigate('/grammar/exam');
  };
  const restart = async () => {
    if (!cur) return;
    if (answered && !(await confirmDialog({ title: '重新开始这一套？', body: `已答的 ${answered} 题不会保存。`, confirmText: '重新开始' }))) return;
    if (startFinal(cur.id)) navigate('/grammar/exam');
  };
  useEnterToStart(() => void start(), !!cur);

  const max = totals.count;
  const best = history.length ? Math.max(...history.map((h) => h.exam!.score)) : null;
  const label = ongoing ? `继续作答 · 已答 ${answered}` : startSetLabel(cur?.set ?? 1);

  if (!cur) {
    return (
      <Card className="intro flex flex-col items-start gap-3 p-6">
        <h2 className="text-lg font-bold">题库里没有期末语法</h2>
        <p className="text-sm text-ink-2">导入「期末语法-15套.json」</p>
        <Button onClick={() => navigate('/settings')}>去导入</Button>
      </Card>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        <div role="radiogroup" aria-label="试卷" className="intro grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-3">
          {sets.map((e) => {
            const on = e.id === cur.id;
            const b = bestOf(e.id);
            const n = e.content.prep.length + e.content.mix.length;
            return (
              <button
                key={e.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={setLabel(e.set)}
                onClick={() => setSet(e.set)}
                className={cx(
                  'press flex min-h-[120px] cursor-pointer flex-col justify-between gap-4 rounded-[20px] border-[1.5px] p-5 text-left',
                  on ? 'border-hero bg-hero text-hero-ink' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="text-[22px] leading-tight font-black tracking-[0.02em]">{setLabel(e.set)}</span>
                  <span aria-hidden className={cx('grid size-[22px] shrink-0 place-items-center rounded-full border-2', on ? 'border-hero-ink' : 'border-line-strong')}>
                    <span className={cx('size-2.5 rounded-full transition-transform duration-(--dur-glide) ease-(--spring-glide)', on ? 'scale-100 bg-hero-ink' : 'scale-0')} />
                  </span>
                </span>
                <span className={cx('tabular font-mono text-[13px] font-semibold', on ? 'text-hero-ink-2' : 'text-ink-3')}>{b != null ? `最高 ${fmtScore(b)} / ${n}` : `${n} 题`}</span>
              </button>
            );
          })}
        </div>

        <Card as="section" aria-labelledby="final-parts-h" className="intro overflow-hidden p-0 [animation-delay:50ms]">
          <h2 id="final-parts-h" className="px-5 pt-4.5 pb-3 text-[15px] font-bold sm:px-6">
            卷面
          </h2>
          {secs.map((sec, i) => (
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
          <span className="text-[13px] text-hero-ink-2">{setLabel(cur.set)} · 往次成绩</span>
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
                  <span className="flex-1">{setLabel(cur.set)}</span>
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
      <MobileStartBar watch={aside} label={label} onClick={() => void start()} big={ongoing ? undefined : totals.count} sub={ongoing ? setLabel(cur.set) : '题'} />
    </div>
  );
};
