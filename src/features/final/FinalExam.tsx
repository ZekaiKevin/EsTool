// 期末听力作答：上面深色播放卡，下面本部分的题，右边答题卡。部分依次是 听力理解 → 听译 → 听写（可只选几部分）。
//   考试：按流程放，不能重听；一部分放完自动进入下一部分
//   练习：可重听、0.85×、跳段，听写可以暂停、回到上一段
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { navigate } from '../../app/router';
import { sfx } from '../../app/feedback';
import { Notice, confirmDialog, cx } from '../../components/ui';
import { useHeaderHeight } from '../shared/common';
import { IconX } from '../../components/icons';
import { MC_KEYS } from '../../lib/listen/model';
import { clipsOf, dcNo, partSpec, pointsOf, type FinalPart } from '../../lib/final/model';
import type { FinalEntry } from '../../lib/bank/model';
import { setLookupBlocked } from '../dict/LookupLayer';
import { goListen } from '../listen/ListenPage';
import { Wave } from '../listen/ListenExam';
import { PHASE_LABEL, stepsOf, useSequence, type SeqPhase } from './sequence';
import { PLAY_ERROR, type PlayError } from '../listen/player';
import { answeredOf, entryOf, gotoPart, loadFinal, markPlayed, partReady, resynthClip, retryPrepare, setDc, setMc, setTy, submitFinal, useFinal, type FinalRun } from './run';

const useClock = (from: number) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const fmtLeft = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const KEYS = ['á', 'é', 'í', 'ó', 'ú', 'ü', 'ñ', '¿', '¡', '«', '»'];
const PUNCT_NAMES: [string, string][] = [
  [',', 'coma'],
  ['.', 'punto y seguido'],
  ['¶', 'punto y aparte'],
  [';', 'punto y coma'],
  [':', 'dos puntos'],
  ['¿ ?', 'abrir / cerrar interrogación'],
  ['¡ !', 'abrir / cerrar exclamación'],
  ['« »', 'abrir / cerrar comillas'],
];

/** 下一部分要自动开始（考试里上一部分放完时） */
let autoStart = false;

export const FinalExam = () => {
  const r = useFinal();
  useEffect(() => {
    void loadFinal().then((x) => {
      if (!x) goListen('final', { replace: true });
    });
  }, []);
  useEffect(() => {
    setLookupBlocked(r?.mode === 'exam');
    return () => setLookupBlocked(false);
  }, [r?.mode]);
  const e = r ? entryOf(r) : null;
  if (!r || !e) return null;
  return <Body key={`${r.id}:${r.part}`} r={r} e={e} />;
};

