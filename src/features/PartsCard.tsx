// 选卷页共用：卷面卡（整套 / 选题型，选题型时每个部分可勾选，旁边显示上次成绩）和手机底部的开始栏。
import type { ReactNode, RefObject } from 'react';
import { Card, cx } from '../components/ui';
import { Pills } from './listen/ListenStart';
import { FloatingStart, useInView } from './setupParts';

export interface Part {
  id: string;
  no: string;
  name: string;
  form: string;
  questions: number;
}
export type Scope = 'all' | 'pick';

export const PartsCard = ({
  headingId,
  parts,
  scope,
  onScope,
  picked,
  onToggle,
  last,
  badge,
  total,
  minutes,
  points,
  unit = '题',
}: {
  headingId: string;
  parts: Part[];
  scope: Scope;
  onScope: (s: Scope) => void;
  picked: string[];
  onToggle: (id: string) => void;
  /** 每个部分上次的成绩，如 “4/6” */
  last: Record<string, string>;
  badge?: ReactNode;
  /** 整套的分值（有的卷按分算） */
  points?: number | null;
  /** 整套限时 */
  minutes?: number | null;
  total?: number;
  /** 每行和合计的单位：题数，或者直接按分（questions 填分值） */
  unit?: '题' | '分';
}) => {
  const all = total ?? parts.reduce((n, p) => n + p.questions, 0);
  const pick = scope === 'pick';
  const chosen = parts.filter((p) => picked.includes(p.id));
  const chosenQ = chosen.reduce((n, p) => n + p.questions, 0);
  return (
    <Card as="section" aria-labelledby={headingId} className="intro overflow-hidden p-0 [animation-delay:50ms]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-3 sm:px-6">
        <h2 id={headingId} className="flex items-center gap-2 text-[15px] font-bold">
          卷面
          {badge}
        </h2>
        <Pills
          label="范围"
          value={scope}
          onChange={onScope}
          options={[
            { value: 'all', label: '整套' },
            { value: 'pick', label: '选题型' },
          ]}
        />
      </div>
      <div>
        {parts.map((t, i) => {
          const on = picked.includes(t.id);
          // 同一个元素：切“整套 / 选题型”时行不重新挂载（不重播入场），只有勾选框从左边展开、没选的行变淡
          return (
            <div
              key={t.id}
              role={pick ? 'checkbox' : undefined}
              aria-checked={pick ? on : undefined}
              aria-label={pick ? `${t.no} ${t.name}` : undefined}
              tabIndex={pick ? 0 : undefined}
              onClick={pick ? () => onToggle(t.id) : undefined}
              onKeyDown={
                pick
                  ? (e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        onToggle(t.id);
                      }
                    }
                  : undefined
              }
              className={cx(
                'animate-rise flex w-full flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-line px-5 py-4 text-left transition-[background-color,opacity] duration-200 sm:px-6',
                pick && 'press cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset',
                pick && (on ? 'bg-accent-soft/40' : 'opacity-70 hover:bg-surface-2/50 hover:opacity-100'),
              )}
              style={{ animationDelay: `${i * 40}ms` }}
            >
              <span
                aria-hidden
                className={cx(
                  'grid shrink-0 place-items-center overflow-hidden rounded-md border-[1.5px] text-[11px] font-black transition-[width,margin,opacity,background-color,border-color] duration-(--dur-glide) ease-(--spring-glide)',
                  pick ? 'size-5 opacity-100' : '-mr-4 h-5 w-0 border-0 opacity-0',
                  on ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface',
                )}
              >
                {pick && on ? '✓' : ''}
              </span>
              <span lang="es" className={cx('font-display grid h-9 w-11 shrink-0 place-items-center rounded-[10px] text-[15px] font-bold transition-colors duration-200', pick && on ? 'bg-ink text-bg' : 'bg-surface-2 text-ink-2')}>
                {t.no}
              </span>
              <span className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
                <span className="text-base font-bold">{t.name}</span>
                <span className="text-[13px] text-ink-3">
                  {t.form}
                  {last[t.id] && <span className="tabular ml-2 font-mono text-ink-2">上次 {last[t.id]}</span>}
                </span>
              </span>
              <span className="flex flex-[1_1_160px] items-center gap-3">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="bar-grow block h-full rounded-full bg-accent" style={{ width: `${Math.round((t.questions / all) * 100)}%` }} />
                </span>
                <span className="tabular min-w-14 text-right font-mono text-[13px] font-semibold text-ink-2">{t.questions} {unit}</span>
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex items-baseline justify-between border-t border-line bg-surface-2/40 px-5 py-3.5 sm:px-6">
        <span className="text-sm text-ink-3">{pick ? '已选' : '合计'}</span>
        <span className="tabular font-mono text-sm font-semibold">
          {pick
            ? chosen.length
              ? minutes
                ? `${chosenQ} 题 · 约 ${Math.max(1, Math.round((minutes * chosenQ) / all))} 分钟`
                : `${chosen.length} 部分 · ${chosenQ} ${unit}`
              : '未选'
            : `${all} ${unit}${points != null ? ` ${points} 分` : ''}${minutes ? ` · ${minutes} 分钟` : ''}`}
        </span>
      </div>
    </Card>
  );
};

/** 手机上的浮动开始条：盯着页面里的深色总结栏，总结栏滚出视野时浮出来（和单词 / 变位 / 语法同一个组件） */
export const MobileStartBar = ({ watch, big, sub, label, disabled, onClick }: { watch: RefObject<HTMLElement | null>; big?: ReactNode; sub?: string; label: string; disabled?: boolean; onClick: () => void }) => {
  const visible = useInView(watch);
  return <FloatingStart hidden={visible} big={big} sub={sub} label={label} disabled={disabled} onClick={onClick} />;
};

/** 每个部分上次的成绩：从新到旧的成绩记录里找第一条含这个部分的 */
export const lastByPart = (results: { tasks: { id: string; right: number; total: number }[] }[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const r of results) for (const t of r.tasks) if (!(t.id in out) && t.total) out[t.id] = `${t.right}/${t.total}`;
  return out;
};
