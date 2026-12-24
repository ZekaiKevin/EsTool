// 模拟考试 · 选卷：只选专四卷 / 专八卷，卷面结构固定；右侧是往次成绩和开始按钮。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { validateSettings } from '../../lib/ai/client';
import { PAPERS, ROMAN, paperTotals, passageSizes, type PaperId } from '../../lib/ai/exam';
import { bank } from '../../lib/bank/store';
import { SourceCard, sourceLine, useBank } from '../bank/SourceCard';
import { Card, Kbd, Notice, confirmDialog, cx, toast } from '../../components/ui';
import { IconChevronRight, IconKey } from '../../components/icons';
import { useEnterToStart } from '../setupParts';
import { MobileStartBar } from '../PartsCard';
import { AiSettingsForm } from '../settings/AiSettingsForm';
import { prefsOf } from './GrammarSetup';
import { clearExam, examHistory, startExam, useExam } from './exam';
import { Pills } from '../listen/ListenStart';
import { corpusNow, corpusStore, loadCorpus } from '../../lib/read/corpus';

const ES: Record<PaperId, string> = { 4: 'EEE4 · Gramática y léxico', 8: 'EEE8 · Gramática y léxico', final: 'Examen final · Gramática' };

export const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
};
export const fmtScore = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** 往次成绩的走势线（从旧到新） */
export const Spark = ({ values, max }: { values: number[]; max: number }) => {
  if (values.length < 2) return null;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 256 + 2},${62 - (v / max) * 56}`).join(' ');
  return (
    <svg role="img" aria-label={`近 ${values.length} 次成绩：${values.map(fmtScore).join('、')}`} viewBox="0 0 260 66" preserveAspectRatio="none" className="h-16 w-full">
      <polyline points={pts} fill="none" stroke="var(--hero-accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="spark-draw" />
    </svg>
  );
};

export const ExamStart = () => {
  const s = useSettings();
  const g = prefsOf(s.grammar);
  const paper = g.paper;
  const spec = PAPERS[paper];
  const totals = paperTotals(spec);
  const running = useExam();
  const aside = useRef<HTMLElement>(null);
  const history = useDerived(() => examHistory(paper), [paper]);
  const configErr = validateSettings(s.ai);
  const [showConfig, setShowConfig] = useState(false);
  const setPaper = (p: PaperId) => store.updateSettings({ grammar: { ...g, paper: p } as never });
  useSyncExternalStore(corpusStore.subscribe, corpusStore.version);
  useEffect(() => {
    void loadCorpus();
  }, []);
  const corpusN = corpusNow()?.articles.length || 0;
  const useCorpus = g.passageSource === 'corpus' && corpusN > 0;

  useBank();
  const src = g.src!;
  // 题库能拿多少：单选按题数，短文按空数
  let pool = 0;
  let take = 0;
  if (src.mode !== 'ai') {
    for (const sec of spec.sections) {
      if (sec.kind === 'items') {
        const n = bank.grammarPool({ level: spec.level, exam: true }, src.scope).length;
        pool += n;
        take += Math.min(n, sec.count);
        continue;
      }
      const used = new Set<string>();
      for (const size of passageSizes(sec)) {
        const list = bank.passagePool({ paper, section: sec.id, size, corpus: useCorpus }, src.scope);
        pool += list.filter((e) => !used.has(e.id)).length * size;
        const hit = list.find((e) => !used.has(e.id));
        if (!hit) continue;
        used.add(hit.id);
        take += size;
      }
    }
  }
  const line = sourceLine(src.mode, pool, take, totals.count);

  const ongoing = running && running.paper === paper ? running : null;
  const answered = ongoing ? Object.values(ongoing.answers).filter((v) => v.trim()).length : 0;

  const start = async () => {
    if (ongoing) return navigate('/grammar/exam');
    if (src.mode === 'bank' && !take) return toast('题库里没有符合条件的题', 'bad');
    if (configErr && src.mode !== 'bank') {
      setShowConfig(true);
      return toast(`AI 未配置：${configErr}`, 'bad');
    }
    if (running && Object.values(running.answers).some((v) => v.trim()) && !(await confirmDialog({ title: `放弃未完成的${PAPERS[running.paper].name}？`, confirmText: '放弃' }))) return;
    startExam(paper, s.ai, { verify: g.verify, source: useCorpus ? 'corpus' : 'ai', bank: src });
    navigate('/grammar/exam');
  };
  const restart = async () => {
    if (answered && !(await confirmDialog({ title: '重新生成试卷？', body: `已答的 ${answered} 题不会保存。`, confirmText: '重新生成' }))) return;
    clearExam();
    if (configErr && src.mode !== 'bank') {
      setShowConfig(true);
      return toast(`AI 未配置：${configErr}`, 'bad');
    }
    startExam(paper, s.ai, { verify: g.verify, source: useCorpus ? 'corpus' : 'ai', bank: src });
    navigate('/grammar/exam');
  };
  useEnterToStart(() => void start(), true);

  const max = totals.points ?? totals.count;
  const scoreOf = (x: (typeof history)[number]) => x.exam!.score;
  const best = history.length ? Math.max(...history.map(scoreOf)) : null;
  const unit = totals.points != null ? '分' : '题';

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        <div role="radiogroup" aria-label="试卷" className="intro grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
          {([4, 8] as PaperId[]).map((id) => {
            const on = id === paper;
            const t = paperTotals(PAPERS[id]);
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setPaper(id)}
                className={cx(
                  'press flex min-h-[136px] cursor-pointer flex-col justify-between gap-4 rounded-[20px] border-[1.5px] p-5 text-left sm:min-h-[176px] sm:gap-5 sm:p-6',
                  on ? 'border-hero bg-hero text-hero-ink' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="flex flex-col gap-1">
                    <span className="text-[28px] leading-tight font-black tracking-[0.02em]">{PAPERS[id].name}</span>
                    <span lang="es" className={cx('font-display text-[13.5px] font-semibold', on ? 'text-hero-ink-2' : 'text-ink-3')}>
                      {ES[id]}
                    </span>
                  </span>
                  <span aria-hidden className={cx('grid size-[22px] place-items-center rounded-full border-2', on ? 'border-hero-ink' : 'border-line-strong')}>
                    <span className={cx('size-2.5 rounded-full transition-transform duration-(--dur-glide) ease-(--spring-glide)', on ? 'scale-100 bg-hero-ink' : 'scale-0')} />
                  </span>
                </span>
                <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                  <span className="flex items-baseline gap-1">
                    <span className="tabular font-display text-[40px] leading-none font-bold tracking-[-0.03em]">{t.count}</span>
                    <span className={cx('text-sm', on ? 'text-hero-ink-2' : 'text-ink-3')}>题</span>
                  </span>
                  {t.points != null && (
                    <span className="flex items-baseline gap-1">
                      <span className="tabular font-display text-[40px] leading-none font-bold tracking-[-0.03em]">{t.points}</span>
                      <span className={cx('text-sm', on ? 'text-hero-ink-2' : 'text-ink-3')}>分</span>
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <Card as="section" aria-labelledby="parts-h" className="intro overflow-hidden p-0 [animation-delay:50ms]">
          <h2 id="parts-h" className="px-5 pt-4.5 pb-3 text-[15px] font-bold sm:px-6">
            卷面
          </h2>
          <div key={paper}>
            {spec.sections.map((sec, i) => (
              <div key={sec.id} className="animate-rise flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-line px-5 py-4 sm:px-6" style={{ animationDelay: `${i * 50}ms` }}>
                <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-2 text-[15px] font-black text-ink-2">{ROMAN[i]}</span>
                <span className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
                  <span className="text-base font-bold">{sec.name}</span>
                  <span className="text-[13px] text-ink-3">
                    {sec.form}
                    {sec.points != null && ` · 每${sec.kind === 'passage' ? '空' : '题'} ${sec.points} 分`}
                  </span>
                </span>
                <span className="flex flex-[1_1_180px] items-center gap-3">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                    <span className="bar-grow block h-full rounded-full bg-accent" style={{ width: `${Math.round((sec.count / totals.count) * 100)}%` }} />
                  </span>
                  <span className="tabular min-w-[96px] text-right font-mono text-[13px] font-semibold text-ink-2">
                    {sec.count} {sec.kind === 'passage' ? '空' : '题'}
                    {sec.points != null && ` · ${sec.count * sec.points} 分`}
                  </span>
                </span>
              </div>
            ))}
          </div>
          <div className="flex items-baseline justify-between border-t border-line bg-surface-2/40 px-5 py-3.5 sm:px-6">
            <span className="text-sm text-ink-3">合计</span>
            <span className="tabular font-mono text-sm font-semibold">
              {totals.count} 题{totals.points != null && ` · ${totals.points} 分`}
            </span>
          </div>
        </Card>

        <Card as="section" aria-label="短文来源" className="intro flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 [animation-delay:100ms] sm:px-6">
          <span className="text-[15px] font-bold">短文</span>
          <Pills
            label="短文来源"
            value={useCorpus ? 'corpus' : 'ai'}
            options={[
              { value: 'ai', label: 'AI 生成' },
              { value: 'corpus', label: '真实文章' },
            ]}
            onChange={(v) => {
              if (v === 'corpus' && !corpusN) return toast('语料库为空（设置 → 阅读语料库）', 'bad');
              store.updateSettings({ grammar: { ...g, passageSource: v } as never });
            }}
          />
          {useCorpus && <span className="text-[13px] text-ink-3">语料库 {corpusN} 篇</span>}
        </Card>

        <SourceCard value={src} onChange={(v) => store.updateSettings({ grammar: { ...g, src: v } as never })} line={line} className="[animation-delay:150ms]" />

        {showConfig && (
          <Card className="animate-rise flex flex-col gap-5 p-6 sm:p-7">
            <div className="flex items-center gap-2.5">
              <IconKey />
              <h2 className="text-[17px] font-bold">AI 接口</h2>
            </div>
            {configErr && <Notice tone="warn">{configErr}</Notice>}
            <AiSettingsForm compact />
          </Card>
        )}
      </div>

      <aside ref={aside} className="intro flex min-w-0 flex-[1_1_300px] flex-col gap-5 rounded-[22px] bg-hero p-6 text-hero-ink [animation-delay:60ms] lg:sticky lg:top-8">
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-hero-ink-2">往次成绩</span>
          {best != null ? (
            <div className="flex items-baseline gap-2">
              <span className="tabular font-display text-[60px] leading-none font-bold tracking-[-0.04em]">{fmtScore(best)}</span>
              <span className="text-[15px] text-hero-ink-2">
                最高 · 满{unit === '分' ? '分' : ''} {max}
                {unit === '题' ? ' 题' : ''}
              </span>
            </div>
          ) : (
            <span className="py-3 text-[15px] text-hero-ink-2">暂无记录</span>
          )}
        </div>
        <Spark values={history.slice(0, 8).map(scoreOf).reverse()} max={max} />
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
                  <span className="flex-1">{spec.name}</span>
                  <span className="tabular font-mono font-semibold">
                    {fmtScore(scoreOf(h))} / {max}
                  </span>
                  <IconChevronRight size={15} className="text-hero-ink-2" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={() => void start()} className="press flex min-h-[54px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90">
          {ongoing ? `继续作答 · 已答 ${answered}` : `开始一套${spec.name}`}
          <Kbd tone="inverse">Enter</Kbd>
        </button>
        {ongoing && (
          <button type="button" onClick={() => void restart()} className="press -mt-2 min-h-10 cursor-pointer rounded-xl text-[13px] font-semibold text-hero-ink-2 hover:text-hero-ink">
            放弃并重新生成
          </button>
        )}
      </aside>
      <MobileStartBar watch={aside} label={ongoing ? `继续作答 · 已答 ${answered}` : `开始一套${spec.name}`} onClick={() => void start()} big={ongoing ? undefined : totals.count} sub={ongoing ? spec.name : `题${totals.points != null ? ` · ${totals.points} 分` : ''}`} />
    </div>
  );
};
