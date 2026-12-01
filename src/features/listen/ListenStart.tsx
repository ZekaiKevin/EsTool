// 听力 · 选卷：A2 / B1 两张卷卡、卷面结构、方式（考试 / 练习）、口音（B1）；右侧往次成绩和开始按钮。
import { useEffect, useRef } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { LEVELS, TASKS, totalQuestions, type ListenLevel } from '../../lib/listen/model';
import { Button, Card, Kbd, Notice, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { useEnterToStart } from '../setupParts';
import { PageHeader } from '../common';
import { MobileStartBar, PartsCard, lastByPart, type Scope } from '../PartsCard';
import { answeredCount, discardListen, listenConfigError, listenSessions, loadListen, planListen, startListen, useListen } from './run';
import { sourceOf } from '../../lib/bank/model';
import { SourceCard, sourceLine, useBank } from '../bank/SourceCard';

const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
};

const Spark = ({ values, max }: { values: number[]; max: number }) => {
  if (values.length < 2) return null;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 256 + 2},${62 - (v / max) * 56}`).join(' ');
  return (
    <svg role="img" aria-label={`近 ${values.length} 次成绩：${values.join('、')}`} viewBox="0 0 260 66" preserveAspectRatio="none" className="h-16 w-full">
      <polyline points={pts} fill="none" stroke="var(--hero-accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="spark-draw" />
    </svg>
  );
};

/** 胶囊式单选（和画布一致：灰底、选中项白底浮起） */
export const Pills = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) => (
  <div role="radiogroup" aria-label={label} className="flex rounded-xl bg-surface-2 p-1">
    {options.map((o) => {
      const on = o.value === value;
      return (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={on}
          onClick={() => onChange(o.value)}
          className={cx('press min-h-10 cursor-pointer rounded-[9px] px-[18px] text-sm transition-colors duration-200', on ? 'bg-surface font-bold text-ink shadow-[0_1px_2px_rgb(21_23_28/0.08)]' : 'font-medium text-ink-2 hover:text-ink')}
        >
          {o.label}
        </button>
      );
    })}
  </div>
);

const MODE_NOTE = { exam: '每段两遍', practice: '可重听 · 0.85×' };

export const ListenStart = () => {
  const s = useSettings();
  const p = s.listen;
  const level = p.level;
  const running = useListen();
  const aside = useRef<HTMLElement>(null);
  const all = useDerived(() => listenSessions(level), [level]);
  const history = all.filter((x) => x.listen!.tasks.length === TASKS[level].length);
  const last = lastByPart(all.map((x) => x.listen!));
  const n = totalQuestions(level);
  const scope: Scope = p.scope ?? 'all';
  const picked = (p.pick?.[level] || []).filter((id) => TASKS[level].some((t) => t.id === id));
  const only = scope === 'pick' ? TASKS[level].filter((t) => picked.includes(t.id)) : null;
  const toggle = (id: string) => setP({ pick: { ...(p.pick || {}), [level]: picked.includes(id) ? picked.filter((x) => x !== id) : TASKS[level].map((t) => t.id).filter((x) => x === id || picked.includes(x)) } });
  useBank();
  const src = sourceOf(p.src);
  const plan = planListen({ level, accent: p.accent, only: only?.map((t) => t.id), source: src });
  const pickedN = plan.all.filter((t) => plan.picks.has(t.id)).length;
  const line = sourceLine(src.mode, pickedN, pickedN, plan.all.length, '部分');
  /** 全部从题库来、录音也齐：不用调接口 */
  const configErr = plan.needAi || plan.needTts ? listenConfigError() : '';
  const empty = src.mode === 'bank' && !plan.specs.length;

  useEffect(() => {
    void loadListen();
  }, []);

  const setP = (patch: Partial<typeof p>) => store.updateSettings({ listen: patch });
  const ongoing = running && running.level === level ? running : null;

  const start = async () => {
    if (ongoing) return navigate(ongoing.tasks.some((t) => t.status === 'ready') ? '/listen/exam' : '/listen/prep');
    if (configErr || empty || (only && !only.length)) return;
    if (running && answeredCount(running) && !(await confirmDialog({ title: `放弃未完成的 ${running.level} 听力？`, confirmText: '放弃' }))) return;
    startListen({ level, mode: p.mode, accent: p.accent, only: only?.map((t) => t.id), source: src });
    navigate('/listen/prep');
  };
  const restart = async () => {
    if (ongoing && answeredCount(ongoing) && !(await confirmDialog({ title: '重新生成一套？', body: `已答的 ${answeredCount(ongoing)} 题不会保存。`, confirmText: '重新生成' }))) return;
    await discardListen();
    if (configErr || empty) return;
    startListen({ level, mode: p.mode, accent: p.accent, only: only?.map((t) => t.id), source: src });
    navigate('/listen/prep');
  };
  useEnterToStart(() => void start(), (!configErr && !empty && !(only && !only.length)) || !!ongoing);
  const short = src.mode === 'bank' && plan.specs.length < plan.all.length;
  const startLabel = ongoing
    ? `继续作答 · 已答 ${answeredCount(ongoing)}`
    : only && !only.length
      ? '选择题型'
      : empty
        ? '题库里没有'
        : short || only
          ? `开始 ${plan.specs.map((t) => t.no).join(' + ')}`
          : `开始 ${level} 听力`;
  const startDisabled = !ongoing && (!!configErr || empty || !!(only && !only.length));

  const best = history.length ? Math.max(...history.map((h) => h.right)) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="听力"
        aside={<span className="font-display rounded-[7px] bg-surface-2 px-2.5 py-1 text-[13px] font-semibold text-ink-2">DELE</span>}
      />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
          <div role="radiogroup" aria-label="级别" className="intro grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
            {LEVELS.map((l) => {
              const on = l.id === level;
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setP({ level: l.id as ListenLevel })}
                  className={cx(
                    'press flex min-h-[136px] cursor-pointer flex-col justify-between gap-4 rounded-[20px] border-[1.5px] p-5 text-left sm:min-h-[176px] sm:gap-5 sm:p-6',
                    on ? 'border-hero bg-hero text-hero-ink' : 'border-line bg-surface hover:border-line-strong',
                  )}
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex flex-col gap-1">
                      <span className="font-display text-[34px] leading-none font-extrabold tracking-[-0.01em]">{l.name}</span>
                      <span lang="es" className={cx('font-display text-[13.5px] font-semibold', on ? 'text-hero-ink-2' : 'text-ink-3')}>
                        {l.es}
                      </span>
                    </span>
                    <span aria-hidden className={cx('grid size-[22px] place-items-center rounded-full border-2', on ? 'border-hero-ink' : 'border-line-strong')}>
                      <span className={cx('size-2.5 rounded-full transition-transform duration-(--dur-glide) ease-(--spring-glide)', on ? 'scale-100 bg-hero-ink' : 'scale-0')} />
                    </span>
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                    <span className="flex items-baseline gap-1">
                      <span className="tabular font-display text-[40px] leading-none font-bold tracking-[-0.03em]">{totalQuestions(l.id as ListenLevel)}</span>
                      <span className={cx('text-sm', on ? 'text-hero-ink-2' : 'text-ink-3')}>题</span>
                    </span>
                    <span className="flex items-baseline gap-1">
                      <span className="tabular font-display text-[40px] leading-none font-bold tracking-[-0.03em]">40</span>
                      <span className={cx('text-sm', on ? 'text-hero-ink-2' : 'text-ink-3')}>分钟</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <PartsCard key={level} headingId="lparts-h" parts={TASKS[level]} scope={scope} onScope={(sc) => setP({ scope: sc })} picked={picked} onToggle={toggle} last={last} minutes={40} />

          <Card as="section" aria-label="方式" className="intro flex flex-col p-0 [animation-delay:100ms]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 sm:px-6">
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
            </div>
            {level === 'B1' && (
              <div className="animate-rise flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line px-5 py-4.5 sm:px-6">
                <span className="w-16 shrink-0 text-[15px] font-bold">口音</span>
                <Pills
                  label="口音"
                  value={p.accent}
                  onChange={(accent) => setP({ accent })}
                  options={[
                    { value: 'es', label: '西班牙' },
                    { value: 'mix', label: '拉美混合' },
                  ]}
                />
              </div>
            )}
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
                <span className="text-[15px] text-hero-ink-2">最高 · 共 {n} 题</span>
              </div>
            ) : (
              <span className="py-3 text-[15px] text-hero-ink-2">暂无记录</span>
            )}
          </div>
          <Spark values={history.slice(0, 8).map((h) => h.right).reverse()} max={n} />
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
                    <span className="flex-1">
                      {level} · {h.listen!.mode === 'exam' ? '考试' : '练习'}
                    </span>
                    <span className="tabular font-mono font-semibold">
                      {h.right} / {h.total}
                    </span>
                    <IconChevronRight size={15} className="text-hero-ink-2" />
                  </a>
                </li>
              ))}
            </ul>
          )}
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
      <MobileStartBar watch={aside} label={startLabel} disabled={startDisabled} onClick={() => void start()} big={ongoing ? undefined : only ? only.reduce((k, t) => k + t.questions, 0) : n} sub={ongoing ? '' : only ? `题 · ${only.length} 部分` : '题 · 40 分钟'} />
    </div>
  );
};
