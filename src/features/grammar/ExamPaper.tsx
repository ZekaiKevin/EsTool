// 模拟考试作答页：整张卷子一页滚动，右边答题卡 + 计时。交卷前不判对错。
//   单项选择 —— 每题 4 个选项，点一下就选上（可以改）
//   短文选择 —— 点文中的空，底部浮起这一空的 4 个选项；选完自动跳到下一个没答的空
//   短文变位 —— 空里直接写，括号里是原形；回车跳到下一空
// 后面的部分还在出题时显示微光，前面的可以先做。
import { sourceOf } from '../../lib/bank/model';
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { navigate } from '../../app/router';
import { sfx } from '../../app/feedback';
import { useSettings } from '../../app/hooks';
import { PAPERS, ROMAN, numberQuestions, paperTotals, passageSizes } from '../../lib/ai/exam';
import { textParts } from '../../lib/ai/item';
import { SourceLine } from '../read/parts';
import type { Passage } from '../../lib/ai/model';
import { Button, Notice, Sheet, confirmDialog, cx } from '../../components/ui';
import { reducedMotion } from '../../components/motion';
import { IconChevronRight, IconX } from '../../components/icons';
import { prefsOf } from './GrammarSetup';
import { GapInput, type GapInputHandle } from './GapInput';
import { clearExam, contentOf, restartExam, setExamAnswer, submitExam, useExam, type ExamRun, type ExamSection } from './exam';

const KEYS = ['A', 'B', 'C', 'D'];
const show = (a: string) => (a === '-' ? '不填' : a);

const useClock = (from: number) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const Shimmer = ({ lines = 3, label }: { lines?: number; label: string }) => (
  <div className="flex flex-col gap-3" aria-busy="true">
    <span className="flex items-center gap-2.5 text-[13px] text-ink-3">
      <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
      {label}
    </span>
    {Array.from({ length: lines }, (_, i) => (
      <div key={i} className="shim h-[18px] rounded-md" style={{ width: `${[96, 88, 72, 92, 64][i % 5]}%` }} />
    ))}
  </div>
);

/** 审题请求两次都出错、没经过审题的题 */
const Unverified = () => (
  <span className="mr-2 inline-block rounded-md bg-warn-soft px-1.5 py-px align-middle font-sans text-[11px] font-bold tracking-normal text-warn">
    未复核
  </span>
);

/** 第 si 部分里第一题的全卷题号 */
const firstNo = (e: ExamRun, si: number) => e.sections.slice(0, si).reduce((n, s) => n + s.spec.count, 0) + 1;

