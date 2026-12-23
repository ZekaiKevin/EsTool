// 阅读成绩与复盘：总分（滚动）、各任务得分、逐题复盘（原文里高亮证据句、你选 / 正确、解析）、按题型、走势、出卷统计。
import { sourceOf } from '../../lib/bank/model';
import { useMemo, useState } from 'react';
import { syncBankFlag } from '../bank/flags';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { KEYS, LETTERS, PAPERS, QTYPE_LABEL, plainBody } from '../../lib/read/model';
import { byType, readScore, type ReadQResult, type ReadResult, type ReadTaskResult } from '../../lib/read/grade';
import { Card, confirmDialog, cx, toast } from '../../components/ui';
import { IconChevronLeft } from '../../components/icons';
import { fmtDuration, RollNumber } from '../common';
import { score3 } from '../../lib/score';
import { Para, SourceLine, paragraphs } from './parts';
import { readConfigError, readSessions, startRead } from './run';
import { StarSaved } from '../mistakes/Star';
import { makeSavedRead, readSavedId } from '../mistakes/saved';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));


const label = (t: ReadTaskResult, q: ReadQResult, i: number) => {
  if (t.kind === 'match') return `${LETTERS[i]}${q.choices[i].includes('·') ? q.choices[i].slice(1) : ''}`;
  if (t.kind === 'gapped') return `${LETTERS[i]}) ${q.choices[i]}`;
  return `${(q.choices.length === 4 ? 'ABCD' : 'abc')[i] || KEYS[i]}) ${q.choices[i]}`;
};

/** 证据句所在的那一段（找不到就给第一段） */
const evidencePara = (t: ReadTaskResult, q: ReadQResult) => {
  const text = t.texts[q.text] || t.texts[0];
  if (!text) return null;
  const ps = paragraphs(text.body);
  const ev = q.evidence.trim();
  const hit = ps.find((p) => ev && plainBody(p).includes(ev)) || ps.find((p) => ev && plainBody(p).includes(ev.slice(0, 40)));
  return { text, para: hit || ps[0] || '', found: !!hit };
};

