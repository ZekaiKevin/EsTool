// 听力作答：上面是深色的播放卡（读题 → 第 1 遍 → 停顿 → 第 2 遍 → 作答），下面是题目，右边答题卡。
//   考试：每段放两遍、不能拖动、不能变速；放完的部分不能再听
//   练习：可以重听这段、0.85×、跳到下一段；做完能看原文
import { useEffect, useMemo, useRef, useState } from 'react';
import { navigate, withTransition } from '../../app/router';
import { sfx } from '../../app/feedback';
import { Button, Notice, Sheet, confirmDialog, cx } from '../../components/ui';
import { reducedMotion } from '../../components/motion';
import { useHeaderHeight } from '../shared/common';
import { IconX } from '../../components/icons';
import { LETTERS, MC_KEYS, type ListenQ } from '../../lib/listen/model';
import { setLookupBlocked } from '../dict/LookupLayer';
import { PHASES, PHASE_NAME, PLAY_ERROR, usePlayer } from './player';
import { modeLine } from './ListenPrep';
import { loadListen, markFinished, qKey, resynthSeg, setCurrentTask, setListenAnswer, submitListen, taskSpec, useListen, type ListenRun, type TaskState } from './run';

const useClock = (from: number) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const WAVE = [38, 62, 45, 80, 55, 92, 70, 48, 66, 85, 58, 40, 74, 96, 60, 44, 70, 88, 52, 36, 64, 90, 76, 50, 42, 68, 84, 58, 46, 72, 94, 62, 40, 56, 78, 48, 66, 86, 54, 38];
export const Wave = ({ on, bars = WAVE.length, className }: { on: boolean; bars?: number; className?: string }) => (
  <div aria-hidden className={cx('flex h-11 items-center gap-[3px]', className)}>
    {WAVE.slice(0, bars).map((h, i) => (
      <span key={i} className={cx('lwave flex-1 rounded-sm', on ? 'on bg-hero-accent' : 'bg-hero-track')} style={{ height: `${h}%`, animationDelay: `${(i % 9) * 0.08}s` }} />
    ))}
  </div>
);

const fmtLeft = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** 这一套里每个任务第一题的全卷题号 */
const offsets = (r: ListenRun) => {
  let n = 0;
  return r.tasks.map((t) => {
    const at = n + 1;
    n += taskSpec(r, t.id).questions;
    return at;
  });
};

export const ListenExam = () => {
  const r = useListen();
  useEffect(() => {
    void loadListen().then((x) => {
      if (!x) navigate('/listen', { replace: true });
    });
  }, []);
  useEffect(() => {
    setLookupBlocked(r?.mode === 'exam');
    return () => setLookupBlocked(false);
  }, [r?.mode]);
  if (!r) return null;
  return <ExamBody key={`${r.id}:${r.current}`} r={r} />;
};