export const ExamPaper = () => {
  const exam = useExam();
  const s = useSettings();
  const clock = useClock(exam?.startedAt ?? Date.now());
  /** 短文选择题当前点开的空（题目键） */
  const [active, setActive] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const inputs = useRef(new Map<string, GapInputHandle | null>());
  /** 下一次按数字键答的是哪一题；用键盘答过之后才在卷面上标出来 */
  const cur = useRef('');
  const [kb, setKb] = useState('');
  const digit = useRef<(k: number) => void>(() => {});
  /** 手机上从底部弹出的答题卡 */
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) || document.querySelector('dialog[open]')) return;
      const k = /^[1-4]$/.test(e.key) ? Number(e.key) - 1 : /^[a-d]$/i.test(e.key) ? e.key.toLowerCase().charCodeAt(0) - 97 : -1;
      if (k < 0) return;
      e.preventDefault();
      digit.current(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const content = useMemo(() => (exam ? contentOf(exam) : null), [exam]);
  const numbering = useMemo(() => (content ? numberQuestions(content) : { ready: [], slots: [] }), [content]);
  const keyByNo = useMemo(() => new Map(numbering.slots.map((x) => [x.no, x.key])), [numbering]);

  // 默认点开第一篇选择短文的第一个空
  useEffect(() => {
    if (active || !exam) return;
    const first = numbering.ready.find((q) => q.passage?.format === 'choice');
    if (first) setActive(first.key);
  }, [numbering, active, exam]);

  if (!exam || !content) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="flex flex-col items-center gap-4">
          <p className="text-ink-2">没有进行中的试卷</p>
          <Button variant="primary" onClick={() => navigate('/grammar', { replace: true })}>
            回到模拟考试
          </Button>
        </div>
      </div>
    );
  }

  const spec = PAPERS[exam.paper];
  // 题库短文练习只有其中几部分：按实际的部分算
  const totals = paperTotals({ ...spec, sections: exam.sections.map((x) => x.spec) });
  const answers = exam.answers;
  const done = numbering.ready.filter((q) => (answers[q.key] || '').trim()).length;
  const generating = exam.status === 'generating';

  // 选择题：1–4 / A–D 选当前这题，选完到下一道没答的。用键盘时才标出当前是哪题
  const choices = numbering.ready.filter((q) => (q.passage ? q.passage.format === 'choice' : true));
  const blank = (key: string) => !(answers[key] || '').trim();
  const nextBlank = (key: string) => {
    const at = choices.findIndex((q) => q.key === key);
    return [...choices.slice(at + 1), ...choices.slice(0, at)].find((q) => blank(q.key));
  };
  const answer = (key: string, v: string) => {
    setExamAnswer(key, v);
    if (v) cur.current = nextBlank(key)?.key ?? key;
  };
  const byKey = (k: number) => {
    const q = choices.find((x) => x.key === cur.current) ?? choices.find((x) => blank(x.key));
    const o = q && (q.passage ? q.passage.gaps[q.gap ?? 0].options : q.item.gaps[0].options)?.[k];
    if (!q || !o) return;
    answer(q.key, o);
    const next = choices.find((x) => x.key === cur.current)!;
    setKb(next.key);
    if (next.passage) setActive(next.key);
    document.getElementById(`q-${next.no}`)?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  digit.current = byKey;

  const goTo = (key: string, no: number) => {
    const q = numbering.ready.find((x) => x.key === key);
    if (!q) return;
    if (q.passage?.format === 'choice') setActive(key);
    const el = document.getElementById(`q-${no}`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (q.passage?.format === 'fill') setTimeout(() => inputs.current.get(key)?.focus(), 250);
    setFlash(key);
    setTimeout(() => setFlash((f) => (f === key ? null : f)), 1200);
  };

  /** 选择短文：选完跳到同一篇里下一个没答的空 */
  const pickInPassage = (key: string, value: string) => {
    setKb('');
    answer(key, value);
    const [sec, pi] = key.split(':');
    const same = numbering.ready.filter((q) => q.key.startsWith(`${sec}:${pi}:`));
    const at = same.findIndex((q) => q.key === key);
    const next = [...same.slice(at + 1), ...same.slice(0, at)].find((q) => !(answers[q.key] || '').trim() && q.key !== key);
    if (next) setActive(next.key);
  };

  const exit = async () => {
    navigate('/grammar');
  };

  const submit = async () => {
    const left = numbering.slots.length - done;
    if (generating && !(await confirmDialog({ title: '试卷生成中，确定交卷？', body: '未生成的题不计分。', confirmText: '交卷' }))) return;
    if (!generating && left > 0 && !(await confirmDialog({ title: `${left} 题未答，确定交卷？`, body: '未答的题计为错误。', confirmText: '交卷' }))) return;
    const r = submitExam();
    if (!r) return;
    sfx.done();
    navigate(`/result/${r.id}`, { replace: true, onCommit: clearExam });
  };

  const retryAll = () => {
    const g = prefsOf(s.grammar);
    restartExam(exam, s.ai, { verify: g.verify, bank: sourceOf((g as { src?: unknown }).src) });
    setActive(null);
  };

  const fillKey = (si: number, pi: number, gi: number) => `${content.sections[si].spec.id}:${pi}:${gi}`;
  /** 变位空：回车跳到下一空（跨篇） */
  const onFillKey = (key: string) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const fills = numbering.ready.filter((q) => q.passage?.format === 'fill');
    const at = fills.findIndex((q) => q.key === key);
    const next = fills[at + 1];
    if (next) {
      inputs.current.get(next.key)?.focus();
      document.getElementById(`q-${next.no}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };

  // ------------------------------------------------------------------ 各部分

  const singleSection = (sec: ExamSection, si: number) => {
    const base = firstNo(exam, si);
    return (
      <div className="flex flex-col">
        {Array.from({ length: sec.spec.count }, (_, i) => {
          const it = sec.items[i];
          const no = base + i;
          const key = `${sec.spec.id}:${i}`;
          if (!it) {
            return (
              <div key={i} className="border-t border-line py-5 first:border-t-0">
                {i === sec.items.length && sec.status === 'generating' ? (
                  <Shimmer lines={2} label={sec.pending ? `正在出第 ${no} 题 · 复核中 ${sec.pending}` : `正在出第 ${no} 题`} />
                ) : sec.status === 'generating' ? null : (
                  <span className="text-[13px] text-ink-3">第 {no} 题生成失败</span>
                )}
              </div>
            );
          }
          const picked = answers[key];
          return (
            <div key={it.id} id={`q-${no}`} className={cx('animate-rise flex scroll-mt-28 flex-col gap-3 border-t border-line py-5 first:border-t-0', flash === key && 'q-flash')}>
              <p lang="es" className="font-display text-[19px] leading-[1.65] text-pretty sm:text-[20px]">
                <span className={cx('tabular mr-2.5 font-mono text-[13px] font-semibold', kb === key ? 'rounded-md bg-accent px-1.5 py-0.5 text-accent-ink' : 'text-ink-3')}>{no}</span>
                {it.verified === false && <Unverified />}
                {textParts(it).map((p, k) =>
                  p.type === 'text' ? (
                    <Fragment key={k}>{p.text}</Fragment>
                  ) : (
                    <span key={k} className={cx('mx-1 inline-block min-w-[3.2em] border-b-[2.5px] px-1.5 text-center font-semibold transition-colors duration-(--dur-tap)', picked ? 'border-ink' : 'border-accent')}>
                      {picked ? (
                        <span key={picked} className="rise-in">
                          {show(picked)}
                        </span>
                      ) : (
                        ' '
                      )}
                    </span>
                  ),
                )}
              </p>
              <div role="radiogroup" aria-label={`第 ${no} 题`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(it.gaps[0].options || []).map((o, k) => {
                  const on = picked === o;
                  return (
                    <button
                      key={o}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => {
                        setKb('');
                        answer(key, on ? '' : o);
                      }}
                      className={cx(
                        'press flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[11px] border-[1.5px] px-3 text-left',
                        on ? 'border-ink bg-ink text-bg' : 'border-line bg-surface hover:border-line-strong',
                      )}
                    >
                      <span className={cx('grid size-[22px] shrink-0 place-items-center rounded-md font-mono text-xs font-semibold', on ? 'bg-bg/15' : 'bg-surface-2 text-ink-2')}>{KEYS[k]}</span>
                      <span lang="es" className="font-display text-[16.5px] font-medium">
                        {show(o)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const choicePassage = (p: Passage, si: number, pi: number, base: number) => {
    const activeHere = active && active.startsWith(`${content.sections[si].spec.id}:${pi}:`) ? active : null;
    const gi = activeHere ? Number(activeHere.split(':')[2]) : -1;
    const gap = gi >= 0 ? p.gaps[gi] : null;
    return (
      <div className="flex flex-col gap-4">
        <p lang="es" className="font-display text-[18.5px] leading-[2.2] text-pretty sm:text-[19.5px]">
          {textParts({ format: 'cloze', text: p.text, gaps: p.gaps }).map((part, k) => {
            if (part.type === 'text') return <Fragment key={k}>{part.text}</Fragment>;
            const key = fillKey(si, pi, part.index);
            const no = base + part.index;
            const val = answers[key];
            const on = key === activeHere;
            return (
              <button
                key={k}
                id={`q-${no}`}
                type="button"
                aria-pressed={on}
                aria-label={`第 ${no} 空${val ? `，已选 ${show(val)}` : ''}`}
                onClick={() => setActive(key)}
                className={cx(
                  'press mx-0.5 inline-flex min-h-[34px] scroll-mt-28 cursor-pointer items-baseline gap-1.5 rounded-[9px] border-[1.5px] px-2.5 align-baseline text-[17px]',
                  on ? 'border-accent bg-accent-soft text-accent-strong' : val ? 'border-ink bg-ink text-bg' : 'border-line-strong bg-surface hover:border-accent',
                  flash === key && 'q-flash',
                )}
              >
                <span className={cx('tabular font-mono text-[11px] font-semibold', on ? 'text-accent' : val ? 'text-bg/70' : 'text-ink-3')}>{no}</span>
                <span key={val || ''} className={cx('min-w-[2.2em] text-center font-semibold', val && 'animate-fade')}>
                  {val ? show(val) : ' '}
                </span>
              </button>
            );
          })}
        </p>
        {gap && activeHere && (
          <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-hero p-3 text-hero-ink shadow-lift">
            <span className="px-1.5 text-[13px] text-hero-ink-2">
              第 <span className="tabular font-mono font-semibold text-hero-ink">{base + gi}</span> 空
            </span>
            <div key={activeHere} role="radiogroup" aria-label={`第 ${base + gi} 空的选项`} className="animate-rise grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
              {(gap.options || []).map((o, k) => {
                const on = answers[activeHere] === o;
                return (
                  <button
                    key={o}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => pickInPassage(activeHere, o)}
                    className={cx('press flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border-[1.5px] px-3', on ? 'border-hero-ink bg-hero-ink text-hero' : 'border-hero-track hover:border-hero-ink-2')}
                  >
                    <span className="font-mono text-xs font-semibold opacity-70">{KEYS[k]}</span>
                    <span lang="es" className="font-display text-[16.5px] font-medium">
                      {show(o)}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="下一空"
              onClick={() => setActive(fillKey(si, pi, (gi + 1) % p.gaps.length))}
              className="press grid size-11 cursor-pointer place-items-center rounded-[10px] border border-hero-track text-hero-ink"
            >
              <IconChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const fillPassage = (p: Passage, si: number, pi: number, base: number) => (
    <p lang="es" className="font-display text-[18.5px] leading-[2.3] text-pretty sm:text-[19.5px]">
      {textParts({ format: 'cloze', text: p.text, gaps: p.gaps }).map((part, k) => {
        if (part.type === 'text') return <Fragment key={k}>{part.text}</Fragment>;
        const key = fillKey(si, pi, part.index);
        const no = base + part.index;
        return (
          <span key={k} id={`q-${no}`} className={cx('inline scroll-mt-28 rounded-md whitespace-nowrap', flash === key && 'q-flash')}>
            <sup className="tabular mr-0.5 font-mono text-[0.55em] font-semibold text-ink-3">{no}</sup>
            <GapInput
              ref={(el) => {
                inputs.current.set(key, el);
              }}
              label={`第 ${no} 空`}
              value={answers[key] || ''}
              onChange={(v) => answer(key, v)}
              onKeyDown={onFillKey(key)}
              minCh={6}
            />
            {part.base && <span className="mr-0.5 font-sans text-[0.7em] font-medium text-ink-3">({part.base})</span>}
          </span>
        );
      })}
    </p>
  );

  const passageSection = (sec: ExamSection, si: number) => {
    let base = firstNo(exam, si);
    const sizes = passageSizes(sec.spec);
    const ready = sec.passages.filter(Boolean).length;
    return (
      <div className="flex flex-col gap-8">
        {sizes.map((size, pi) => {
          const p = sec.passages[pi];
          const start = base;
          base += size;
          return (
            <div key={pi} className={cx('flex flex-col gap-4', pi > 0 && 'border-t border-line pt-7')}>
              {(sizes.length > 1 || p?.verified === false || p?.src) && (
                <span className="flex flex-wrap items-center gap-2 text-xs font-bold tracking-[0.08em] text-ink-3">
                  {sizes.length > 1 && `短文 ${pi + 1}`}
                  {p?.src && <span className="rounded-md bg-ok-soft px-1.5 py-0.5 tracking-normal text-ok">真实文章</span>}
                  {p?.verified === false && <Unverified />}
                </span>
              )}
              {p ? (
                <div className="animate-rise">
                  {p.format === 'choice' ? choicePassage(p, si, pi, start) : fillPassage(p, si, pi, start)}
                  {p.src && (
                    <div className="mt-3">
                      <SourceLine t={{ id: '', title: '', body: '', src: p.src }} />
                    </div>
                  )}
                </div>
              ) : sec.status === 'generating' ? (
                <Shimmer lines={4} label={sizes.length > 1 ? `正在出短文 · ${ready * size} / ${sec.spec.count}` : '正在出短文'} />
              ) : (
                <span className="text-[13px] text-ink-3">短文生成失败{sec.note ? `：${sec.note}` : ''}</span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const unanswered = numbering.slots.length - done;
  /** 答题卡：电脑在右侧，手机从底部弹出 */
  const card = (close?: () => void) => (
    <>
      {content.sections.map((sec, si) => (
        <div key={sec.spec.id} className="flex flex-col gap-2">
          <span className="text-xs font-bold text-ink-3">
            {ROMAN[si]} · {sec.spec.name}
          </span>
          <div className="grid grid-cols-8 gap-1.5">
            {numbering.slots
              .filter((x) => x.section === sec.spec.id)
              .map((x) => {
                const val = (answers[x.key] || '').trim();
                const on = x.key === active;
                return (
                  <button
                    key={x.key}
                    type="button"
                    disabled={!x.ready}
                    aria-label={`第 ${x.no} 题${val ? '，已答' : x.ready ? '，未答' : '，还在出题'}`}
                    onClick={() => {
                      close?.();
                      goTo(keyByNo.get(x.no)!, x.no);
                    }}
                    className={cx(
                      'press tabular grid cursor-pointer place-items-center rounded-[7px] border-[1.5px] font-mono font-semibold disabled:cursor-default',
                      close ? 'h-10 text-[13px]' : 'h-[30px] text-[11px]',
                      !x.ready && 'border-dashed border-line-strong text-ink-3/70',
                      x.ready && val && 'border-ink bg-ink text-bg',
                      x.ready && !val && (on ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong text-ink-2 hover:border-accent'),
                    )}
                  >
                    {x.no}
                  </button>
                );
              })}
          </div>
        </div>
      ))}
      <span className="border-t border-line pt-4 text-[13px] text-ink-3">{generating ? '试卷生成中' : unanswered ? `${unanswered} 题未答` : '已全部作答'}</span>
    </>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="离开考试" onClick={() => void exit()} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconX />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-[15px] font-bold">{exam.title}</h1>
          <span className="text-[13px] text-ink-3 max-sm:hidden">
            {totals.count} 题{totals.points != null && ` · ${totals.points} 分`}
          </span>
          <span className="tabular font-mono text-[13px] text-ink-3 sm:hidden">{clock}</span>
        </div>
        <span className="ml-auto flex items-center gap-2 sm:gap-3">
          <button type="button" aria-haspopup="dialog" aria-label={`答题卡，已答 ${done} / ${numbering.slots.length}`} onClick={() => setSheet(true)} className="press tabular min-h-10 cursor-pointer rounded-[10px] border border-line bg-surface px-3 font-mono text-sm font-semibold text-ink-2 hover:border-line-strong lg:hidden">
            {done}/{numbering.slots.length}
          </button>
          <span role="timer" aria-label="已用时间" className="tabular flex min-h-10 items-center max-sm:hidden gap-2 rounded-[10px] border border-line bg-surface px-3.5 font-mono text-[15px] font-semibold">
            <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="text-ink-3">
              <circle cx="12" cy="13" r="8" />
              <path d="M12 9v4l2 2M9 2h6" />
            </svg>
            {clock}
          </span>
          <Button size="sm" variant="primary" onClick={() => void submit()} disabled={!numbering.ready.length}>
            交卷
          </Button>
        </span>
      </header>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="答题卡">
        {card(() => setSheet(false))}
      </Sheet>

      <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-wrap items-start gap-7 px-4 pt-8 pb-16 sm:px-8">
        <article className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
          {exam.status === 'error' && (
            <div className="flex flex-col gap-4">
              <Notice tone="bad">{exam.error || '没有可用的题目'}</Notice>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="primary" onClick={retryAll}>
                  重新生成
                </Button>
                <Button variant="secondary" onClick={() => navigate('/grammar', { replace: true })}>
                  返回
                </Button>
              </div>
            </div>
          )}
          {exam.sections.map((sec, si) => (
            <section
              key={sec.spec.id}
              aria-labelledby={`sec-${sec.spec.id}`}
              className="intro flex flex-col gap-4 rounded-[20px] border border-line bg-surface px-5 py-6 sm:px-8"
             
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 id={`sec-${sec.spec.id}`} className="text-[17px] font-black">
                  {ROMAN[si]}、{sec.spec.name}
                </h2>
                <span className="text-[13px] text-ink-3">
                  {sec.spec.count} {sec.spec.kind === 'passage' ? '空' : '题'}
                  {sec.spec.points != null && ` · 每${sec.spec.kind === 'passage' ? '空' : '题'} ${sec.spec.points} 分`}
                </span>
              </div>
              {sec.spec.kind === 'items' ? singleSection(sec, si) : passageSection(sec, si)}
              {sec.note && sec.status !== 'generating' && sec.status !== 'error' && <p className="text-[13px] text-ink-3">{sec.note}</p>}
            </section>
          ))}
        </article>

        <aside aria-label="答题卡" className="intro flex min-w-0 flex-[1_1_280px] flex-col gap-4 rounded-[20px] border border-line bg-surface p-5 max-lg:hidden lg:sticky lg:top-24">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-bold">答题卡</h2>
            <span className="tabular font-mono text-sm font-semibold">
              {done} / {numbering.slots.length}
            </span>
          </div>
          {card()}
        </aside>
      </main>
    </div>
  );
};
