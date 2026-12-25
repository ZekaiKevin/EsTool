// 时态时间轴：一条轴上放时间，下面两行是陈述式和虚拟式各用什么形式。电脑上从左往右，手机上从上往下。
// 选中的位置是一个播放头，在轴上滑过去；虚拟式里相邻两站同一个时态就并成一格。
import { Fragment, type CSSProperties, type KeyboardEvent } from 'react';
import { AXIS, axisForm, mergeStops, shortTense, type AxisBase, type Mood } from '../../lib/spanish/tenseAxis';
import { formAt, alternatives, type TenseId, type VerbObj } from '../../lib/spanish/verbs';
import { tone } from '../../lib/db/stats';
import { cx, toneText } from '../../components/ui';
import { Glider, useGlider } from '../../components/motion';

const at = (c: number, r: number, n = 1) => ({ '--c': c, '--r': r, '--n': n }) as CSSProperties;

const Form = ({ v, t, p, pct }: { v: VerbObj; t: TenseId; p: number; pct: number | null | undefined }) => {
  const second = alternatives(formAt(v, t, p))[1];
  const form = axisForm(v, t, p) || '—';
  // 手机上一格不到一百像素宽：长的词缩小一点，不从中间断开
  const long = Math.max(...form.split(' ').map((w) => w.length));
  const size = long > 12 ? 'text-[12px]' : long > 10 ? 'text-[13px]' : 'text-[15px]';
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-1.5 text-[11.5px] text-ink-3 sm:text-xs">
        {shortTense(t)}
        {pct != null && (
          <span className={cx('tabular font-mono text-[11.5px] font-semibold', toneText(tone(pct)))} title="近 30 天正确率">
            {pct}%
          </span>
        )}
      </span>
      <span lang="es" className={cx('font-display leading-snug font-semibold tracking-[-0.01em] text-ink [overflow-wrap:anywhere] sm:text-[17px]', size)}>
        {form}
      </span>
      {second && (
        <span lang="es" className={cx('font-display leading-snug text-ink-3 [overflow-wrap:anywhere] sm:text-[13px]', long > 10 ? 'text-[11.5px]' : 'text-[13px]')}>
          {second}
        </span>
      )}
    </span>
  );
};

export const TenseAxis = ({
  verb,
  p,
  base,
  stop,
  onStop,
  acc,
  mood,
}: {
  verb: VerbObj;
  p: number;
  base: AxisBase;
  stop: string;
  /** 不给就是只读（答题后的讲解） */
  onStop?: (id: string) => void;
  acc?: Partial<Record<string, number | null>>;
  /** 只标出一行里的那一格 */
  mood?: Mood;
}) => {
  const stops = AXIS[base];
  const cur = Math.max(0, stops.findIndex((s) => s.id === stop));
  const { ref, at: head } = useGlider<HTMLDivElement>((box) => box.querySelector<HTMLElement>('[data-on] [data-dot]'), [stop, base]);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || !onStop) return;
    e.preventDefault();
    const next = stops[(cur + step + stops.length) % stops.length];
    onStop(next.id);
    e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-stop="${next.id}"]`)?.focus();
  };
  const cells = (m: Mood, row: number) =>
    mergeStops(base, m).map((g) => {
      const on = cur >= g.from && cur < g.from + g.span && (!mood || mood === m);
      const also = m === 'ind' ? stops[g.from].also : undefined;
      const body = (
        <>
          <Form v={verb} t={g.tense} p={p} pct={acc?.[g.tense]} />
          {also && <Form v={verb} t={also} p={p} pct={acc?.[also]} />}
        </>
      );
      const cls = cx('flex min-w-0 flex-col gap-2 rounded-xl border-[1.5px] px-1.5 py-2 text-left sm:px-3 sm:py-2.5', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface');
      return onStop ? (
        // 点格子等于点它上面的时间；并起来的格子已经包含当前位置就不动
        <button key={`${m}${g.from}`} type="button" tabIndex={-1} onClick={() => !on && onStop(stops[g.from].id)} style={at(g.from + 2, row, g.span)} className={cx('press cursor-pointer', cls, !on && 'hover:border-line-strong')}>
          {body}
        </button>
      ) : (
        <div key={`${m}${g.from}`} style={at(g.from + 2, row, g.span)} className={cls}>
          {body}
        </div>
      );
    });
  return (
    <div ref={ref} role={onStop ? 'radiogroup' : undefined} aria-label={onStop ? '从句的时间' : undefined} className="axis" style={{ '--cols': stops.length } as CSSProperties}>
      <span aria-hidden className="axis-line" />
      {(['陈述式', '虚拟式'] as const).map((x, i) => (
        <span key={x} style={at(1, i + 2)} className="self-center text-[13px] font-semibold text-ink-2 sm:w-12">
          {x}
        </span>
      ))}
      {stops.map((s, i) => {
        const on = i === cur;
        const inner = (
          <Fragment>
            <span data-dot aria-hidden className={cx('size-[18px] shrink-0 rounded-full border-2 bg-surface', s.rel === 'same' ? 'border-ink-3' : 'border-line-strong')} />
            <span className="flex min-w-0 flex-col sm:items-center">
              <span className={cx('flex items-start gap-x-1.5 text-sm max-sm:flex-col sm:items-center', on ? 'font-bold text-ink' : 'font-medium text-ink-2')}>
                {s.label}
                {s.rel === 'same' && <span className="rounded-md bg-surface-2 px-1.5 text-[11px] font-semibold text-ink-3">主句</span>}
              </span>
              <span lang="es" className="hidden font-display text-[12.5px] text-ink-3 sm:block">
                {s.es}
              </span>
            </span>
          </Fragment>
        );
        return onStop ? (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-on={on || undefined}
            data-stop={s.id}
            tabIndex={on ? 0 : -1}
            onClick={() => onStop(s.id)}
            onKeyDown={onKey}
            style={at(i + 2, 1)}
            className="axis-stop press min-h-11 cursor-pointer rounded-lg"
          >
            {inner}
          </button>
        ) : (
          <div key={s.id} data-on={on || undefined} style={at(i + 2, 1)} className="axis-stop min-h-11">
            {inner}
          </div>
        );
      })}
      {/* 播放头：盖在选中的那一站上 */}
      <Glider at={head} className="!z-[1] grid place-items-center rounded-full bg-accent" />
      {cells('ind', 2)}
      {cells('sub', 3)}
    </div>
  );
};
