// 期末听力成绩与复盘：总分和各部分；听力理解看错题和原文依据；听译对照参考译文（AI 批改或自评）；听写在原文上标出错误、按本卷细则扣分。
import { Fragment, useState, type ReactNode } from 'react';
import { navigate } from '../../app/router';
import { cx } from '../../components/ui';
import { Reveal } from '../../components/motion';
import { RollNumber } from '../shared/common';
import { score3 } from '../../lib/score';
import { IconChevronLeft } from '../../components/icons';
import type { Session } from '../../lib/db/types';
import { MC_KEYS } from '../../lib/listen/model';
import { bank } from '../../lib/bank/store';
import { partSpec, type FinalPart } from '../../lib/final/model';
import { fmtScore, tyPending, tyScore, type FinalResult } from '../../lib/final/grade';
import { LOST_LABEL, spaceBefore, type DcMark } from '../../lib/final/dictado';
import { playOne, stopAudio, unlockAudio } from '../listen/player';
import { goListen } from '../listen/ListenPage';
import { mayReplace } from '../shared/ResumeStrip';
import { canAiGrade, finalClipUrl, gradeError, gradeTy, isGrading, selfGradeTy, startFinal, useTyGrading } from './run';

const fmtDur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export const FinalReport = ({ s }: { s: Session }) => {
  const r = s.final!;
  useTyGrading();
  const d = new Date(s.t);
  const pending = tyPending(r.ty);
  const again = async () => {
    if (!bank.get(r.entryId)) return goListen('final');
    if (!(await mayReplace('final'))) return;
    startFinal({ entryId: r.entryId, mode: r.mode, parts: r.parts });
    navigate('/listen/final/exam');
  };
  const partScore = (p: FinalPart) => (p === 'mc' ? `${r.mc!.right} / ${r.mc!.total}` : p === 'ty' ? `${fmtScore(tyScore(r.ty!))} / ${r.ty!.length * 2}` : `${fmtScore(r.dc!.res.score)} / ${r.dc!.res.max}`);
  const partRatio = (p: FinalPart) => (p === 'mc' ? r.mc!.right / Math.max(1, r.mc!.total) : p === 'ty' ? tyScore(r.ty!) / Math.max(1, r.ty!.length * 2) : r.dc!.res.score / r.dc!.res.max);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-4 sm:px-8">
        <button type="button" aria-label="回到听力" onClick={() => goListen('final')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconChevronLeft />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-base font-bold">{s.title} · 成绩</h1>
          <span className="text-[13px] text-ink-3">
            {d.getMonth() + 1} 月 {d.getDate()} 日 · {r.mode === 'exam' ? '考试' : '练习'} · 用时 {fmtDur(s.durationMs)}
          </span>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={() => goListen('final')} className="press min-h-11 cursor-pointer rounded-xl border border-line bg-surface px-4 text-sm font-semibold hover:border-line-strong">
            换一套
          </button>
          <button type="button" onClick={() => void again()} className="press min-h-11 cursor-pointer rounded-xl bg-ink px-4 text-sm font-bold text-bg hover:opacity-90">
            再做一遍
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pt-8 pb-16 sm:px-8">
        <section aria-label="总分" className="intro flex flex-wrap items-center gap-x-12 gap-y-7 rounded-3xl bg-hero p-8 text-hero-ink">
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2.5">
              <RollNumber text={score3(r.score)} className="font-display text-[96px] leading-[0.9] font-bold [--roll-lh:0.9]" />
              <span className="font-display text-[32px] font-semibold text-hero-ink-2">/ {r.max}</span>
            </div>
            <span className="text-sm text-hero-ink-2">{pending ? `听译还有 ${pending} 题未评分` : !r.ty ? '' : r.ty.some((t) => t.by === 'ai') ? (r.ty.some((t) => t.by === 'self') ? '听译为 AI 批改和自评' : '听译为 AI 批改') : '听译为自评'}</span>
          </div>
          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-4">
            {r.parts.map((p) => (
              <button key={p} type="button" onClick={() => scrollTo(`part-${p}`)} className="press flex cursor-pointer flex-col gap-1.5 text-left">
                <span className="flex items-baseline gap-2.5">
                  <span lang="es" className="w-[34px] shrink-0 font-display text-sm font-bold text-hero-ink-2">
                    {partSpec(p).no}
                  </span>
                  <span className="flex-1 text-[15px] font-semibold">{partSpec(p).name}</span>
                  <span className="tabular font-mono text-[15px] font-semibold">{partScore(p)}</span>
                </span>
                <span className="ml-11 h-2 overflow-hidden rounded-full bg-hero-track">
                  <span className="bar-grow block h-full rounded-full bg-hero-accent" style={{ width: `${Math.round(partRatio(p) * 100)}%` }} />
                </span>
              </button>
            ))}
          </div>
        </section>

        {r.mc && <McSection r={r} />}
        {r.ty && <TySection s={s} r={r} />}
        {r.dc && <DcSection r={r} />}
      </main>
    </div>
  );
};

