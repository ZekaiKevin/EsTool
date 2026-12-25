// 设置页共用的选择部件：单选卡片、课次条、勾选标签、右侧总结栏。
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { navigate } from '../../app/router';
import { Button, Kbd, Notice, cx, toneBg, toneText, RadioDot } from '../../components/ui';
import { IconCheck } from '../../components/icons';
import { tone } from '../../lib/db/stats';

/** 一组带说明和数量的单选卡片（比小分段按钮更容易看清选的是什么）。 */
export function RadioCards<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; name: string; desc?: string; badge?: ReactNode; badgeTone?: 'neutral' | 'bad' }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] sm:gap-2.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cx(
              'press flex min-h-14 cursor-pointer gap-3 rounded-[14px] border-[1.5px] px-3 py-3 text-left sm:px-4',
              o.desc ? 'items-start sm:min-h-[76px] sm:py-3.5' : 'items-center sm:min-h-[60px]',
              on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <RadioDot on={on} className={cx('hidden sm:grid', o.desc && 'mt-0.5')} />
            <span className="flex min-w-0 flex-col gap-1">
              <span className={cx('flex flex-col items-start gap-1 text-sm font-bold sm:flex-row sm:items-center sm:gap-2 sm:text-[15px]', on && 'text-accent-strong sm:text-ink')}>
                {o.name}
                {o.badge !== undefined && (
                  <span className={cx('tabular rounded-full px-2 py-px font-mono text-xs font-semibold', o.badgeTone === 'bad' ? 'bg-bad-soft text-bad' : 'bg-surface-2 text-ink-2')}>
                    {o.badge}
                  </span>
                )}
              </span>
              {o.desc && <span className="hidden text-[13px] leading-normal text-ink-3 sm:block">{o.desc}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 接口没配好：说缺什么，按钮直接到要改的那一页。每个开始页都用这一个 */
export const ConfigNotice = ({ error }: { error: string }) => (
  <Notice
    tone="warn"
    action={
      <Button size="sm" onClick={() => navigate(/语音/.test(error) ? '/settings/voice' : '/settings/ai')}>
        去设置
      </Button>
    }
  >
    {error}
  </Notice>
);

/** 设置卡片里的小标题行：标题 + 说明 + 右侧按钮 */
export const SectionHead = ({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) => (
  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="text-[15px] font-bold">{title}</h2>
      {children}
    </div>
    {aside}
  </div>
);

/** 带勾选框的标签：选中是浅底 + 勾，不是整块涂黑。 */
export const CheckChip = ({ on, onClick, children, count, title }: { on: boolean; onClick: () => void; children: ReactNode; count?: ReactNode; title?: string }) => (
  <button
    type="button"
    aria-pressed={on}
    title={title}
    onClick={onClick}
    className={cx(
      'press flex min-h-10 cursor-pointer items-center gap-2 rounded-[10px] border-[1.5px] pr-3 pl-2.5 text-sm font-medium',
      on ? 'border-accent bg-accent-soft/60 text-ink' : 'border-line-strong bg-surface text-ink-3 hover:text-ink',
    )}
  >
    <span aria-hidden className={cx('grid size-4 shrink-0 place-items-center rounded-[5px] border-[1.5px]', on ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface')}>
      {on && <IconCheck size={10} strokeWidth={4} />}
    </span>
    {children}
    {count !== undefined && <span className={cx('tabular font-mono text-xs', on ? 'text-accent-strong' : 'text-ink-3')}>{count}</span>}
  </button>
);

export interface LessonCell {
  lesson: number;
  words: number;
  pct: number | null;
}

/**
 * 课次条：点一课是起点，再点一课是终点，中间连成一条色带。
 * 每格同时显示词数和掌握度，选范围的时候就能看到哪几课最薄弱。
 */
export const LessonStrip = ({
  cells,
  from,
  to,
  anchor,
  onPick,
  onCancel,
  unit = '词',
  pctLabel = '掌握度',
}: {
  cells: LessonCell[];
  from: number;
  to: number;
  anchor: number | null;
  onPick: (lesson: number) => void;
  onCancel: () => void;
  /** 每课数量的单位：词 / 句 */
  unit?: string;
  pctLabel?: string;
}) => {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  useEffect(() => {
    if (anchor === null) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [anchor, onCancel]);
  return (
    <div role="group" aria-label="选择课次范围" className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
      {cells.map((c) => {
        const inR = c.lesson >= lo && c.lesson <= hi;
        const isEnd = inR && (c.lesson === lo || c.lesson === hi);
        const single = lo === hi;
        const t = tone(c.pct);
        return (
          <button
            key={c.lesson}
            type="button"
            aria-pressed={inR}
            aria-label={`第 ${c.lesson} 课，${c.words} ${unit}，${c.pct === null ? '未学' : `${pctLabel} ${c.pct}%`}`}
            onClick={() => onPick(c.lesson)}
            className={cx(
              'press flex min-h-[74px] cursor-pointer flex-col justify-between gap-1.5 border-[1.5px] px-2.5 pt-2.5 pb-2 text-left',
              !inR || single ? 'rounded-[10px]' : c.lesson === lo ? 'rounded-l-[10px] rounded-r-[4px]' : c.lesson === hi ? 'rounded-l-[4px] rounded-r-[10px]' : 'rounded-[4px]',
              isEnd ? 'border-accent bg-accent text-accent-ink' : inR ? 'border-accent/30 bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink hover:border-line-strong',
              anchor === c.lesson && 'ring-4 ring-accent/25',
            )}
          >
            <span className="flex items-baseline justify-between gap-1">
              <span className="font-display text-xl leading-none font-bold">{c.lesson}</span>
              <span className={cx('tabular font-mono text-[11px] font-semibold', isEnd ? 'text-accent-ink/85' : toneText(t))}>{c.pct === null ? '' : `${c.pct}%`}</span>
            </span>
            <span className="flex flex-col gap-1.5">
              <span className={cx('text-[11.5px]', isEnd ? 'text-accent-ink/80' : 'text-ink-3')}>{c.words} {unit}</span>
              <span className={cx('block h-[3px] overflow-hidden rounded-full', isEnd ? 'bg-accent-ink/25' : 'bg-surface-2')}>
                <span className={cx('block h-[3px]', isEnd ? 'bg-accent-ink' : toneBg(t))} style={{ width: `${c.pct ?? 0}%` }} />
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};

/** 右侧总结栏：本组题数（进入答题页时会飞到右上角的计数器）、选择汇总、开始按钮。 */
/** 元素是否在视野里（手机上用来决定浮动开始条要不要出来） */
export const useInView = (ref: RefObject<HTMLElement | null>) => {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return visible;
};

/** 手机上：深色总结栏在页面最底下，滚动时在标签栏上方浮一条“开始”，看到总结栏就收起（所有选卷页共用） */
export const FloatingStart = ({ hidden, big, sub, label, disabled, onClick }: { hidden: boolean; big?: ReactNode; sub?: string; label: string; disabled?: boolean; onClick: () => void }) => (
  <>
    <div
      aria-hidden={hidden}
      style={hidden ? undefined : { viewTransitionName: 'start-bar' }}
      className={cx(
        'fixed inset-x-3 bottom-[calc(65px+env(safe-area-inset-bottom))] z-20 flex items-center gap-3 rounded-2xl bg-hero py-2 pr-2 pl-4 text-hero-ink shadow-[0_8px_30px_rgb(0_0_0/0.25)] transition-[opacity,translate] duration-(--dur-fade) ease-(--ease-out) lg:hidden',
        hidden ? 'pointer-events-none translate-y-3 opacity-0' : 'translate-y-0 opacity-100',
      )}
    >
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        {big != null && <span className="tabular font-display text-2xl font-bold">{big}</span>}
        {sub && <span className="truncate text-[13px] text-hero-ink-2">{sub}</span>}
      </span>
      <button
        type="button"
        tabIndex={hidden ? -1 : 0}
        disabled={disabled}
        onClick={onClick}
        data-testid="mobile-start"
        className="press min-h-11 shrink-0 cursor-pointer rounded-xl bg-hero-ink px-5 text-[15px] font-bold text-hero disabled:cursor-not-allowed disabled:opacity-45"
      >
        {label}
      </button>
    </div>
    <div aria-hidden className="h-16 lg:hidden" />
  </>
);

export const SummaryPanel = ({
  total,
  unit = '题',
  minutes,
  rows,
  startLabel,
  onStart,
  disabledReason,
  note,
  children,
}: {
  total: number;
  unit?: string;
  minutes: number;
  rows: [string, ReactNode][];
  startLabel: string;
  onStart: () => void;
  disabledReason?: string;
  note?: ReactNode;
  children?: ReactNode;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const panelVisible = useInView(ref);
  return (
  <>
  <div ref={ref} className="intro flex flex-col gap-5 rounded-[22px] bg-hero p-6 text-hero-ink low:gap-3.5 low:p-5">
    <div className="flex flex-col gap-1">
      <span className="text-[13px] text-hero-ink-2">本组</span>
      <div className="flex items-baseline gap-2">
        <span style={{ viewTransitionName: 'count' }} className="tabular font-display text-[68px] leading-none font-bold tracking-[-0.04em] low:text-[48px]">
          {total}
        </span>
        <span className="text-base text-hero-ink-2">
          {unit} · 约 {minutes} 分钟
        </span>
      </div>
    </div>
    <div style={{ viewTransitionName: 'plan-bar' }} aria-hidden className="h-1.5 rounded-full bg-hero-track" />
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-[13.5px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-hero-ink-2">{k}</dt>
          <dd className="m-0 min-w-0 truncate text-right">{v}</dd>
        </div>
      ))}
    </dl>
    {children}
    <button
      type="button"
      disabled={!!disabledReason}
      onClick={onStart}
      className="press flex min-h-[52px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
    >
      {startLabel}
      <Kbd tone="inverse">Enter</Kbd>
    </button>
    {(disabledReason || note) && <span className={cx('-mt-1 text-xs leading-relaxed', disabledReason ? 'text-[#FF9A7A]' : 'text-hero-ink-2')}>{disabledReason || note}</span>}
  </div>
  <FloatingStart hidden={panelVisible} big={total} sub={disabledReason || `${unit} · 约 ${minutes} 分钟`} label={startLabel} disabled={!!disabledReason} onClick={onStart} />
  </>
  );
};

/** 深色总结栏里的小选项 */
export const HeroChip = ({ on, onClick, children, mono }: { on: boolean; onClick: () => void; children: ReactNode; mono?: boolean }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={cx(
      'press min-h-9 cursor-pointer rounded-[9px] border px-3 text-[13px] font-semibold',
      mono && 'tabular min-w-12 font-mono',
      on ? 'border-hero-ink bg-hero-ink text-hero' : 'border-hero-track text-hero-ink-2 hover:text-hero-ink',
    )}
  >
    {children}
  </button>
);

/**
 * 回车开始：焦点不在任何控件上时生效。
 * settle：页面打开后多久才算数。成绩页用，免得交最后一题时连按的回车把成绩跳过去。
 */
export const useEnterToStart = (start: () => void, enabled: boolean, settle = 0) => {
  const born = useRef(Date.now());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || e.repeat || !enabled || Date.now() - born.current < settle) return;
      const el = document.activeElement;
      if (el && el !== document.body) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      start();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
};