export const ReadReport = ({ s }: { s: Session }) => {
  const r = s.read!;
  const settings = useSettings();
  const paper = PAPERS[r.paper];
  const score = readScore(r);
  const history = useDerived(() => readSessions(r.paper).filter((x) => x.compareKey === s.compareKey && x.t <= s.t).reverse(), [s.id]);
  const prev = history.length > 1 ? history[history.length - 2] : null;
  const delta = prev ? score.shown - readScore(prev.read!).shown : null;
  const flagged = useMemo(() => new Set(r.flagged || []), [r.flagged]);
  const [all, setAll] = useState(false);
  const types = byType(r);
  const wrong = r.qs.filter((q) => !q.right && !flagged.has(q.key));
  const rest = r.qs.filter((q) => q.right || flagged.has(q.key));
  const listed = all ? [...wrong, ...rest] : wrong;
  const weakest = [...r.tasks].sort((a, b) => a.right / a.total - b.right / b.total)[0];
  const d = new Date(s.t);

  const flag = async (q: ReadQResult) => {
    const on = flagged.has(q.key);
    if (!on && !(await confirmDialog({ title: '报告问题？', body: '本题将不计分。', confirmText: '报告' }))) return;
    const next = on ? (r.flagged || []).filter((k) => k !== q.key) : [...(r.flagged || []), q.key];
    const read: ReadResult = { ...r, flagged: next };
    const sc = readScore(read);
    store.patchSession(s.id, { read, right: sc.right, total: sc.total, subtitle: r.unit === '分' ? `${fmt(sc.got)} / ${fmt(sc.max)} 分` : `${sc.right} / ${sc.total} 题` });
    syncBankFlag(s.id, r.tasks, q.taskId, next, 'r');
    toast(on ? '已取消报告' : '已报告，本题不计分', 'ok');
  };
  const start = (only?: string[]) => {
    const err = readConfigError();
    if (err) return toast(err, 'bad');
    startRead({ paper: r.paper, mode: only ? 'practice' : settings.read.mode, only, source: sourceOf(settings.read.src) });
    navigate('/read/prep');
  };

  const trend = history.slice(-6);
  const pts = trend.map((x, i) => {
    const sc = readScore(x.read!);
    return [trend.length === 1 ? 150 : 16 + (i / (trend.length - 1)) * 268, 96 - (sc.shown / Math.max(1, sc.of)) * 80] as const;
  });

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-4 border-b border-line bg-bg/90 px-4 py-3.5 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="回到阅读" onClick={() => navigate('/read')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconChevronLeft />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-[15px] font-bold">{s.title} · 成绩</h1>
          <span className="truncate text-[13px] text-ink-3">
            {d.getMonth() + 1} 月 {d.getDate()} 日 · {r.mode === 'exam' ? '考试' : '练习'} · 用时 {fmtDuration(s.durationMs)}
            {paper.minutes ? ` / ${paper.minutes}:00` : ''}
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 py-9 sm:px-8">
        <section aria-label="总分" className="intro flex flex-wrap items-center gap-x-10 gap-y-7 rounded-[24px] bg-hero p-7 text-hero-ink sm:p-8">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-2.5" style={{ viewTransitionName: 'plan-bar' }}>
              <RollNumber text={r.unit === '分' ? score3(score.shown) : fmt(score.shown)} className="font-display text-[96px] leading-[0.9] font-bold [--roll-lh:0.9] sm:text-[112px]" />
              <span className="font-display text-[28px] font-semibold text-hero-ink-2">
                / {fmt(score.of)}
                {r.unit === '分' && <span className="ml-1 text-lg">分</span>}
              </span>
            </div>
            <span className="flex flex-wrap items-center gap-2 text-sm text-hero-ink-2">
              {delta != null && (
                <span className={cx('tabular rounded-md px-2 py-0.5 font-mono font-semibold', delta > 0 ? 'bg-ok/20 text-ok-line' : delta < 0 ? 'bg-bad/20 text-bad-line' : 'bg-hero-track text-hero-ink')}>
                  {delta > 0 ? '+' : ''}
                  {fmt(delta)}
                </span>
              )}
              {delta != null ? '比上一套 · ' : ''}
              {score.right} / {score.total} 题正确
              {flagged.size > 0 && ` · ${flagged.size} 题不计分`}
            </span>
          </div>
          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-4">
            {r.tasks.map((t) => {
              const ratio = t.total ? t.right / t.total : 0;
              return (
                <div key={t.id} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm">
                    <span className="flex items-baseline gap-2">
                      <span lang="es" className="font-display font-bold">
                        {t.no}
                      </span>
                      {t.name}
                      <span className="text-xs text-hero-ink-2">{t.origin === 'corpus' ? '真实文章' : 'AI 生成'}</span>
                    </span>
                    <span className="tabular font-mono font-semibold">
                      {r.unit === '分' ? fmt(t.got) : t.right} <span className="text-hero-ink-2">/ {r.unit === '分' ? fmt(t.max) : t.total}</span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-hero-track">
                    <div className="bar-grow h-full rounded-full" style={{ width: `${Math.round(ratio * 100)}%`, background: ratio >= 0.8 ? 'var(--ok-line)' : ratio >= 0.6 ? 'var(--hero-accent)' : 'var(--bad-line)' }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex flex-[1_1_220px] flex-col gap-2.5">
            {weakest && weakest.right < weakest.total && (
              <button type="button" onClick={() => start([weakest.id])} className="press min-h-[52px] cursor-pointer rounded-[14px] bg-hero-ink text-[15px] font-bold text-hero hover:opacity-90">
                专练 {weakest.no} · {weakest.name}
              </button>
            )}
            <button type="button" onClick={() => start()} className="press min-h-[52px] cursor-pointer rounded-[14px] border border-hero-track text-[15px] font-medium text-hero-ink hover:bg-hero-track/40">
              再来一套
            </button>
          </div>
        </section>

        <div className="flex flex-wrap items-start gap-5">
          <Card as="section" aria-labelledby="rrev-h" className="intro flex min-w-0 flex-[3_1_520px] flex-col p-6 [animation-delay:80ms]">
            <div className="flex items-baseline justify-between gap-3 pb-2">
              <h2 id="rrev-h" className="text-base font-bold">
                逐题复盘
              </h2>
              <span className="text-[13px] text-ink-3">{wrong.length ? `做错 ${wrong.length} 题` : '全部答对'}</span>
            </div>
            {listed.map((q) => {
              const t = r.tasks.find((x) => x.id === q.taskId)!;
              const ev = evidencePara(t, q);
              const isFlagged = flagged.has(q.key);
              return (
                <article key={q.key} className={cx('animate-rise flex flex-col gap-3 border-t border-line py-5', isFlagged && 'opacity-60')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{q.no}</span>
                    <span lang="es" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
                      {t.no} · {t.name}
                    </span>
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent-strong">{QTYPE_LABEL[q.type]}</span>
                    {q.alt != null && <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-3">两个答案都给分</span>}
                    {q.unsure && <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-3">复核存疑</span>}
                    {q.right && <span className="rounded-md bg-ok-soft px-2 py-0.5 text-xs font-bold text-ok">答对</span>}
                    <StarSaved id={readSavedId(s.id, q.key)} make={() => makeSavedRead(s, q)} className="ml-auto" />
                    <button type="button" onClick={() => void flag(q)} className="press min-h-8 cursor-pointer rounded-lg px-2 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink">
                      {isFlagged ? '取消报告' : '报告问题'}
                    </button>
                  </div>
                  {q.stem && (
                    <p lang="es" className="font-display text-[17px] leading-normal">
                      {q.stem}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 text-sm">
                    <span className={cx('flex items-baseline gap-2 rounded-lg px-2.5 py-1.5', q.right ? 'bg-ok-soft' : 'bg-bad-soft')}>
                      <span className={cx('text-xs font-bold', q.right ? 'text-ok' : 'text-bad')}>你选</span>
                      <span lang="es" className={cx('font-display', q.user != null && !q.right && 'line-through decoration-bad/60')}>
                        {q.user == null ? '未答' : label(t, q, q.user)}
                      </span>
                    </span>
                    <span className="flex items-baseline gap-2 rounded-lg bg-ok-soft px-2.5 py-1.5">
                      <span className="text-xs font-bold text-ok">正确</span>
                      <span lang="es" className="font-display">
                        {label(t, q, q.answer)}
                        {q.alt != null && ` / ${label(t, q, q.alt)}`}
                      </span>
                    </span>
                  </div>
                  {ev && (q.evidence || t.kind === 'gapped') && (
                    <blockquote lang="es" className="rounded-xl border-l-[3px] border-line-strong bg-surface-2/60 px-4 py-3 font-display text-[15.5px] leading-relaxed text-ink-2">
                      <Para text={ev.para} mark={(_n, w) => <i>{w}</i>} gap={() => <span className="text-ink-3">_____</span>} highlight={ev.found ? q.evidence.trim() : undefined} />
                    </blockquote>
                  )}
                  {q.why && <span className="text-sm leading-relaxed text-ink-2">{q.why}</span>}
                </article>
              );
            })}
            {rest.length > 0 && (
              <button type="button" onClick={() => setAll((v) => !v)} className="press min-h-11 cursor-pointer border-t border-line text-sm font-semibold text-accent">
                {all ? '收起' : `展开其余 ${rest.length} 题`}
              </button>
            )}
          </Card>

          <div className="flex min-w-0 flex-[2_1_320px] flex-col gap-5">
            {trend.length > 1 && (
              <Card as="section" aria-labelledby="rtrend-h" className="intro flex flex-col gap-3 p-6 [animation-delay:140ms]">
                <div className="flex items-baseline justify-between">
                  <h2 id="rtrend-h" className="text-base font-bold">
                    近 {trend.length} 套
                  </h2>
                  <span className="tabular font-mono text-[13px] text-ink-3">
                    {fmt(readScore(trend[0].read!).shown)} → {fmt(score.shown)}
                  </span>
                </div>
                <svg role="img" aria-label={`近 ${trend.length} 套成绩`} viewBox="0 0 300 112" className="h-[112px] w-full">
                  <line x1="0" y1="100" x2="300" y2="100" stroke="var(--line)" />
                  <polyline className="spark-draw" points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                  <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="5" fill="var(--accent)" />
                </svg>
              </Card>
            )}
            {types.length > 1 && (
              <Card as="section" aria-labelledby="rtype-h" className="intro flex flex-col gap-3.5 p-6 [animation-delay:180ms]">
                <h2 id="rtype-h" className="text-base font-bold">
                  按题型
                </h2>
                {types.map((x) => {
                  const ratio = x.right / x.n;
                  return (
                    <div key={x.type} className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-sm">
                        <span>{x.name}</span>
                        <span className={cx('tabular font-mono font-semibold', ratio >= 0.7 ? 'text-ink' : 'text-bad')}>
                          {x.right} / {x.n}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <div className={cx('bar-grow h-full rounded-full', ratio >= 0.7 ? 'bg-accent' : 'bg-bad')} style={{ width: `${Math.round(ratio * 100)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </Card>
            )}
            <Card as="section" aria-labelledby="rgen-h" className="intro flex flex-col gap-3 p-6 [animation-delay:220ms]">
              <h2 id="rgen-h" className="text-base font-bold">
                出卷
              </h2>
              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    [r.gen.rejected, '重新生成'],
                    [r.gen.corpus, '真实文章'],
                    [r.gen.ai, 'AI 生成'],
                  ] as const
                ).map(([n, l]) => (
                  <span key={l} className="flex flex-col gap-0.5">
                    <span className="tabular font-display text-[28px] leading-none font-bold">{n}</span>
                    <span className="text-[13px] text-ink-3">{l}</span>
                  </span>
                ))}
              </div>
              {r.tasks.some((t) => t.texts[0]?.src) && (
                <div className="flex flex-col gap-1 border-t border-line pt-3">
                  {r.tasks
                    .filter((t) => t.texts[0]?.src)
                    .map((t) => (
                      <div key={t.id} className="flex gap-2">
                        <span className="font-display text-xs font-bold">{t.no}</span>
                        <SourceLine t={t.texts[0]} />
                      </div>
                    ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
};
