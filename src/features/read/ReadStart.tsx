// 阅读 · 选卷：DELE A2 / B1、专四、专八四张卷卡，卷面结构，方式；右侧往次成绩、语料库情况和开始按钮。
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { PAPERS, paperTotal, type ReadPaper } from '../../lib/read/model';
import { corpusNow, corpusStats, corpusStore, loadCorpus } from '../../lib/read/corpus';
import { readScore } from '../../lib/read/grade';
import { Button, Card, Kbd, Notice, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { useEnterToStart } from '../setupParts';
import { PageHeader } from '../common';
import { Pills } from '../listen/ListenStart';
import { MobileStartBar, PartsCard, lastByPart, type Scope } from '../PartsCard';
import { discardRead, loadRead, planRead, readAnswered, readConfigError, readSessions, startRead, useRead } from './run';
import { sourceOf } from '../../lib/bank/model';
import { SourceCard, sourceLine, useBank } from '../bank/SourceCard';

const ORDER: ReadPaper[] = ['A2', 'B1', 'EEE4', 'EEE8'];
const MODE_NOTE = { exam: '不可查词', practice: '可查词' };
/** 卷名前后的空格：DELE B1 要和汉字隔开，专四不用 */
const spaced = (name: string) => (/^[A-Za-z]/.test(name) ? ` ${name} ` : name);

const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
};