const ExamBody = ({ r }: { r: ListenRun }) => {
  const { wrap, head } = useHeaderHeight();
  const clock = useClock(r.startedAt);
  const ti = Math.min(r.current, r.tasks.length - 1);
  const t = r.tasks[ti];
  const spec = taskSpec(r, t.id);
  const c = t.status === 'ready' ? t.content : null;
  const exam = r.mode === 'exam';
  const finished = r.finished.includes(t.id);
  const units = useMemo(() => (c ? (spec.play === 'each' ? c.segments.map((s) => [s.id]) : [c.segments.map((s) => s.id)]) : []), [c, spec.play]);
  const seconds = useMemo(() => Object.fromEntries(Object.entries(t.clips).map(([k, v]) => [k, v.seconds || 0])), [t.clips]);
  const p = usePlayer({ runId: r.id, units, seconds, play: spec.play, onDone: () => exam && markFinished(t.id) });
  /** 放不出来的那段：重新合成到哪一步（busy、done，或失败原因） */
  const [fix, setFix] = useState('');
  useEffect(() => setFix(''), [p.error]);
  const [active, setActive] = useState(0); // bank：当前选中的人
  const starts = offsets(r);
  const total = r.tasks.reduce((n, x) => n + taskSpec(r, x.id).questions, 0);
  const answered = Object.keys(r.answers).length;
  const nextReady = r.tasks.findIndex((x, i) => i !== ti && x.status === 'ready' && !(exam && r.finished.includes(x.id)));

  const switchTo = async (i: number) => {
    if (i === ti) return;
    if (exam && p.running && !(await confirmDialog({ title: '离开本部分？', body: '本部分将无法再听。', confirmText: '离开' }))) return;
    if (exam && p.running) markFinished(t.id);
    p.stop();
    // 页内分页：往后翻从右边滑进来，往回翻从左边
    withTransition(() => setCurrentTask(i), 'tab', i > ti ? 1 : -1);
  };
  const leave = async () => {
    if (exam && p.running && !(await confirmDialog({ title: '离开考试？', body: '正在播放的部分将无法再听。', confirmText: '离开' }))) return;
    if (exam && p.running) markFinished(t.id);
    p.stop();
    navigate('/listen/prep');
  };
  const submit = async () => {
    const notReady = r.tasks.filter((x) => x.status !== 'ready').length;
    const left = total - answered;
    if (notReady && !(await confirmDialog({ title: `${notReady} 部分未就绪，交卷？`, body: '未就绪的部分不计分。', confirmText: '交卷' }))) return;
    if (!notReady && left > 0 && !(await confirmDialog({ title: `${left} 题未答，交卷？`, body: '未答的题计为错误。', confirmText: '交卷' }))) return;
    p.stop();
    const id = await submitListen();
    if (!id) return;
    sfx.done();
    navigate(`/result/${id}`, { replace: true });
  };

  const val = (qi: number) => r.answers[qKey(t.id, qi)];
  const pick = (qi: number, v: number) => setListenAnswer(qKey(t.id, qi), val(qi) === v && !exam ? null : v);
  /** each：第 u 段对应第 u 题 */
  const curQ = spec.play === 'each' && p.running ? p.unit : -1;

  /** 手机上从底部弹出的答题卡 */
  const [sheet, setSheet] = useState(false);
  const player = useRef<HTMLElement>(null);
  /** 把一题滚到播放卡正下方 */
  const scrollToQ = (no: number) => {
    const el = document.getElementById(`lq-${no}`);
    if (!el) return;
    const card = player.current;
    const stuck = card && getComputedStyle(card).position === 'sticky' ? parseFloat(getComputedStyle(card).top) + card.offsetHeight : (head.current?.offsetHeight ?? 0);
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stuck - 14, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  // 放到哪一段，页面跟到哪一题；自己刚滚动过就不抢
  const moved = useRef(0);
  useEffect(() => {
    const on = () => (moved.current = Date.now());
    window.addEventListener('wheel', on, { passive: true });
    window.addEventListener('touchmove', on, { passive: true });
    return () => {
      window.removeEventListener('wheel', on);
      window.removeEventListener('touchmove', on);
    };
  }, []);
  useEffect(() => {
    if (curQ >= 0 && Date.now() - moved.current > 2000) scrollToQ(starts[ti] + curQ);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curQ]);
  /** 答题卡上点题号：不在这一部分的先换过去 */
  const goTo = async (i: number, qi: number) => {
    setSheet(false);
    if (i !== ti) return switchTo(i);
    if (spec.kind === 'bank') setActive(qi);
    scrollToQ(starts[i] + qi);
  };

  // ------------------------------------------------------------------ 播放卡
  const playerCard = () => {
    const unitNo = spec.play === 'each' ? `${p.phase === 'idle' ? 1 : p.unit + 1}` : '';
    const stepIdx = PHASES.indexOf(p.phase as (typeof PHASES)[number]);
    return (
      <section ref={player} aria-label="播放" aria-live="polite" className="intro sticky top-[calc(var(--hdr)+10px)] z-10 flex flex-col gap-2.5 rounded-[18px] bg-hero px-4 py-3 text-hero-ink sm:gap-4 sm:rounded-[22px] sm:px-6 sm:py-5 short:static shadow-[0_14px_36px_rgb(21_23_28/0.16)]">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <div className="flex items-baseline gap-2">
            <span lang="es" className="font-display text-[15px] font-semibold text-hero-ink-2">
              Tarea {spec.no.slice(1)}
              {spec.play === 'each' ? ' · Audio' : ''}
            </span>
            {unitNo && (
              <>
                <span className="tabular font-display text-[24px] leading-none font-bold tracking-[-0.03em] sm:text-[40px]">{unitNo}</span>
                <span className="font-display text-[15px] font-semibold text-hero-ink-2 sm:text-lg">/ {units.length}</span>
              </>
            )}
          </div>
          <Wave on={p.playing} className="min-w-0 flex-[1_1_200px] max-sm:hidden" />
          <div className="flex items-baseline gap-2 sm:flex-col sm:items-end sm:gap-0.5">
            <span className="text-[13px] text-hero-ink-2">
              {PHASE_NAME[p.phase]}
              {p.playing && p.slow ? ' · 0.85×' : ''}
            </span>
            <span className="tabular font-mono text-[17px] font-semibold sm:text-[22px]">{p.running ? fmtLeft(p.left) : '—'}</span>
          </div>
        </div>
        <ol aria-label="播放流程" className="grid grid-cols-5 gap-1.5">
          {PHASES.map((ph, i) => {
            const cur = ph === p.phase;
            const w = p.phase === 'done' || i < stepIdx ? 100 : cur ? Math.round((p.elapsed / Math.max(0.001, p.dur)) * 100) : 0;
            return (
              <li key={ph} aria-current={cur ? 'step' : undefined} className="flex flex-col gap-1.5">
                <span className="h-1.5 overflow-hidden rounded-full bg-hero-track">
                  <span className={cx('block h-full rounded-full transition-[width] duration-200 ease-linear', ph === 'play1' || ph === 'play2' ? 'bg-hero-accent' : 'bg-hero-ink-2')} style={{ width: `${w}%` }} />
                </span>
                <span className={cx('text-xs max-sm:sr-only', cur ? 'font-bold text-hero-ink' : 'text-hero-ink-2')}>{PHASE_NAME[ph]}</span>
              </li>
            );
          })}
        </ol>
        {(() => {
          if (!c) return null;
          if (p.error) {
            const { why, seg } = p.error;
            return (
              <div className="flex flex-wrap items-center gap-2 border-t border-hero-track pt-3" data-testid="clip-error">
                <span className="mr-auto text-[13px] text-hero-ink-2">{fix === 'done' ? '已重新合成' : fix === 'busy' ? '合成中…' : fix || PLAY_ERROR[why]}</span>
                <button type="button" onClick={p.next} disabled={fix === 'busy'} className="press min-h-10 cursor-pointer rounded-[10px] border border-hero-track px-3.5 text-sm hover:bg-hero-track disabled:opacity-45">
                  跳过这段
                </button>
                {fix === 'done' || why === 'blocked' ? (
                  <button type="button" onClick={p.retry} className="press min-h-10 cursor-pointer rounded-[10px] bg-hero-ink px-4 text-sm font-bold text-hero hover:opacity-90">
                    继续
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={fix === 'busy'}
                    onClick={() => {
                      setFix('busy');
                      void resynthSeg(ti, seg).then((err) => setFix(err ? `重新合成失败：${err}` : 'done'));
                    }}
                    className="press min-h-10 cursor-pointer rounded-[10px] bg-hero-ink px-4 text-sm font-bold text-hero hover:opacity-90 disabled:opacity-45"
                  >
                    重新合成
                  </button>
                )}
              </div>
            );
          }
          if (p.phase === 'idle' && !(exam && finished)) {
            return (
              <button type="button" onClick={() => p.start()} className="press min-h-12 cursor-pointer rounded-[14px] bg-hero-ink text-[15px] font-bold text-hero hover:opacity-90">
                {finished ? '从头再听' : '开始播放'}
              </button>
            );
          }
          if ((p.phase === 'done' || (p.phase === 'idle' && finished)) && (exam || nextReady >= 0)) {
            return (
              <div className="flex flex-wrap items-center gap-3 border-t border-hero-track pt-3">
                <span className="text-[13px] text-hero-ink-2">本部分已放完</span>
                {!exam && (
                  <button type="button" onClick={() => p.start()} className="press min-h-10 cursor-pointer rounded-[10px] border border-hero-track px-3.5 text-sm hover:bg-hero-track">
                    从头再听
                  </button>
                )}
                {nextReady >= 0 && (
                  <button type="button" onClick={() => void switchTo(nextReady)} className="press ml-auto min-h-10 cursor-pointer rounded-[10px] bg-hero-ink px-4 text-sm font-bold text-hero hover:opacity-90">
                    下一部分 · {taskSpec(r, r.tasks[nextReady].id).no}
                  </button>
                )}
              </div>
            );
          }
          if (!exam && p.running) {
            return (
              <div className="flex flex-wrap gap-2 border-t border-hero-track pt-3">
                <button type="button" onClick={p.replay} className="press flex min-h-10 cursor-pointer items-center gap-2 rounded-[10px] border border-hero-track px-3.5 text-sm hover:bg-hero-track">
                  <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                  重听这段
                </button>
                <button
                  type="button"
                  aria-pressed={p.slow}
                  onClick={() => p.setSlow((v) => !v)}
                  className={cx('press min-h-10 cursor-pointer rounded-[10px] border px-3.5 font-mono text-sm font-semibold', p.slow ? 'border-hero-ink bg-hero-ink text-hero' : 'border-hero-track hover:bg-hero-track')}
                >
                  0.85×
                </button>
                <button type="button" onClick={p.next} className="press ml-auto min-h-10 cursor-pointer rounded-[10px] border border-hero-track px-3.5 text-sm hover:bg-hero-track">
                  {p.unit + 1 < units.length ? '下一段' : '结束本部分'}
                </button>
              </div>
            );
          }
          return null;
        })()}
      </section>
    );
  };

  // ------------------------------------------------------------------ 题目
  const optBtn = (on: boolean, key: string, text: string, onClick: () => void, label?: string) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={cx(
        'press flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2 text-left',
        on ? 'border-ink bg-ink text-bg' : 'border-line bg-surface hover:border-line-strong',
      )}
    >
      <span className={cx('grid size-6 shrink-0 place-items-center rounded-[7px] font-mono text-[13px] font-semibold', on ? 'bg-ink-2 text-bg' : 'bg-surface-2 text-ink-2')}>{key}</span>
      <span lang="es" className="font-display text-[17px] leading-snug">
        {text}
      </span>
    </button>
  );

  const mcBlock = (q: ListenQ, qi: number) => {
    const isCur = qi === curQ;
    const dim = exam && spec.play === 'each' && !finished && (p.phase === 'idle' ? qi > 0 : qi > p.unit) && p.phase !== 'done';
    return (
      <section
        key={q.id}
        id={`lq-${starts[ti] + qi}`}
        aria-current={isCur ? 'step' : undefined}
        className={cx('flex flex-col gap-3 rounded-[20px] border-[1.5px] bg-surface px-[clamp(18px,3vw,28px)] py-5 transition-[border-color,opacity] duration-(--dur-tap)', isCur ? 'border-accent' : 'border-line', dim && 'opacity-60')}
      >
        <div className="flex items-center gap-2.5">
          <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{starts[ti] + qi}</span>
          {spec.play === 'each' && (
            <span lang="es" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
              Audio {qi + 1}
            </span>
          )}
          {isCur && (
            <span className="flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent-strong">
              <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
              正在播放
            </span>
          )}
        </div>
        <p lang="es" className="font-display text-[19px] leading-normal">
          {q.stem}
        </p>
        <div role="radiogroup" aria-label={`第 ${starts[ti] + qi} 题`} className="flex flex-col gap-2">
          {q.choices.map((ch, k) => optBtn(val(qi) === k, MC_KEYS[k], ch, () => pick(qi, k)))}
        </div>
      </section>
    );
  };

  const names = [c?.pair?.[0].name, c?.pair?.[1].name, 'Ninguno'];
  const speakerBlock = () => (
    <section aria-label={`Tarea ${spec.no.slice(1)}`} className="overflow-hidden rounded-[20px] border border-line bg-surface">
      <div className="grid grid-cols-3 items-center gap-2 border-b border-line bg-surface-2/50 px-4 py-3 text-center text-xs font-bold text-ink-2 sm:grid-cols-[minmax(0,1fr)_repeat(3,96px)] sm:px-6">
        <span className="text-left max-sm:hidden">
          {starts[ti]}–{starts[ti] + spec.questions - 1}
        </span>
        {[
          ['A', names[0], '男'],
          ['B', names[1], '女'],
          ['C', names[2], '都不是'],
        ].map(([k, n, zh]) => (
          <span key={k} className="flex flex-col gap-0.5">
            <span lang="es">
              {k} · {n}
            </span>
            <span className="font-normal text-ink-3">{zh}</span>
          </span>
        ))}
      </div>
      {c!.qs.map((q, qi) => (
        <div key={q.id} id={`lq-${starts[ti] + qi}`} role="radiogroup" aria-label={`第 ${starts[ti] + qi} 句`} className="grid grid-cols-3 items-center gap-2 border-b border-line px-4 py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_repeat(3,96px)] sm:px-6">
          <span className="col-span-3 flex items-baseline gap-2.5 sm:col-span-1">
            <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{starts[ti] + qi}</span>
            <span lang="es" className="font-display text-[17px] leading-snug">
              {q.stem}
            </span>
          </span>
          {['A', 'B', 'C'].map((k, kk) => {
            const on = val(qi) === kk;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${starts[ti] + qi} · ${k}`}
                onClick={() => pick(qi, kk)}
                className={cx('press mx-auto flex h-11 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-[1.5px] px-1 font-mono text-sm font-semibold sm:max-w-16', on ? 'border-ink bg-ink text-bg' : 'border-line text-ink-2 hover:border-line-strong')}
              >
                {k}
                <span lang="es" className="truncate font-sans text-xs font-medium sm:hidden">
                  {names[kk]}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </section>
  );

  const bankBlock = () => {
    const bank = c!.qs[0].choices;
    const owner = new Map<number, number>();
    c!.qs.forEach((_, qi) => {
      const v = val(qi);
      if (v != null) owner.set(v, qi);
    });
    const who = spec.level === 'A2' ? 'Mensaje' : 'Persona';
    const assign = (k: number) => {
      const prev = owner.get(k);
      if (prev === active) {
        setListenAnswer(qKey(t.id, active), null);
        return;
      }
      if (prev != null) setListenAnswer(qKey(t.id, prev), null);
      setListenAnswer(qKey(t.id, active), k);
      const nextEmpty = c!.qs.findIndex((_, qi) => qi > active && val(qi) == null);
      setActive(nextEmpty >= 0 ? nextEmpty : Math.min(active + 1, c!.qs.length - 1));
    };
    return (
      <div className="grid gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-label={`${who}s`} className="flex flex-col gap-2">
          {c!.qs.map((q, qi) => {
            const v = val(qi);
            const on = active === qi;
            const playingHere = curQ === qi;
            return (
              <button
                key={q.id}
                id={`lq-${starts[ti] + qi}`}
                type="button"
                aria-pressed={on}
                onClick={() => setActive(qi)}
                className={cx('press flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border-[1.5px] px-4 text-left', on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong')}
              >
                <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{starts[ti] + qi}</span>
                <span lang="es" className="flex-1 font-display text-base font-semibold">
                  {who} {qi + 1}
                </span>
                {playingHere && <span aria-hidden className="size-2 animate-pulse rounded-full bg-accent" />}
                <span className={cx('grid h-9 w-9 place-items-center rounded-[10px] border-[1.5px] font-mono text-sm font-bold', v != null ? 'border-ink bg-ink text-bg' : on ? 'border-dashed border-accent text-ink-3' : 'border-dashed border-line-strong text-ink-3')}>
                  {v != null ? LETTERS[v] : ''}
                </span>
              </button>
            );
          })}
        </section>
        <section aria-label="Enunciados" className="flex flex-col gap-2">
          {bank.map((b, k) => {
            const o = owner.get(k);
            const used = o != null;
            return (
              <button
                key={k}
                type="button"
                onClick={() => assign(k)}
                aria-label={`${LETTERS[k]}${used ? `，已配给 ${who} ${o! + 1}` : ''}`}
                className={cx('press flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2 text-left', used ? (o === active ? 'border-ink bg-surface' : 'border-line bg-surface-2/60 opacity-60') : 'border-line bg-surface hover:border-line-strong')}
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-surface-2 font-mono text-[13px] font-semibold text-ink-2">{LETTERS[k]}</span>
                <span lang="es" className="flex-1 font-display text-[16px] leading-snug">
                  {b}
                </span>
                {used && <span className="shrink-0 font-mono text-xs font-semibold text-ink-3">→ {o! + 1}</span>}
              </button>
            );
          })}
        </section>
      </div>
    );
  };

  const waiting = (x: TaskState) =>
    x.status === 'error' ? (
      <Notice tone="bad">生成失败：{x.note}</Notice>
    ) : (
      <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-surface p-6" aria-busy="true">
        <span className="flex items-center gap-2.5 text-[13px] text-ink-3">
          <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
          准备中 · {x.status === 'voicing' ? '合成语音' : x.status === 'checking' ? '复核' : '出题'}
        </span>
        {[92, 76, 84].map((w) => (
          <div key={w} className="shim h-[18px] rounded-md" style={{ width: `${w}%` }} />
        ))}
      </div>
    );

  /** 答题卡：电脑在右侧，手机从底部弹出；点题号到那一题 */
  const sheetBody = (big: boolean) => (
    <>
      {r.tasks.map((x, i) => {
        const s = taskSpec(r, x.id);
        const ready = x.status === 'ready';
        const here = i === ti;
        return (
          <div key={x.id} className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={!ready}
              onClick={() => void switchTo(i)}
              aria-current={here ? 'true' : undefined}
              title={ready ? undefined : '准备中'}
              className={cx('press w-9 shrink-0 cursor-pointer rounded-md py-1 font-display text-[13px] font-bold disabled:cursor-default', here ? 'bg-ink text-bg' : ready ? 'text-ink hover:bg-surface-2' : 'text-ink-3/70')}
            >
              {s.no}
            </button>
            <div className="grid flex-1 gap-[5px]" style={{ gridTemplateColumns: `repeat(${Math.max(6, s.questions)}, minmax(0, 1fr))` }}>
              {Array.from({ length: s.questions }, (_, qi) => {
                const v = r.answers[qKey(x.id, qi)];
                const cur = here && qi === curQ;
                const text = v != null ? (s.kind === 'mc' ? MC_KEYS[v].toUpperCase() : LETTERS[v]) : String(starts[i] + qi);
                return (
                  <button
                    key={qi}
                    type="button"
                    disabled={!ready}
                    onClick={() => void goTo(i, qi)}
                    aria-label={`第 ${starts[i] + qi} 题${v != null ? '，已答' : ''}`}
                    className={cx(
                      'press tabular grid cursor-pointer place-items-center rounded-[7px] border-[1.5px] font-mono font-semibold disabled:cursor-default',
                      big ? 'h-10 text-[13px]' : 'h-[30px] text-[11px]',
                      !ready && 'border-dashed border-line-strong text-ink-3/70',
                      ready && v != null && 'border-ink bg-ink text-bg',
                      ready && v == null && (cur ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong text-ink-2'),
                    )}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );

  return (
    <div ref={wrap} className="flex min-h-dvh flex-col">
      <header ref={head} className="sticky top-0 z-20 short:static flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="离开" onClick={() => void leave()} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconX />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-base font-bold">DELE {r.level} · 听力</h1>
          <span className="text-[13px] text-ink-3 max-sm:hidden">
            {modeLine(r)} · {total} 题
          </span>
          <span className="tabular font-mono text-[13px] text-ink-3 sm:hidden">{clock}</span>
        </div>
        <span className="ml-auto flex items-center gap-2 sm:gap-3">
        <button type="button" aria-haspopup="dialog" aria-label={`答题卡，已答 ${answered} / ${total}`} onClick={() => setSheet(true)} className="press tabular min-h-10 cursor-pointer rounded-[10px] border border-line bg-surface px-3 font-mono text-sm font-semibold text-ink-2 hover:border-line-strong lg:hidden">
          {answered}/{total}
        </button>
        <span role="timer" aria-label="已用时间" className="tabular flex min-h-10 items-center max-sm:hidden gap-2 rounded-[10px] border border-line bg-surface px-3.5 font-mono text-[15px] font-semibold">
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="text-ink-3">
            <circle cx="12" cy="13" r="8" />
            <path d="M12 9v4l2 2M9 2h6" />
          </svg>
          {clock}
        </span>
          <Button size="sm" variant="primary" onClick={() => void submit()} disabled={!r.tasks.some((x) => x.status === 'ready')}>
            交卷
          </Button>
        </span>
      </header>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="答题卡">
        {sheetBody(true)}
      </Sheet>

      <main className="tab-pane mx-auto flex w-full max-w-[1200px] flex-1 flex-wrap items-start gap-7 px-4 pt-7 pb-16 sm:px-8">
        <article className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
          {c ? playerCard() : waiting(t)}
          {c && (
            <>
              <p lang="es" className="intro px-1 pt-1 font-display text-[17px] leading-relaxed text-ink-2">
                {spec.instruction}
              </p>
              <div key={t.id} className="flex flex-col gap-4">
                {spec.kind === 'mc' && c.qs.map(mcBlock)}
                {spec.kind === 'speaker' && speakerBlock()}
                {spec.kind === 'bank' && bankBlock()}
              </div>
            </>
          )}
        </article>

        <aside aria-label="答题卡" className="intro flex min-w-0 flex-[1_1_290px] flex-col gap-4 rounded-[20px] border border-line bg-surface p-5 max-lg:hidden lg:sticky lg:top-24">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-bold">答题卡</h2>
            <span className="tabular font-mono text-sm font-semibold">
              {answered} / {total}
            </span>
          </div>
          {sheetBody(false)}
        </aside>
      </main>
    </div>
  );
};
