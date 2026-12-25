import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { navigate } from '../app/router';
import { useDerived } from '../app/hooks';
import { store } from '../lib/db/store';
import { rollCells, rollOffset, rollShare, rollTurns } from '../lib/score';
import type { Session } from '../lib/db/types';
import { Card, InfoTip, cx } from '../components/ui';
import { useAfterEnter } from '../components/motion';
import { IconChevronRight } from '../components/icons';

/** 页面标题。desc 只放一行事实（如“1,100 词”），说明性的话放进 tip 的小问号里。 */
export const PageHeader = ({ title, desc, tip, aside }: { title: string; desc?: ReactNode; tip?: ReactNode; aside?: ReactNode }) => (
  <header className="intro flex flex-wrap items-end justify-between gap-4">
    <div className="flex max-w-2xl flex-col gap-1.5">
      <h1 className="flex items-center gap-2.5 text-[30px] leading-tight font-bold tracking-[-0.01em] sm:text-[34px]">
        {title}
        {tip && <InfoTip label={`${title}：说明`}>{tip}</InfoTip>}
      </h1>
      {desc && <p className="text-[15px] leading-relaxed text-ink-3">{desc}</p>}
    </div>
    {aside}
  </header>
);

/** 顶栏实际多高，写进外层的 --hdr：手机上会折成两三行，下面跟着吸顶的条靠它定位 */
export const useHeaderHeight = () => {
  const wrap = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const h = head.current;
    const w = wrap.current;
    if (!h || !w) return;
    const set = () => w.style.setProperty('--hdr', `${h.offsetHeight}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set);
    ro.observe(h);
    return () => ro.disconnect();
  }, []);
  return { wrap, head };
};

export const Field = ({ label, hint, tip, children }: { label: string; hint?: ReactNode; tip?: ReactNode; children: ReactNode }) => (
  <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 text-[15px] font-bold">
        {label}
        {tip && <InfoTip label={`${label}：说明`}>{tip}</InfoTip>}
      </span>
      {hint && <span className="text-[13px] text-ink-3">{hint}</span>}
    </div>
    {children}
  </div>
);

const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`;

export const SelectBox = ({
  label,
  value,
  onChange,
  options,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  className?: string;
}) => (
  <select
    aria-label={label}
    value={value}
    disabled={disabled}
    onChange={(e) => onChange(e.target.value)}
    className={cx(
      'min-h-11 cursor-pointer appearance-none rounded-[10px] border border-line-strong bg-surface bg-[length:14px] bg-[right_12px_center] bg-no-repeat py-2 pr-9 pl-3.5 text-[15px] font-medium text-ink disabled:opacity-50',
      className,
    )}
    style={{ backgroundImage: CHEVRON }}
  >
    {options.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))}
  </select>
);

const fmtWhen = (t: number) => {
  const d = new Date(t);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const yest = new Date(today.getTime() - 86400000).toDateString() === d.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return sameDay ? `今天 ${hm}` : yest ? `昨天 ${hm}` : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
};

/** 一组练了什么：单词先写课次（当前词库的不重复写名字），免得几行看起来一样 */
const briefOf = (s: Session) =>
  s.kind !== 'vocab'
    ? s.subtitle || s.title
    : (s.subtitle || s.title)
        .split(' + ')
        .map((x) => {
          const [lib, range] = x.split(/ · (?=第 )/);
          return !range ? x : lib === store.currentLibrary.name ? range : `${range} · ${lib}`;
        })
        .join('、');
const DIRS = /中 → 西|西 → 中|混合/;

/** match：只列这一类（compareKey 相同）；except：不列这一类 */
export const RecentSessions = ({ kind, match, except }: { kind: Session['kind']; match?: string; except?: string }) => {
  const list = useDerived(() => store.sessions.filter((s) => s.kind === kind && !s.exam && (!match || s.compareKey === match) && (!except || s.compareKey !== except)).slice(0, 5), [kind, match, except]);
  if (!list.length) return null;
  return (
    <Card className="intro flex flex-col gap-2 p-6">
      <span className="text-[13px] text-ink-3">最近练习</span>
      <ul className="-mx-2 flex flex-col">
        {list.map((s) => {
          const pct = s.total ? Math.round((s.right / s.total) * 100) : 0;
          return (
            <li key={s.id}>
              <a
                href={`#/result/${s.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(`/result/${s.id}`);
                }}
                className="press flex min-h-12 items-center gap-3 rounded-[10px] px-2 hover:bg-surface-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{briefOf(s)}</span>
                  <span className="text-xs text-ink-3">{[fmtWhen(s.t), s.kind === 'vocab' && DIRS.exec(s.title)?.[0]].filter(Boolean).join(' · ')}</span>
                </span>
                <span className={cx('tabular font-mono text-sm font-semibold', pct >= 80 ? 'text-ok' : pct >= 60 ? 'text-accent' : 'text-bad')}>
                  {s.right}/{s.total}
                </span>
                <IconChevronRight size={16} className="text-ink-3" />
              </a>
            </li>
          );
        })}
      </ul>
    </Card>
  );
};

export const fmtDuration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** 成绩页的数字、圆环等转场大致落定再动 */
export const COUNT_DELAY = 200;

/** 成绩数字：每位一条 0–9 的数字带，一起向上滚，从左到右依次停下；最后一位和圆环、比例条同时停 */
export const RollNumber = ({ text, className }: { text: string; className?: string }) => {
  const on = useAfterEnter(COUNT_DELAY);
  const n = [...text].filter((c) => /\d/.test(c)).length;
  return (
    <span role="img" aria-label={text} className={cx('roll tabular', className)}>
      {rollCells(text).map((c) =>
        c.digit === null ? (
          <span key={c.key} aria-hidden>
            {c.ch}
          </span>
        ) : (
          <span key={c.key} aria-hidden className="roll-digit">
            <span className="roll-strip" style={{ transform: `translateY(-${on ? rollOffset(c.digit, c.order) : 0}%)`, transitionDuration: `calc(var(--dur-count) * ${rollShare(c.order, n)})` }}>
              {'0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n'.repeat(rollTurns(c.order) + 1).trimEnd()}
            </span>
          </span>
        ),
      )}
    </span>
  );
};