export const Spark = ({ values, max }: { values: number[]; max: number }) => {
  if (values.length < 2) return null;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 256 + 2},${62 - (v / max) * 56}`).join(' ');
  return (
    <svg role="img" aria-label={`近 ${values.length} 次成绩：${values.join('、')}`} viewBox="0 0 260 66" preserveAspectRatio="none" className="h-16 w-full">
      <polyline points={pts} fill="none" stroke="var(--hero-accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="spark-draw" />
    </svg>
  );
};

export const DefaultBadge = ({ on }: { on?: boolean }) => (
  <span title="结构未核实" className={cx('rounded-md px-1.5 py-0.5 text-[11px] font-bold', on ? 'bg-warn/25 text-warn-line' : 'bg-warn-soft text-warn')}>
    默认
  </span>
);

export const ReadStart = () => {
  const s = useSettings();
  const p = s.read;
  const paper = PAPERS[p.paper];
  const totals = paperTotal(paper);
  const running = useRead();
  const aside = useRef<HTMLElement>(null);
  useSyncExternalStore(corpusStore.subscribe, corpusStore.version);
  const cs = corpusNow();
  const stats = cs ? corpusStats(cs) : null;
  const allSessions = useDerived(() => readSessions(p.paper), [p.paper]);
  const history = allSessions.filter((x) => x.read!.tasks.length === paper.tasks.length);
  const last = lastByPart(allSessions.map((x) => x.read!));
  const scope: Scope = p.scope ?? 'all';
  const picked = (p.pick?.[p.paper] || []).filter((id) => paper.tasks.some((t) => t.id === id));
  const only = scope === 'pick' ? paper.tasks.filter((t) => picked.includes(t.id)) : null;
  const toggle = (id: string) => setP({ pick: { ...(p.pick || {}), [p.paper]: picked.includes(id) ? picked.filter((x) => x !== id) : paper.tasks.map((t) => t.id).filter((x) => x === id || picked.includes(x)) } });
  useBank();
  const src = sourceOf(p.src);
  const plan = planRead({ paper: p.paper, only: only?.map((t) => t.id), source: src });
  const pickedN = plan.all.filter((t) => plan.picks.has(t.id)).length;
  const line = sourceLine(src.mode, pickedN, pickedN, plan.all.length, '部分');
  const configErr = plan.needAi ? readConfigError() : '';
  const empty = src.mode === 'bank' && !plan.specs.length;

  useEffect(() => {
    void loadRead();
    void loadCorpus();
  }, []);

  const setP = (patch: Partial<typeof p>) => store.updateSettings({ read: patch });
  const ongoing = running && running.paper === p.paper ? running : null;
  const max = totals.points ?? totals.count;
  const scoreOf = (x: (typeof history)[number]) => readScore(x.read!).shown;
  const best = history.length ? Math.max(...history.map(scoreOf)) : null;

  const start = async () => {
    if (ongoing) return navigate(ongoing.tasks.some((t) => t.status === 'ready') ? '/read/exam' : '/read/prep');
    if (configErr || empty || (only && !only.length)) return;
    if (running && readAnswered(running) && !(await confirmDialog({ title: `放弃未完成的${spaced(PAPERS[running.paper].name)}阅读？`, confirmText: '放弃' }))) return;
    startRead({ paper: p.paper, mode: p.mode, only: only?.map((t) => t.id), source: src });
    navigate('/read/prep');
  };
  const restart = async () => {
    if (ongoing && readAnswered(ongoing) && !(await confirmDialog({ title: '重新生成一套？', body: `已答的 ${readAnswered(ongoing)} 题不会保存。`, confirmText: '重新生成' }))) return;
    discardRead();
    if (configErr || empty) return;
    startRead({ paper: p.paper, mode: p.mode, only: only?.map((t) => t.id), source: src });
    navigate('/read/prep');
  };
  useEnterToStart(() => void start(), (!configErr && !empty && !(only && !only.length)) || !!ongoing);
  const short = src.mode === 'bank' && plan.specs.length < plan.all.length;
  const startLabel = ongoing
    ? `继续作答 · 已答 ${readAnswered(ongoing)}`
    : only && !only.length
      ? '选择题型'
      : empty
        ? '题库里没有'
        : short || only
          ? `开始 ${plan.specs.map((t) => t.no).join(' + ')}`
          : `开始${spaced(paper.name)}阅读`;
  const startDisabled = !ongoing && (!!configErr || empty || !!(only && !only.length));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="阅读" />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
          <div role="radiogroup" aria-label="试卷" className="intro grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
            {ORDER.map((id) => {
              const x = PAPERS[id];
              const on = id === p.paper;
              const tt = paperTotal(x);
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setP({ paper: id })}
                  className={cx('press flex min-h-[132px] cursor-pointer flex-col justify-between gap-4 rounded-[20px] border-[1.5px] p-5 text-left', on ? 'border-hero bg-hero text-hero-ink' : 'border-line bg-surface hover:border-line-strong')}
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <span className="font-display text-[28px] leading-none font-extrabold">{x.name}</span>
                        {!x.verified && <DefaultBadge on={on} />}
                      </span>
                      <span lang="es" className={cx('font-display text-[13px] font-semibold', on ? 'text-hero-ink-2' : 'text-ink-3')}>
                        {x.es}
                      </span>
                    </span>
                    <span aria-hidden className={cx('grid size-[22px] shrink-0 place-items-center rounded-full border-2', on ? 'border-hero-ink' : 'border-line-strong')}>
                      <span className={cx('size-2.5 rounded-full transition-transform duration-(--dur-glide) ease-(--spring-glide)', on ? 'scale-100 bg-hero-ink' : 'scale-0')} />
                    </span>
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="flex items-baseline gap-1">
                      <span className="tabular font-display text-[34px] leading-none font-bold tracking-[-0.03em]">{tt.count}</span>
                      <span className={cx('text-sm', on ? 'text-hero-ink-2' : 'text-ink-3')}>题</span>
                    </span>
                    {(x.minutes || tt.points) && (
                      <span className="flex items-baseline gap-1">
                        <span className="tabular font-display text-[34px] leading-none font-bold tracking-[-0.03em]">{x.minutes || tt.points}</span>
                        <span className={cx('text-sm', on ? 'text-hero-ink-2' : 'text-ink-3')}>{x.minutes ? '分钟' : '分'}</span>
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <PartsCard key={p.paper} headingId="rparts-h" parts={paper.tasks} scope={scope} onScope={(sc) => setP({ scope: sc })} picked={picked} onToggle={toggle} last={last} badge={!paper.verified ? <DefaultBadge /> : undefined} points={totals.points} minutes={paper.minutes} total={totals.count} />

          <Card as="section" aria-label="方式" className="intro flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 [animation-delay:100ms] sm:px-6">
            <span className="w-16 shrink-0 text-[15px] font-bold">方式</span>
            <Pills
              label="方式"
              value={p.mode}
              onChange={(mode) => setP({ mode })}
              options={[
                { value: 'exam', label: '考试' },
                { value: 'practice', label: '练习' },
              ]}
            />
            <span key={p.mode} className="animate-rise text-[13px] text-ink-3">
              {MODE_NOTE[p.mode]}
            </span>
          </Card>

          <SourceCard value={src} onChange={(v) => setP({ src: v })} line={line} className="[animation-delay:140ms]" />

          {configErr && !ongoing && (
            <Notice tone="warn" action={<Button size="sm" variant="secondary" onClick={() => navigate('/settings')}>去设置</Button>}>
              {configErr}
            </Notice>
          )}
        </div>

        <aside ref={aside} className="intro flex min-w-0 flex-[1_1_300px] flex-col gap-5 rounded-[22px] bg-hero p-6 text-hero-ink [animation-delay:60ms] lg:sticky lg:top-8">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] text-hero-ink-2">往次成绩</span>
            {best != null ? (
              <div className="flex items-baseline gap-2">
                <span className="tabular font-display text-[60px] leading-none font-bold tracking-[-0.04em]">{best}</span>
                <span className="text-[15px] text-hero-ink-2">
                  最高 · 满{paper.unit === '分' ? '分' : ''} {max}
                  {paper.unit === '题' ? ' 题' : ''}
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
                    <span className="flex-1">{h.read!.mode === 'exam' ? '考试' : '练习'}</span>
                    <span className="tabular font-mono font-semibold">
                      {scoreOf(h)} / {max}
                    </span>
                    <IconChevronRight size={15} className="text-hero-ink-2" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="press flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-hero-track px-3.5 text-left text-[13px] text-hero-ink-2 hover:text-hero-ink"
          >
            <span className="flex-1">{stats?.total ? `语料库 ${stats.total} 篇` : '未导入语料库'}</span>
            <IconChevronRight size={15} />
          </button>
          <button
            type="button"
            disabled={startDisabled}
            onClick={() => void start()}
            className="press flex min-h-[54px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {startLabel}
            <Kbd tone="inverse">Enter</Kbd>
          </button>
          {ongoing && (
            <button type="button" onClick={() => void restart()} className="press -mt-2 min-h-10 cursor-pointer rounded-xl text-[13px] font-semibold text-hero-ink-2 hover:text-hero-ink">
              放弃并重新生成
            </button>
          )}
        </aside>
      </div>
      <MobileStartBar watch={aside} label={startLabel} disabled={startDisabled} onClick={() => void start()} big={ongoing ? undefined : only ? only.reduce((k, t) => k + t.questions, 0) : totals.count} sub={ongoing ? paper.name : only ? `题 · ${only.length} 部分` : `题${paper.minutes ? ` · ${paper.minutes} 分钟` : ''}`} />
    </div>
  );
};
