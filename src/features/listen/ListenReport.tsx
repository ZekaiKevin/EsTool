// 听力成绩与复盘：总分（数字滚上去）、各任务得分、逐题复盘（原文高亮证据句、中文、重听这一段）、近几套走势、按口音、出卷统计。
import { sourceOf } from '../../lib/bank/model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { syncBankFlag } from '../bank/flags';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import type { Session } from '../../lib/db/types';
import { TASKS, VARIETY_LABEL, plainText, type Segment } from '../../lib/listen/model';
import { choiceLabel } from '../../lib/listen/parse';
import { byVariety, scoreOf, type ListenQResult, type ListenResult, type ListenTaskResult } from '../../lib/listen/grade';
import { Card, confirmDialog, cx, toast } from '../../components/ui';
import { Reveal } from '../../components/motion';
import { IconChevronLeft, IconSpeaker } from '../../components/icons';
import { fmtDuration, RollNumber } from '../common';
import { clipUrl, listenConfigError, listenSessions, startListen } from './run';
import { StarSaved } from '../mistakes/Star';
import { listenSavedId, makeSavedListen } from '../mistakes/saved';
import { mayReplace } from '../ResumeStrip';


const ACCENT_NAME = { es: '西班牙', mix: '拉美混合' };

/** 证据句所在的那几句台词（前后各带一句），证据句高亮 */
const context = (seg: Segment | undefined, evidence: string) => {
  if (!seg) return null;
  const norm = (t: string) => plainText(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const e = norm(evidence);
  const head = e.split(' ').slice(0, 5).join(' ');
  let at = seg.turns.findIndex((t) => e && norm(t.text).includes(e));
  if (at < 0 && head.length > 10) at = seg.turns.findIndex((t) => norm(t.text).includes(head));
  const from = Math.max(0, (at < 0 ? 0 : at) - 1);
  const to = Math.min(seg.turns.length, (at < 0 ? 2 : at + 2));
  return { turns: seg.turns.slice(from, to).map((t, k) => ({ ...t, hit: from + k === at })), at };
};

/** 一句台词里把证据句标出来 */
const Marked = ({ text, evidence }: { text: string; evidence: string }) => {
  const t = plainText(text);
  const e = plainText(evidence);
  const i = e ? t.toLowerCase().indexOf(e.toLowerCase()) : -1;
  if (i < 0) return <mark className="rounded bg-warn-soft px-0.5 text-ink">{t}</mark>;
  return (
    <>
      {t.slice(0, i)}
      <mark className="rounded bg-warn-soft px-0.5 text-ink">{t.slice(i, i + e.length)}</mark>
      {t.slice(i + e.length)}
    </>
  );
};

let player: HTMLAudioElement | null = null;

export const ListenReport = ({ s }: { s: Session }) => {
  const r = s.listen!;
  const settings = useSettings();
  const flagged = useMemo(() => new Set(r.flagged || []), [r.flagged]);
  const score = scoreOf(r);
  const history = useDerived(() => listenSessions(r.level).filter((x) => x.compareKey === s.compareKey && x.t <= s.t).reverse(), [s.id]);
  const prev = history.length > 1 ? history[history.length - 2] : null;
  const delta = prev ? score.right - scoreOf(prev.listen!).right : null;
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [playing, setPlaying] = useState<string | null>(null);
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => () => stopRef.current(), []);

  const taskOf = (q: ListenQResult) => r.tasks.find((t) => t.id === q.taskId)!;
  const wrong = r.qs.filter((q) => !q.right && !flagged.has(q.key));
  const rest = r.qs.filter((q) => q.right || flagged.has(q.key));
  const listed = all ? [...wrong, ...rest] : wrong;
  const weakest = [...r.tasks].sort((a, b) => a.right / a.total - b.right / b.total)[0];
  const d = new Date(s.t);
  const varieties = byVariety(r);

  const play = async (q: ListenQResult) => {
    stopRef.current();
    if (playing === q.key) return setPlaying(null);
    const clip = await clipUrl(s.id, q.segId);
    if (!clip) return setMissing((m) => ({ ...m, [q.key]: true }));
    player ??= new Audio();
    const a = player;
    a.src = clip.url;
    a.playbackRate = 1;
    const end = () => setPlaying((p) => (p === q.key ? null : p));
    a.onended = end;
    stopRef.current = () => {
      a.pause();
      end();
    };
    setPlaying(q.key);
    void a.play().catch(end);
  };

  const flag = async (q: ListenQResult) => {
    const on = flagged.has(q.key);
    if (!on && !(await confirmDialog({ title: '报告问题？', body: '本题将不计分。', confirmText: '报告' }))) return;
    const next = on ? (r.flagged || []).filter((k) => k !== q.key) : [...(r.flagged || []), q.key];
    const listen: ListenResult = { ...r, flagged: next };
    const sc = scoreOf(listen);
    store.patchSession(s.id, { listen, right: sc.right, total: sc.total, subtitle: `${sc.right} / ${sc.total} 题` });
    syncBankFlag(s.id, r.tasks, q.taskId, next, 'l');
    toast(on ? '已取消报告' : '已报告，本题不计分', 'ok');
  };

  const start = async (only?: string[]) => {
    const err = listenConfigError();
    if (err) return toast(err, 'bad');
    if (!(await mayReplace('listen'))) return;
    startListen({ level: r.level, mode: only ? 'practice' : settings.listen.mode, accent: r.accent, only, source: sourceOf(settings.listen.src) });
    navigate('/listen/prep');
  };

  const trend = history.slice(-6);
  const pts = trend.map((x, i) => {
    const sc = scoreOf(x.listen!);
    return [trend.length === 1 ? 150 : 16 + (i / (trend.length - 1)) * 268, 96 - (sc.right / Math.max(1, sc.total)) * 80] as const;
  });

  const tag = (q: ListenQResult, t: ListenTaskResult) => {
    const no = `Tarea ${t.no.slice(1)}`;
    if (t.kind === 'bank') return `${no} · ${r.level === 'A2' ? 'Mensaje' : 'Persona'} ${q.seg + 1}`;
    return no;
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-4 border-b border-line bg-bg/90 px-4 py-3.5 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="回到听力" onClick={() => navigate('/listen')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconChevronLeft />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-[15px] font-bold">{s.title} · 成绩</h1>
          <span className="truncate text-[13px] text-ink-3">
            {d.getMonth() + 1} 月 {d.getDate()} 日 · {r.mode === 'exam' ? '考试' : '练习'}
            {r.level === 'B1' ? ` · ${ACCENT_NAME[r.accent]}` : ''} · 用时 {fmtDuration(s.durationMs)}
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 py-9 sm:px-8">
        <section aria-label="总分" className="intro flex flex-wrap items-center gap-x-10 gap-y-7 rounded-[24px] bg-hero p-7 text-hero-ink sm:p-8">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-2.5">
              <RollNumber text={String(score.right)} className="font-display text-[96px] leading-[0.9] font-bold [--roll-lh:0.9] sm:text-[112px]" />
              <span className="font-display text-[28px] font-semibold text-hero-ink-2">/ {score.total}</span>
            </div>
            <span className="flex flex-wrap items-center gap-2 text-sm text-hero-ink-2">
              {delta != null && (
                <span className={cx('tabular rounded-md px-2 py-0.5 font-mono font-semibold', delta > 0 ? 'bg-ok/20 text-ok-line' : delta < 0 ? 'bg-bad/20 text-bad-line' : 'bg-hero-track text-hero-ink')}>
                  {delta > 0 ? '+' : ''}
                  {delta}
                </span>
              )}
              {delta != null ? '比上一套' : `DELE ${r.level} · 共 ${TASKS[r.level].length} 个任务`}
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
                    </span>
                    <span className="tabular font-mono font-semibold">
                      {t.right} <span className="text-hero-ink-2">/ {t.total}</span>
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
                专练 Tarea {weakest.no.slice(1)}
              </button>
            )}
            <button type="button" onClick={() => start()} className="press min-h-[52px] cursor-pointer rounded-[14px] border border-hero-track text-[15px] font-medium text-hero-ink hover:bg-hero-track/40">
              再来一套
            </button>
          </div>
        </section>

        <div className="flex flex-wrap items-start gap-5">
          <Card as="section" aria-labelledby="lrev-h" className="intro flex min-w-0 flex-[3_1_520px] flex-col p-6">
            <div className="flex items-baseline justify-between gap-3 pb-2">
              <h2 id="lrev-h" className="text-base font-bold">
                逐题复盘
              </h2>
              <span className="text-[13px] text-ink-3">{wrong.length ? `做错 ${wrong.length} 题` : '全部答对'}</span>
            </div>
            {listed.map((q) => {
              const t = taskOf(q);
              const seg = t.segments[q.seg];
              const ctx = context(seg, q.evidence);
              const isOpen = !!open[q.key];
              const isFlagged = flagged.has(q.key);
              const two = (seg?.speakers.length || 1) > 1;
              return (
                <article key={q.key} className={cx('animate-rise flex flex-col gap-3 border-t border-line py-5', isFlagged && 'opacity-60')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{q.no}</span>
                    <span lang="es" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
                      {tag(q, t)}
                    </span>
                    {r.level === 'B1' && r.accent === 'mix' && <span className="rounded-md bg-warn-soft px-2 py-0.5 text-xs font-bold text-warn">{VARIETY_LABEL[q.variety]}</span>}
                    {q.alt != null && <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-3">两个答案都给分</span>}
                    {q.unsure && <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-3">复核存疑</span>}
                    {q.right && <span className="rounded-md bg-ok-soft px-2 py-0.5 text-xs font-bold text-ok">答对</span>}
                    <button type="button" onClick={() => void flag(q)} className="press ml-auto min-h-8 cursor-pointer rounded-lg px-2 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink">
                      {isFlagged ? '取消报告' : '报告问题'}
                    </button>
                  </div>
                  {q.stem && (
                    <p lang="es" className="font-display text-[18px] leading-normal">
                      {q.stem}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 text-sm">
                    <span className={cx('flex items-baseline gap-2 rounded-lg px-2.5 py-1.5', q.right ? 'bg-ok-soft' : 'bg-bad-soft')}>
                      <span className={cx('text-xs font-bold', q.right ? 'text-ok' : 'text-bad')}>你选</span>
                      <span lang="es" className={cx('font-display', q.user != null && !q.right && 'line-through decoration-bad/60')}>
                        {q.user == null ? '未答' : choiceLabel(t, q, q.user, t.pair)}
                      </span>
                    </span>
                    <span className="flex items-baseline gap-2 rounded-lg bg-ok-soft px-2.5 py-1.5">
                      <span className="text-xs font-bold text-ok">正确</span>
                      <span lang="es" className="font-display">
                        {choiceLabel(t, q, q.answer, t.pair)}
                        {q.alt != null && ` / ${choiceLabel(t, q, q.alt, t.pair)}`}
                      </span>
                    </span>
                  </div>
                  {ctx && (
                    <blockquote lang="es" className="flex flex-col gap-1.5 rounded-xl border-l-[3px] border-line-strong bg-surface-2/60 px-4 py-3 font-display text-[16px] leading-relaxed text-ink-2">
                      {ctx.turns.map((tt, k) => (
                        <span key={k}>
                          {two && <b className="mr-1.5 font-sans text-[13px] font-bold text-ink-3">{tt.s}</b>}
                          {tt.hit ? <Marked text={tt.text} evidence={q.evidence} /> : plainText(tt.text)}
                        </span>
                      ))}
                    </blockquote>
                  )}
                  {ctx && (
                    <Reveal open={isOpen}>
                      <p className="text-sm leading-relaxed text-ink-2">
                        {ctx.turns
                          .map((tt) => tt.zh)
                          .filter(Boolean)
                          .join(' ')}
                      </p>
                    </Reveal>
                  )}
                  {q.why && <span className="text-sm leading-relaxed text-ink-2">{q.why}</span>}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={playing === q.key}
                      disabled={missing[q.key]}
                      onClick={() => void play(q)}
                      className={cx('press flex min-h-10 cursor-pointer items-center gap-2 rounded-[10px] border px-3.5 text-sm disabled:cursor-default disabled:opacity-50', playing === q.key ? 'border-ink bg-ink text-bg' : 'border-line text-ink-2 hover:bg-surface-2')}
                    >
                      {playing === q.key ? (
                        <span aria-hidden className="flex h-4 items-center gap-[2px]">
                          {[60, 100, 70].map((h, k) => (
                            <span key={k} className="lwave on w-[3px] rounded-sm bg-current" style={{ height: `${h}%`, animationDelay: `${k * 0.12}s` }} />
                          ))}
                        </span>
                      ) : (
                        <IconSpeaker size={16} />
                      )}
                      {missing[q.key] ? '音频已清理' : playing === q.key ? '正在重听' : '重听这段'}
                    </button>
                    {ctx && ctx.turns.some((tt) => tt.zh) && (
                      <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [q.key]: !o[q.key] }))} className="press min-h-10 cursor-pointer rounded-[10px] border border-line px-3.5 text-sm text-ink-2 hover:bg-surface-2">
                        {isOpen ? '收起中文' : '中文'}
                      </button>
                    )}
                    <StarSaved id={listenSavedId(s.id, q.key)} make={() => makeSavedListen(s, q)} className="min-h-10" />
                  </div>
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
              <Card as="section" aria-labelledby="ltrend-h" className="intro flex flex-col gap-3 p-6">
                <div className="flex items-baseline justify-between">
                  <h2 id="ltrend-h" className="text-base font-bold">
                    近 {trend.length} 套
                  </h2>
                  <span className="tabular font-mono text-[13px] text-ink-3">
                    {scoreOf(trend[0].listen!).right} → {score.right}
                  </span>
                </div>
                <svg role="img" aria-label={`近 ${trend.length} 套成绩：${trend.map((x) => scoreOf(x.listen!).right).join('、')}`} viewBox="0 0 300 112" className="h-[112px] w-full">
                  <line x1="0" y1="100" x2="300" y2="100" stroke="var(--line)" />
                  <polyline className="spark-draw" points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                  <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="5" fill="var(--accent)" />
                </svg>
              </Card>
            )}

            {varieties.length > 1 && (
              <Card as="section" aria-labelledby="lacc-h" className="intro flex flex-col gap-3.5 p-6">
                <h2 id="lacc-h" className="text-base font-bold">
                  按口音
                </h2>
                {varieties.map((v) => {
                  const ratio = v.right / v.n;
                  return (
                    <div key={v.variety} className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-sm">
                        <span>{v.name}</span>
                        <span className={cx('tabular font-mono font-semibold', ratio >= 0.7 ? 'text-ink' : 'text-bad')}>
                          {v.right} / {v.n}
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

            <Card as="section" aria-labelledby="lgen-h" className="intro flex flex-col gap-3 p-6">
              <h2 id="lgen-h" className="text-base font-bold">
                出卷
              </h2>
              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    [r.gen.rejected, '重新生成'],
                    [r.gen.resynth, '重新合成'],
                    [r.gen.clips, '段音频'],
                  ] as const
                ).map(([n, label]) => (
                  <span key={label} className="flex flex-col gap-0.5">
                    <span className="tabular font-display text-[28px] leading-none font-bold">{n}</span>
                    <span className="text-[13px] text-ink-3">{label}</span>
                  </span>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
};