const Body = ({ r, e }: { r: FinalRun; e: FinalEntry }) => {
  const c = e.content;
  const { wrap, head } = useHeaderHeight();
  const clock = useClock(r.startedAt);
  const part = r.parts[r.part];
  const exam = r.mode === 'exam';
  const ready = partReady(r, part);
  const played = r.played.includes(part);
  const last = r.part === r.parts.length - 1;
  const steps = useMemo(() => stepsOf(c, part, r.mode), [c, part, r.mode]);
  const [bad, setBad] = useState<{ id: string; why: PlayError } | null>(null);
  /** 坏的这段：重新合成到哪一步了 */
  const [fix, setFix] = useState<'' | 'busy' | 'done' | 'failed'>('');
  const p = useSequence({
    entryId: e.id,
    steps,
    seconds: e.audio,
    onClipError: (id, why) => {
      setBad({ id, why });
      setFix('');
    },
    onDone: () => {
      if (!exam) return;
      markPlayed(part);
      if (!last && partReady(r, r.parts[r.part + 1])) {
        autoStart = true;
        gotoPart(r.part + 1);
      }
    },
  });
  useEffect(() => {
    if (autoStart && ready) {
      autoStart = false;
      p.start();
    }
    // 只在进入这一部分时看一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const max = r.parts.reduce((s, x) => s + pointsOf(c, x), 0);

  const switchTo = async (i: number) => {
    if (i === r.part) return;
    if (exam && p.running && !(await confirmDialog({ title: '离开本部分？', body: '本部分将无法再听。', confirmText: '离开' }))) return;
    if (exam && p.running) markPlayed(part);
    p.stop();
    gotoPart(i);
  };
  const leave = async () => {
    if (exam && p.running && !(await confirmDialog({ title: '离开考试？', body: '正在播放的部分将无法再听。', confirmText: '离开' }))) return;
    if (exam && p.running) markPlayed(part);
    p.stop();
    goListen('final');
  };
  const submit = async () => {
    const empty = [r.parts.includes('mc') && Object.keys(r.answers.mc).length < c.mc.qs.length ? `${c.mc.qs.length - Object.keys(r.answers.mc).length} 题未选` : '', r.parts.includes('ty') && c.ty.some((t) => !(r.answers.ty[t.n] || '').trim()) ? '听译没写完' : '', r.parts.includes('dc') && !r.answers.dc.trim() ? '听写没写' : ''].filter(Boolean);
    if (empty.length && !(await confirmDialog({ title: `${empty.join('，')}，交卷？`, body: '没写的计 0 分。', confirmText: '交卷' }))) return;
    p.stop();
    const id = await submitFinal();
    if (!id) return;
    sfx.done();
    navigate(`/result/${id}`, { replace: true });
  };

  // ------------------------------------------------------------------ 输入框和特殊字符
  const box = useRef<HTMLTextAreaElement | null>(null);
  const [focusTy, setFocusTy] = useState<number | null>(part === 'ty' ? c.ty[0]?.n ?? null : null);
  const put = (ch: string) => {
    const el = box.current;
    if (!el) return;
    const s = el.selectionStart ?? el.value.length;
    const t = el.selectionEnd ?? s;
    const v = el.value.slice(0, s) + ch + el.value.slice(t);
    if (part === 'dc') setDc(v);
    else if (focusTy != null) setTy(focusTy, v);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + ch.length, s + ch.length);
    });
  };
  const keys = (
    <div role="group" aria-label="特殊字符" className="flex flex-wrap gap-1.5">
      {KEYS.map((k) => (
        <button key={k} type="button" aria-label={`输入 ${k}`} onMouseDown={(ev) => ev.preventDefault()} onClick={() => put(k)} className="press min-h-10 min-w-10 cursor-pointer rounded-[10px] border border-line bg-surface-2/60 px-2.5 font-display text-[17px] hover:border-line-strong">
          {k}
        </button>
      ))}
    </div>
  );

  // ------------------------------------------------------------------ 播放卡
  const unitLabel = (): ReactNode => {
    if (part === 'mc') return <Big pre="Audio" n={p.unit + 1} of={c.mc.segments.length} />;
    if (part === 'ty') return <Big pre="Frase" n={p.unit + 1} of={c.ty.length} tag="中文" />;
    if (p.unit === 0 || p.unit > c.dc.chunks.length) return <span className="text-lg font-bold sm:text-[26px]">{p.unit === 0 ? '通读' : '再通读'}</span>;
    return <Big pre="第" n={p.unit} of={c.dc.chunks.length} unit="段" />;
  };
  const flow = () => {
    if (part === 'dc') {
      const n = c.dc.chunks.length;
      const stage = p.unit === 0 ? 0 : p.unit > n ? 2 : 1;
      const done = p.phase === 'done';
      const bar = (k: number) => (done || k < stage ? 100 : k === stage && p.dur ? Math.round((p.elapsed / p.dur) * 100) : 0);
      return (
        <div className="grid grid-cols-[1fr_5fr_1fr] items-start gap-2.5">
          {(['通读', '逐段', '再通读'] as const).map((name, k) => (
            <div key={name} aria-current={k === stage && p.running ? 'step' : undefined} className="flex flex-col gap-1.5">
              {k === 1 ? (
                <span className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
                  {c.dc.chunks.map((_, i) => (
                    <span key={i} className={cx('h-1.5 rounded-full transition-colors duration-(--dur-tap)', done || stage === 2 || (stage === 1 && i + 1 < p.unit) ? 'bg-hero-ink-2' : stage === 1 && i + 1 === p.unit ? 'bg-hero-accent' : 'bg-hero-track')} />
                  ))}
                </span>
              ) : (
                <span className="h-1.5 overflow-hidden rounded-full bg-hero-track">
                  <span className="block h-full rounded-full bg-hero-accent transition-[width] duration-200 ease-linear" style={{ width: `${bar(k)}%` }} />
                </span>
              )}
              <span className={cx('text-xs max-sm:sr-only', k === stage && p.running ? 'font-bold text-hero-ink' : 'text-hero-ink-2')}>{name}</span>
            </div>
          ))}
        </div>
      );
    }
    const phases: SeqPhase[] = part === 'mc' ? ['read', 'play1', 'pause', 'play2', 'answer'] : ['play1', 'pause', 'play2', 'write'];
    const idx = phases.indexOf(p.phase);
    return (
      <ol aria-label="播放流程" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${phases.length}, minmax(0, 1fr))` }}>
        {phases.map((ph, i) => {
          const cur = ph === p.phase;
          const w = p.phase === 'done' || i < idx ? 100 : cur && p.dur ? Math.round((p.elapsed / p.dur) * 100) : 0;
          return (
            <li key={ph} aria-current={cur ? 'step' : undefined} className="flex flex-col gap-1.5">
              <span className="h-1.5 overflow-hidden rounded-full bg-hero-track">
                <span className={cx('block h-full rounded-full transition-[width] duration-200 ease-linear', ph === 'play1' || ph === 'play2' ? 'bg-hero-accent' : 'bg-hero-ink-2')} style={{ width: `${w}%` }} />
              </span>
              <span className={cx('text-xs max-sm:sr-only', cur ? 'font-bold text-hero-ink' : 'text-hero-ink-2')}>{PHASE_LABEL[ph]}</span>
            </li>
          );
        })}
      </ol>
    );
  };
  const ghost = 'press min-h-10 cursor-pointer rounded-[10px] border border-hero-track px-3.5 text-sm hover:bg-hero-track';
  const controls = () => {
    if (bad) {
      return (
        <div className="flex flex-wrap items-center gap-3 border-t border-hero-track pt-3" data-testid="clip-error">
          <span className="text-[13px] text-hero-ink-2">{fix === 'done' ? '已重新合成' : fix === 'failed' ? `重新合成失败${r.note ? `：${r.note}` : ''}` : PLAY_ERROR[bad.why]}</span>
          <button
            type="button"
            disabled={fix === 'busy'}
            onClick={() => {
              setBad(null);
              p.next();
            }}
            className={cx(ghost, 'ml-auto disabled:opacity-45')}
          >
            跳过这段
          </button>
          {fix === 'done' || bad.why === 'blocked' ? (
            <button
              type="button"
              onClick={() => {
                setBad(null);
                p.resume();
              }}
              className="press min-h-10 cursor-pointer rounded-[10px] bg-hero-ink px-4 text-sm font-bold text-hero hover:opacity-90"
            >
              继续
            </button>
          ) : (
            <button
              type="button"
              disabled={fix === 'busy'}
              onClick={() => {
                setFix('busy');
                void resynthClip(bad.id).then((ok) => setFix(ok ? 'done' : 'failed'));
              }}
              className="press min-h-10 cursor-pointer rounded-[10px] bg-hero-ink px-4 text-sm font-bold text-hero hover:opacity-90 disabled:opacity-45"
            >
              {fix === 'busy' ? '合成中…' : '重新合成'}
            </button>
          )}
        </div>
      );
    }
    if (p.phase === 'idle' && !(exam && played)) {
      return (
        <button type="button" onClick={() => p.start()} className="press min-h-12 cursor-pointer rounded-[14px] bg-hero-ink text-[15px] font-bold text-hero hover:opacity-90">
          {played ? '从头再听' : '开始播放'}
        </button>
      );
    }
    if (p.phase === 'done' || (p.phase === 'idle' && played)) {
      return (
        <div className="flex flex-wrap items-center gap-3 border-t border-hero-track pt-3">
          <span className="text-[13px] text-hero-ink-2">本部分已放完</span>
          {!exam && (
            <button type="button" onClick={() => p.start()} className={ghost}>
              从头再听
            </button>
          )}
          {!last && (
            <button type="button" onClick={() => void switchTo(r.part + 1)} className="press ml-auto min-h-10 cursor-pointer rounded-[10px] bg-hero-ink px-4 text-sm font-bold text-hero hover:opacity-90">
              下一部分 · {partSpec(r.parts[r.part + 1]).name}
            </button>
          )}
        </div>
      );
    }
    if (exam) return null;
    const unitName = part === 'mc' ? '段' : part === 'ty' ? '句' : '段';
    return (
      <div className="flex flex-wrap gap-2 border-t border-hero-track pt-3">
        {part === 'dc' && (
          <button type="button" onClick={() => p.jump(Math.max(0, p.unit - 1))} className={ghost}>
            上一段
          </button>
        )}
        <button type="button" onClick={p.replay} className={cx(ghost, 'flex items-center gap-2')}>
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
          重听这{unitName}
        </button>
        {part === 'dc' && (
          <button type="button" aria-pressed={p.paused} onClick={p.paused ? p.resume : p.pause} className={cx('press min-h-10 cursor-pointer rounded-[10px] border px-3.5 text-sm', p.paused ? 'border-hero-ink bg-hero-ink text-hero' : 'border-hero-track hover:bg-hero-track')}>
            {p.paused ? '继续' : '暂停'}
          </button>
        )}
        <button type="button" aria-pressed={p.slow} onClick={() => p.setSlow((v) => !v)} className={cx('press min-h-10 cursor-pointer rounded-[10px] border px-3.5 font-mono text-sm font-semibold', p.slow ? 'border-hero-ink bg-hero-ink text-hero' : 'border-hero-track hover:bg-hero-track')}>
          0.85×
        </button>
        <button type="button" onClick={p.next} className={cx(ghost, 'ml-auto')}>
          下一{unitName}
        </button>
      </div>
    );
  };
  const playerCard = (
    <section aria-label="播放" aria-live="polite" className="intro sticky top-[calc(var(--hdr)+10px)] z-10 flex flex-col gap-2.5 rounded-[18px] bg-hero px-4 py-3 text-hero-ink sm:gap-4 sm:rounded-[22px] sm:px-6 sm:py-5 short:static shadow-[0_14px_36px_rgb(21_23_28/0.16)]">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <div className="flex items-baseline gap-2 sm:min-w-[150px]">{unitLabel()}</div>
        <Wave on={p.playing} className="min-w-0 flex-[1_1_200px] max-sm:hidden" />
        <div className="flex items-baseline gap-2 sm:flex-col sm:items-end sm:gap-0.5">
          <span className="text-[13px] text-hero-ink-2">
            {p.paused ? '已暂停' : PHASE_LABEL[p.phase]}
            {p.playing && p.slow ? ' · 0.85×' : ''}
          </span>
          <span className="tabular font-mono text-[17px] font-semibold sm:text-[22px]">{p.running && !p.paused ? fmtLeft(p.left) : '—'}</span>
        </div>
      </div>
      {flow()}
      {controls()}
    </section>
  );

  const total = clipsOf(c, part).length;
  const doneClips = clipsOf(c, part).filter((id) => r.clips[id] === 'done').length;
  const waiting = r.note ? (
    <Notice
      tone="bad"
      action={
        <button type="button" onClick={retryPrepare} className="press min-h-9 cursor-pointer rounded-lg border border-line bg-surface px-3 text-sm font-semibold">
          重试
        </button>
      }
    >
      合成失败：{r.note}
    </Notice>
  ) : (
    <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-surface p-6" aria-busy="true">
      <span className="flex items-center gap-2.5 text-[13px] text-ink-3">
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
        合成录音 · {doneClips} / {total}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-surface-2">
        <span className="block h-full rounded-full bg-accent transition-[width] duration-(--dur-glide) ease-(--ease-out)" style={{ width: `${Math.round((doneClips / Math.max(1, total)) * 100)}%` }} />
      </span>
    </div>
  );

  // ------------------------------------------------------------------ 各部分的题
  const curMc = part === 'mc' && p.running ? p.unit : -1;
  const mcPart = (
    <>
      <p lang="es" className="intro px-1 pt-1 font-display text-[17px] leading-relaxed text-ink-2">
        Vas a escuchar dos audios. Cada uno se pone dos veces. Antes de escuchar, lee las preguntas. Una sola respuesta correcta.
      </p>
      {c.mc.segments.map((s, u) => {
        const qs = c.mc.qs.map((q, i) => ({ q, i })).filter((x) => x.q.seg === u);
        const isCur = curMc === u;
        const dim = exam && !played && p.phase !== 'done' && (p.phase === 'idle' ? u > 0 : u > p.unit);
        return (
          <div key={s.id} className={cx('flex flex-col gap-3 transition-opacity duration-(--dur-tap)', dim && 'opacity-60')}>
            <div className="flex items-center gap-2.5 px-1 pt-1.5">
              <span lang="es" className="font-display text-[15px] font-bold">
                Audio {u + 1}
              </span>
              <span className="tabular font-mono text-[13px] text-ink-3">
                {qs[0]?.i + 1}–{qs[qs.length - 1]?.i + 1}
              </span>
              {isCur && (
                <span className="flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent-strong">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
                  正在播放
                </span>
              )}
            </div>
            {qs.map(({ q, i }) => (
              <section key={q.id} className={cx('flex flex-col gap-3 rounded-[20px] border-[1.5px] bg-surface px-[clamp(18px,3vw,26px)] py-5 transition-[border-color] duration-(--dur-tap)', isCur ? 'border-accent' : 'border-line')}>
                <div className="flex items-baseline gap-3">
                  <span className="tabular shrink-0 font-mono text-sm font-semibold text-ink-3">{i + 1}</span>
                  <p lang="es" className="font-display text-[19px] leading-normal">
                    {q.stem}
                  </p>
                </div>
                <div role="radiogroup" aria-label={`第 ${i + 1} 题`} className="flex flex-col gap-2">
                  {q.choices.map((ch, k) => {
                    const on = r.answers.mc[i] === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setMc(i, on && !exam ? null : k)}
                        className={cx('press flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2 text-left', on ? 'border-ink bg-ink text-bg' : 'border-line bg-surface hover:border-line-strong')}
                      >
                        <span className={cx('grid size-6 shrink-0 place-items-center rounded-[7px] font-mono text-[13px] font-semibold', on ? 'bg-ink-2 text-bg' : 'bg-surface-2 text-ink-2')}>{MC_KEYS[k]}</span>
                        <span lang="es" className="font-display text-[17px] leading-snug">
                          {ch}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        );
      })}
    </>
  );

  const [showZh, setShowZh] = useState(false);
  const curTy = part === 'ty' && p.running ? p.unit : -1;
  const tyPart = (
    <>
      <p lang="es" className="intro px-1 pt-1 font-display text-[17px] leading-relaxed text-ink-2">
        Escucha tres frases en chino y escríbelas en español. Cada frase se oye dos veces. No es un dictado: se traduce el sentido.
      </p>
      {!exam && (
        <label className="flex w-fit cursor-pointer items-center gap-2 px-1 text-sm text-ink-2">
          <input type="checkbox" checked={showZh} onChange={(ev) => setShowZh(ev.target.checked)} className="size-4 accent-[var(--color-ink)]" />
          显示原句
        </label>
      )}
      {c.ty.map((t, u) => {
        const v = r.answers.ty[t.n] || '';
        const isCur = curTy === u;
        const n = v.trim() ? v.trim().split(/\s+/).length : 0;
        return (
          <section key={t.n} className={cx('flex flex-col gap-3 rounded-[20px] border-[1.5px] bg-surface px-[clamp(18px,3vw,26px)] py-5 transition-[border-color] duration-(--dur-tap)', isCur ? 'border-accent' : 'border-line')}>
            <div className="flex items-center gap-2.5">
              <span className="tabular font-mono text-sm font-semibold text-ink-3">{t.n}</span>
              <span lang="es" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
                Frase {u + 1}
              </span>
              <span className="text-xs text-ink-3">2 分</span>
              {isCur && (
                <span className="flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent-strong">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
                  正在播放
                </span>
              )}
              {n > 0 && <span className="tabular ml-auto font-mono text-xs text-ink-3">{n} 词</span>}
            </div>
            {!exam && showZh && <p className="rounded-xl bg-surface-2/70 px-3.5 py-2.5 text-base leading-relaxed text-ink-2">{t.zh}</p>}
            <label htmlFor={`ty-${t.n}`} className="sr-only">
              第 {t.n} 题译文
            </label>
            <textarea
              id={`ty-${t.n}`}
              lang="es"
              rows={3}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              placeholder="西语译文"
              value={v}
              ref={(el) => {
                if (focusTy === t.n) box.current = el;
              }}
              onFocus={(ev) => {
                setFocusTy(t.n);
                box.current = ev.currentTarget;
              }}
              onChange={(ev) => setTy(t.n, ev.target.value)}
              className="w-full resize-y rounded-xl border-[1.5px] border-line bg-surface px-3.5 py-3 font-display text-lg leading-normal outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--color-accent-soft)]"
            />
            {focusTy === t.n && keys}
          </section>
        );
      })}
    </>
  );

  const dcWords = r.answers.dc.trim() ? r.answers.dc.trim().split(/\s+/).length : 0;
  const dcPart = (
    <>
      <p lang="es" className="intro px-1 pt-1 font-display text-[17px] leading-relaxed text-ink-2">
        Primero se lee el texto completo, sin pausas. Después se dicta trozo a trozo con el nombre de los signos de puntuación. Al final se lee otra vez el texto entero.
      </p>
      <section className="flex flex-col gap-3 rounded-[20px] border-[1.5px] border-accent bg-surface px-[clamp(18px,3vw,26px)] py-5">
        <div className="flex items-center gap-2.5">
          <span className="tabular font-mono text-sm font-semibold text-ink-3">{dcNo(c)}</span>
          <label htmlFor="dictado" lang="es" className="font-display text-[15px] font-bold">
            Dictado
          </label>
          <span className="text-xs text-ink-3">10 分</span>
          {dcWords > 0 && <span className="tabular ml-auto font-mono text-xs text-ink-3">{dcWords} 词</span>}
        </div>
        <textarea
          id="dictado"
          lang="es"
          rows={11}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          value={r.answers.dc}
          ref={(el) => {
            if (part === 'dc') box.current = el;
          }}
          onChange={(ev) => setDc(ev.target.value)}
          className="w-full resize-y rounded-[14px] border-[1.5px] border-line bg-surface px-4 py-3.5 font-display text-[19px] leading-[1.75] outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--color-accent-soft)]"
        />
        {keys}
      </section>
    </>
  );

  // ------------------------------------------------------------------ 答题卡
  const cell = (key: string, text: ReactNode, state: 'done' | 'cur' | 'todo' | 'off', label: string, span = 1) => (
    <span
      key={key}
      aria-label={label}
      style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
      className={cx(
        'tabular grid h-[30px] place-items-center rounded-[7px] border-[1.5px] font-mono text-[11px] font-semibold',
        state === 'done' ? 'border-ink bg-ink text-bg' : state === 'cur' ? 'border-accent bg-accent-soft text-accent-strong' : state === 'off' ? 'border-dashed border-line-strong text-ink-3' : 'border-line-strong text-ink-2',
      )}
    >
      {text}
    </span>
  );
  const sheetRow = (pp: FinalPart) => {
    const here = pp === part;
    const st = (has: boolean): 'done' | 'cur' | 'todo' | 'off' => (has ? 'done' : here ? 'cur' : r.parts.indexOf(pp) > r.part ? 'off' : 'todo');
    const cells =
      pp === 'mc'
        ? c.mc.qs.map((_, i) => {
            const v = r.answers.mc[i];
            return cell(`m${i}`, v != null ? MC_KEYS[v].toUpperCase() : i + 1, st(v != null), `第 ${i + 1} 题${v != null ? '，已答' : ''}`);
          })
        : pp === 'ty'
          ? c.ty.map((t) => {
              const has = !!(r.answers.ty[t.n] || '').trim();
              return cell(`t${t.n}`, t.n, st(has), `第 ${t.n} 题${has ? '，已写' : ''}`);
            })
          : [cell('dc', `${dcNo(c)} 听写`, st(!!r.answers.dc.trim()), `第 ${dcNo(c)} 题${r.answers.dc.trim() ? '，已写' : ''}`, 2)];
    return (
      <div key={pp} className="flex items-start gap-2.5">
        <span lang="es" className={cx('w-[30px] shrink-0 pt-[7px] font-display text-[13px] font-bold', !here && r.parts.indexOf(pp) > r.part && 'text-ink-3')}>
          {partSpec(pp).no}
        </span>
        <div className="grid flex-1 grid-cols-5 gap-[5px]">{cells}</div>
      </div>
    );
  };
  const sheetN = (r.parts.includes('mc') ? c.mc.qs.length : 0) + (r.parts.includes('ty') ? c.ty.length : 0) + (r.parts.includes('dc') ? 1 : 0);

  return (
    <div ref={wrap} className="flex min-h-dvh flex-col">
      <header ref={head} className="sticky top-0 z-20 short:static flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="离开" onClick={() => void leave()} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconX />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-base font-bold">期末第 {r.set} 套 · 听力</h1>
          <span className="text-[13px] text-ink-3">
            {exam ? '考试' : '练习'} · {max} 分
          </span>
        </div>
        <ol aria-label="部分" className="flex flex-wrap gap-1.5 max-sm:order-last max-sm:w-full sm:ml-auto">
          {r.parts.map((pp, i) => {
            const cur = i === r.part;
            const done = exam ? r.played.includes(pp) : false;
            return (
              <li key={pp}>
                <button
                  type="button"
                  aria-current={cur ? 'step' : undefined}
                  disabled={exam && !cur && i < r.part}
                  onClick={() => void switchTo(i)}
                  className={cx('press flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-[13px] disabled:cursor-default', cur ? 'bg-ink font-bold text-bg' : 'border border-line bg-surface text-ink-2 hover:border-line-strong')}
                >
                  {done && !cur && (
                    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className="text-ok">
                      <path d="m5 12 5 5 9-10" />
                    </svg>
                  )}
                  {partSpec(pp).no} {partSpec(pp).name}
                </button>
              </li>
            );
          })}
        </ol>
        <span role="timer" aria-label="已用时间" className="tabular flex min-h-10 items-center gap-2 rounded-[10px] max-sm:ml-auto border border-line bg-surface px-3.5 font-mono text-[15px] font-semibold">
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="text-ink-3">
            <circle cx="12" cy="13" r="8" />
            <path d="M12 9v4l2 2M9 2h6" />
          </svg>
          {clock}
        </span>
      </header>

      <main className="tab-pane mx-auto flex w-full max-w-[1200px] flex-1 flex-wrap items-start gap-7 px-4 pt-7 pb-16 sm:px-8">
        <article className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
          {ready ? playerCard : waiting}
          {part === 'mc' ? mcPart : part === 'ty' ? tyPart : dcPart}
        </article>

        <aside aria-label="答题卡" className="intro flex min-w-0 flex-[1_1_290px] flex-col gap-4 rounded-[20px] border border-line bg-surface p-[22px] lg:sticky lg:top-24">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-bold">答题卡</h2>
            <span className="tabular font-mono text-sm font-semibold">
              {answeredOf(r)} / {sheetN}
            </span>
          </div>
          {r.parts.map(sheetRow)}
          {!exam && part === 'dc' && (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
              <span className="text-[13px] font-bold">标点读法</span>
              <dl lang="es" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
                {PUNCT_NAMES.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="font-mono font-semibold">{k}</dt>
                    <dd className="m-0 text-ink-2">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          <div className="flex flex-col gap-2.5 border-t border-line pt-3">
            <span className="text-[13px] text-ink-3">{exam ? (last ? '考试 · 按卷面播放' : '考试 · 放完自动进入下一部分') : '练习 · 可重听'}</span>
            {!last && (
              <button type="button" onClick={() => void switchTo(r.part + 1)} className="press flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-ink text-base font-bold text-bg hover:opacity-90">
                下一部分 · {partSpec(r.parts[r.part + 1]).name}
              </button>
            )}
            <button type="button" onClick={() => void submit()} className={cx('press min-h-[52px] cursor-pointer rounded-[14px] text-base font-bold', last ? 'bg-ink text-bg hover:opacity-90' : 'border border-line bg-surface text-ink hover:border-line-strong')}>
              交卷
            </button>
          </div>
        </aside>
      </main>
    </div>
  );
};

const Big = ({ pre, n, of, unit, tag }: { pre: string; n: number; of: number; unit?: string; tag?: string }) => (
  <>
    <span lang={pre === '第' ? undefined : 'es'} className="font-display text-[15px] font-semibold text-hero-ink-2">
      {pre}
    </span>
    <span className="tabular font-display text-[24px] leading-none font-bold tracking-[-0.03em] sm:text-[40px]">{n}</span>
    <span className="font-display text-[15px] font-semibold text-hero-ink-2 sm:text-lg">
      / {of}
      {unit ? ` ${unit}` : ''}
    </span>
    {tag && <span className="self-center rounded-md bg-hero-track px-2 py-0.5 text-xs font-bold text-hero-ink-2">{tag}</span>}
  </>
);