const Head = ({ id, no, name, score, children }: { id: string; no: string; name: string; score: string; children?: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-6 py-[18px]">
    <h2 id={id} className="text-[17px] font-bold">
      {no} {name}
    </h2>
    <span className="tabular font-mono text-sm font-semibold text-ink-2">{score}</span>
    {children}
  </div>
);

// ------------------------------------------------------------------ 听力理解

const highlight = (text: string, ev: string): ReactNode => {
  const i = ev ? text.toLowerCase().indexOf(ev.toLowerCase()) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[3px] bg-warn-soft px-0.5 text-ink">{text.slice(i, i + ev.length)}</mark>
      {text.slice(i + ev.length)}
    </>
  );
};

const McSection = ({ r }: { r: FinalResult }) => {
  const mc = r.mc!;
  const [all, setAll] = useState(false);
  const [script, setScript] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const list = all ? mc.qs : mc.qs.filter((q) => !q.right);
  const play = async (segId: string) => {
    if (playing === segId) {
      stopAudio();
      setPlaying(null);
      return;
    }
    unlockAudio();
    const c = await finalClipUrl(r.entryId, segId);
    if (!c) return;
    setPlaying(segId);
    let alive = true;
    await playOne(c.url, () => 1, () => alive);
    alive = false;
    setPlaying((x) => (x === segId ? null : x));
  };
  return (
    <section id="part-mc" aria-labelledby="h-mc" className="intro scroll-mt-6 overflow-hidden rounded-[20px] border border-line bg-surface">
      <Head id="h-mc" no="I" name="听力理解" score={`${mc.right} / ${mc.total}`}>
        <div aria-label="逐题结果" className="ml-auto flex flex-wrap gap-[5px]">
          {mc.qs.map((q) => (
            <span key={q.no} aria-label={`第 ${q.no} 题，${q.right ? '对' : '错'}`} className={cx('tabular grid size-[26px] place-items-center rounded-[7px] font-mono text-[11px] font-semibold', q.right ? 'bg-surface-2 text-ink-2' : 'bg-bad text-bg')}>
              {q.no}
            </span>
          ))}
        </div>
      </Head>
      {!list.length && <p className="border-t border-line px-6 py-5 text-sm text-ink-2">全对</p>}
      {list.map((q) => {
        const seg = mc.segments[q.seg];
        const turn = seg?.turns.find((t) => q.evidence && t.text.toLowerCase().includes(q.evidence.toLowerCase()));
        return (
          <div key={q.no} className="flex flex-col gap-3 border-t border-line px-6 py-5">
            <div className="flex items-baseline gap-3">
              <span className="tabular font-mono text-sm font-semibold text-ink-3">{q.no}</span>
              <p lang="es" className="flex-1 font-display text-[19px] leading-snug">
                {q.stem}
              </p>
              <span lang="es" className="shrink-0 rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
                Audio {q.seg + 1}
              </span>
            </div>
            <div className="flex flex-col gap-1.5 pl-[26px]">
              {q.choices.map((ch, k) => {
                const ok = k === q.answer;
                const mine = k === q.user;
                return (
                  <div key={k} className={cx('flex min-h-11 items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2', ok ? 'border-ok bg-ok-soft' : mine ? 'border-bad bg-bad-soft' : 'border-line')}>
                    <span className={cx('grid size-6 shrink-0 place-items-center rounded-[7px] font-mono text-[13px] font-semibold', ok ? 'bg-ok text-bg' : mine ? 'bg-bad text-bg' : 'bg-surface-2 text-ink-2')}>{MC_KEYS[k]}</span>
                    <span lang="es" className={cx('flex-1 font-display text-[17px]', mine && !ok && 'line-through decoration-bad')}>
                      {ch}
                    </span>
                    {ok && <span className="text-xs font-bold text-ok">正确答案</span>}
                    {mine && !ok && <span className="text-xs font-bold text-bad">你的选择</span>}
                  </div>
                );
              })}
              {q.user == null && <span className="text-[13px] text-ink-3">未作答</span>}
            </div>
            {turn && (
              <blockquote lang="es" className="ml-[26px] rounded-xl bg-surface-2/70 px-4 py-3 font-display text-[17px] leading-relaxed text-ink-2">
                <span className="mr-2 font-sans text-xs font-bold text-ink-3">{turn.s}</span>
                {highlight(turn.text, q.evidence)}
              </blockquote>
            )}
            {q.why && <p className="ml-[26px] text-[15px] leading-[1.7] text-ink-2">{q.why}</p>}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2 border-t border-line bg-surface-2/40 px-6 py-3.5">
        <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="press min-h-10 cursor-pointer rounded-[10px] border border-line bg-surface px-3.5 text-sm font-semibold hover:border-line-strong">
          {all ? '只看错题' : `看全部 ${mc.total} 题`}
        </button>
        <button type="button" aria-expanded={script} onClick={() => setScript((v) => !v)} className="press min-h-10 cursor-pointer rounded-[10px] border border-line bg-surface px-3.5 text-sm font-semibold hover:border-line-strong">
          {script ? '收起原文' : '原文'}
        </button>
      </div>
      <Reveal open={script}>
        <div className="flex flex-col gap-5 border-t border-line px-6 py-5">
          {mc.segments.map((seg, i) => (
            <div key={seg.id} className="flex flex-col gap-2.5">
              <div className="flex items-center gap-3">
                <span lang="es" className="font-display text-[15px] font-bold">
                  Audio {i + 1}
                </span>
                <button type="button" aria-pressed={playing === seg.id} onClick={() => void play(seg.id)} className="press min-h-9 cursor-pointer rounded-lg border border-line px-3 text-[13px] font-semibold hover:border-line-strong">
                  {playing === seg.id ? '停止' : '播放'}
                </button>
              </div>
              {seg.turns.map((t, k) => (
                <p key={k} lang="es" className="font-display text-[16.5px] leading-relaxed">
                  {seg.speakers.length > 1 && <span className="mr-2 font-sans text-xs font-bold text-ink-3">{t.s}</span>}
                  {t.text}
                  {t.zh && (
                    <span lang="zh" className="mt-0.5 block font-sans text-sm text-ink-3">
                      {t.zh}
                    </span>
                  )}
                </p>
              ))}
            </div>
          ))}
        </div>
      </Reveal>
    </section>
  );
};

// ------------------------------------------------------------------ 听译

/** 自评能选的分：细则分到 0.25 / 0.5 就给到那一档 */
const selfSteps = (rule: string) => {
  const step = /\.[27]5/.test(rule) ? 0.25 : /\.5/.test(rule) ? 0.5 : 1;
  return Array.from({ length: 2 / step + 1 }, (_, i) => i * step);
};

const TySection = ({ s, r }: { s: Session; r: FinalResult }) => {
  const ty = r.ty!;
  const ai = canAiGrade();
  const [edit, setEdit] = useState<Record<number, boolean>>({});
  const graded = ty.filter((t) => t.score != null);
  return (
    <section id="part-ty" aria-labelledby="h-ty" className="intro scroll-mt-6 overflow-hidden rounded-[20px] border border-line bg-surface">
      <Head id="h-ty" no="VI" name="听译" score={`${fmtScore(tyScore(ty))} / ${ty.length * 2}`}>
        <span className="ml-auto text-[13px] text-ink-3">{graded.some((t) => t.by === 'ai') ? 'AI 批改' : '对照参考译文自评'}</span>
      </Head>
      {ty.map((t) => {
        const busy = isGrading(s.id, t.n);
        const err = gradeError(s.id, t.n);
        const showPills = t.user && !busy && (t.by === 'self' || (t.score == null && (!ai || !!err)) || edit[t.n]);
        return (
          <div key={t.n} className="flex flex-col gap-3 border-t border-line px-6 py-5">
            <div className="flex items-baseline gap-3">
              <span className="tabular font-mono text-sm font-semibold text-ink-3">{t.n}</span>
              <p className="flex-1 text-[17px] leading-relaxed">{t.zh}</p>
              {t.score != null && (
                <span className={cx('tabular shrink-0 rounded-lg px-2.5 py-0.5 font-mono text-[15px] font-semibold', t.score >= 2 ? 'bg-ok-soft text-ok' : t.score > 0 ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>{fmtScore(t.score)} / 2</span>
              )}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-3 pl-[30px]">
              <div className="flex flex-col gap-1.5 rounded-xl border border-line px-3.5 py-3">
                <span className="text-xs font-bold text-ink-3">你的译文</span>
                <p lang="es" className={cx('font-display text-[17px] leading-normal', !t.user && 'text-ink-3')}>
                  {t.user || '未作答'}
                </p>
              </div>
              <div className="flex flex-col gap-1.5 rounded-xl bg-surface-2/70 px-3.5 py-3">
                <span className="text-xs font-bold text-ink-3">参考译文</span>
                <p lang="es" className="font-display text-[17px] leading-normal">
                  {t.ref}
                </p>
                {t.alts.length > 0 && <span className="mt-1 text-xs font-bold text-ink-3">其他译法</span>}
                {t.alts.map((a, i) => (
                  <p key={i} lang="es" className="font-display text-[15px] leading-normal text-ink-3">
                    {a}
                  </p>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2 pl-[30px]">
              {t.rule && <span className="text-[13px] text-ink-3">评分：{t.rule}</span>}
              {busy && (
                <span className="flex items-center gap-2 text-sm text-ink-2">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
                  批改中
                </span>
              )}
              {t.by === 'ai' && t.comment && <p className="text-[15px] leading-[1.7] text-ink-2">{t.comment}</p>}
              {err && !busy && <span className="text-[13px] text-bad">{err}</span>}
              {t.user && !busy && ai && (t.score == null || t.by !== 'self') && (
                <div className="flex flex-wrap gap-2">
                  {(t.score == null || err) && (
                    <button type="button" onClick={() => void gradeTy(s.id, t.n)} className="press min-h-9 cursor-pointer rounded-lg border border-line px-3 text-[13px] font-semibold hover:border-line-strong">
                      {err ? '重新批改' : 'AI 批改'}
                    </button>
                  )}
                  {t.by === 'ai' && !edit[t.n] && (
                    <button type="button" onClick={() => setEdit((x) => ({ ...x, [t.n]: true }))} className="press min-h-9 cursor-pointer rounded-lg px-1 text-[13px] font-semibold text-ink-3 hover:text-ink">
                      自评
                    </button>
                  )}
                </div>
              )}
              {showPills && (
                <div role="radiogroup" aria-label={`第 ${t.n} 题自评`} className="flex items-center gap-2.5">
                  <span className="shrink-0 text-sm font-bold">自评</span>
                  <div className="flex flex-wrap rounded-xl bg-surface-2 p-1">
                    {selfSteps(t.rule).map((v) => {
                      const on = t.score === v && t.by === 'self';
                      return (
                        <button
                          key={v}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => {
                            selfGradeTy(s.id, t.n, v);
                            setEdit((x) => ({ ...x, [t.n]: false }));
                          }}
                          className={cx('press min-h-9 min-w-9 cursor-pointer rounded-[9px] px-2 font-mono text-sm sm:min-w-12 sm:px-3', on ? 'bg-surface font-bold text-ink shadow-[0_1px_2px_rgb(21_23_28/0.08)]' : 'text-ink-2 hover:text-ink')}
                        >
                          {v}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[13px] text-ink-3">分</span>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
};

// ------------------------------------------------------------------ 听写

const KIND_STYLE: Record<string, string> = { num: 'text-bad decoration-bad', spell: 'text-bad decoration-bad', missing: 'text-bad decoration-bad', extra: 'text-bad decoration-bad', accent: 'text-warn decoration-warn', case: 'text-accent-strong decoration-accent', punct: 'text-accent-strong decoration-accent', para: 'text-accent-strong decoration-accent' };

const MarkView = ({ m }: { m: DcMark }) => {
  const kind = m.errs[0]?.kind || 'spell';
  const free = m.errs.length > 0 && m.errs.every((e) => e.cost === 0);
  const tip = free ? '（同一错误，不重复扣）' : '';
  if (m.t === 'word')
    return (
      <span className="whitespace-nowrap" title={`你写的：${m.user}${tip}`}>
        <del className={cx('decoration-[1.5px]', KIND_STYLE[kind])}>{m.user}</del> <ins className={cx('font-semibold text-ok no-underline underline-offset-4', kind === 'accent' ? 'border-b-2 border-dotted border-warn' : kind === 'case' ? 'border-b-2 border-accent' : 'border-b-2 border-bad')}>{m.ref}</ins>
      </span>
    );
  if (m.t === 'miss')
    return (
      <ins title="漏写" className="border-b-2 border-dashed border-bad font-semibold text-ok no-underline">
        {m.ref}
      </ins>
    );
  if (m.t === 'extra')
    return (
      <del title="多写" className="text-bad decoration-bad decoration-[1.5px]">
        {m.user}
      </del>
    );
  if (m.t === 'punct')
    return (
      <span className="whitespace-nowrap">
        {m.user && <del className="text-accent-strong decoration-accent decoration-[1.5px]">{m.user}</del>}
        {m.ref && (
          <ins title={m.user ? '标点写错' : '漏了标点'} className="rounded bg-accent-soft px-[3px] font-bold text-accent-strong no-underline">
            {m.ref}
          </ins>
        )}
      </span>
    );
  if (m.t === 'para')
    return (
      <span title={m.ref ? '没分段' : '多分了一段'} className={cx('rounded bg-accent-soft px-1 text-sm font-bold text-accent-strong', !m.ref && 'line-through')}>
        ¶
      </span>
    );
  return <>{m.ref}</>;
};

const DcSection = ({ r }: { r: FinalResult }) => {
  const dc = r.dc!;
  const [raw, setRaw] = useState(false);
  // 按原文分段：原文的 ¶ 处另起一段
  const paras: DcMark[][] = [[]];
  for (const m of dc.res.marks) {
    if (m.t === 'para' && m.ref === '¶') {
      if (m.errs.length) paras[paras.length - 1].push(m);
      paras.push([]);
    } else paras[paras.length - 1].push(m);
  }
  const lost = dc.res.lost.filter((x) => x.n > 0);
  return (
    <section id="part-dc" aria-labelledby="h-dc" className="intro scroll-mt-6 overflow-hidden rounded-[20px] border border-line bg-surface">
      <Head id="h-dc" no="VII" name="听写" score={`${fmtScore(dc.res.score)} / ${dc.res.max}`}>
        <span lang="es" className="font-display text-[15px] text-ink-3">
          {dc.title}
        </span>
        <div aria-label="图例" className="ml-auto flex flex-wrap gap-x-3.5 gap-y-1.5 text-[13px] text-ink-2">
          <Legend c="bg-bad" t="拼写 · 漏词" />
          <Legend c="bg-warn" t="重音" />
          <Legend c="bg-accent" t="标点 · 大小写" />
        </div>
      </Head>
      <div className="flex flex-wrap gap-6 border-t border-line px-6 py-[22px]">
        <div lang="es" className="flex min-w-0 flex-[999_1_520px] flex-col gap-3.5 font-display text-[19px] leading-[1.9]">
          {!dc.user && <p className="font-sans text-sm text-ink-3">未作答</p>}
          {paras.map((ms, k) => {
            let prev = '';
            return (
              <p key={k}>
                {ms.map((m, i) => {
                  const cur = m.t === 'extra' ? m.user : m.ref || m.user;
                  const sp = spaceBefore(prev, cur);
                  prev = cur;
                  return (
                    <Fragment key={i}>
                      {sp ? ' ' : ''}
                      <MarkView m={m} />
                    </Fragment>
                  );
                })}
              </p>
            );
          })}
        </div>
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-2.5">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-2 text-left text-[13px] font-bold">扣分</caption>
            <tbody>
              {lost.map((x) => (
                <tr key={x.kind} className="border-t border-line">
                  <th scope="row" className="py-2.5 text-left font-semibold">
                    {LOST_LABEL[x.kind]}
                  </th>
                  <td className="px-2 py-2.5 text-right text-ink-3">{x.n} 处</td>
                  <td className="tabular py-2.5 text-right font-mono font-semibold">−{fmtScore(x.v)}</td>
                </tr>
              ))}
              <tr className="border-t-[1.5px] border-ink">
                <th scope="row" className="py-2.5 text-left font-bold">
                  得分
                </th>
                <td />
                <td className="tabular py-2.5 text-right font-mono font-bold">{fmtScore(dc.res.score)}</td>
              </tr>
            </tbody>
          </table>
          {dc.rule && <p className="text-[13px] leading-relaxed text-ink-3">本卷细则：{dc.rule}</p>}
          {dc.user && (
            <button type="button" aria-expanded={raw} onClick={() => setRaw((v) => !v)} className="press min-h-9 w-fit cursor-pointer rounded-lg border border-line px-3 text-[13px] font-semibold hover:border-line-strong">
              {raw ? '收起' : '你写的原文'}
            </button>
          )}
          <Reveal open={raw}>
            <p lang="es" className="font-display text-[15px] leading-relaxed whitespace-pre-wrap text-ink-2">
              {dc.user}
            </p>
          </Reveal>
        </div>
      </div>
    </section>
  );
};

const Legend = ({ c, t }: { c: string; t: string }) => (
  <span className="flex items-center gap-1.5">
    <span aria-hidden className={cx('h-1 w-3.5 rounded-full', c)} />
    {t}
  </span>
);
