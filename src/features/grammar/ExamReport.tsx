// 模拟考试成绩单：总分（数字滚上去）、分部分得分、做错的题、按考点正确率、近几套走势。
import { sourceOf, startSetLabel } from '../../lib/bank/model';
import { useEffect, useRef, useState } from 'react';
import { navigate } from '../../app/router';
import { confetti } from '../../app/feedback';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { validateSettings } from '../../lib/ai/client';
import { PAPERS } from '../../lib/ai/exam';
import { REJECT_LABEL, type RejectCode } from '../../lib/ai/model';
import { skillById, skillName } from '../../lib/ai/skills';
import type { Session } from '../../lib/db/types';
import { Card, Kbd, cx, toast } from '../../components/ui';
import { IconChevronLeft } from '../../components/icons';
import { fmtDuration, RollNumber } from '../shared/common';
import { score3 } from '../../lib/score';
import { prefsOf } from './GrammarSetup';
import { FlagItem } from './GrammarQuiz';
import { finalGrammarEntries, restartExam, startFinal } from './exam';
import { useBank } from '../bank/SourceCard';
import { openReplay, openSkills } from '../shared/launch';
import { mayReplace } from '../shared/ResumeStrip';
import { useEnterToStart } from '../shared/setupParts';

const fmtScore = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));


const PART_TAG: Record<string, string> = { single: '单项选择', prep: '冠词与介词', verb: '动词变位', cloze: '完形填空' };

export const ExamReport = ({ s }: { s: Session }) => {
  const r = s.exam!;
  const settings = useSettings();
  useBank();
  const spec = PAPERS[r.paper];
  // 期末卷每套题数可以不同：只和题数一样的比
  const history = useDerived(
    () => store.sessions.filter((x) => x.exam?.paper === r.paper && !!x.exam.bank === !!r.bank && (r.paper !== 'final' || x.exam.max === r.max) && x.t <= s.t).sort((a, b) => a.t - b.t),
    [s.id],
  );
  const prev = history.length > 1 ? history[history.length - 2] : null;
  const delta = prev ? r.score - prev.exam!.score : null;
  const [all, setAll] = useState(false);
  const fired = useRef(false);

  useEffect(() => {
    const earlier = history.slice(0, -1);
    if (!fired.current && earlier.length && earlier.every((x) => r.score > x.exam!.score) && Date.now() - s.t < 5000) {
      fired.current = true;
      setTimeout(confetti, 1400);
    }
  }, [history, r.score, s.t]);

  const wrong = r.qs.filter((q) => q.verdict !== 'right');
  const rejected = Object.entries(s.rejected || {})
    .filter(([, n]) => (n || 0) > 0)
    .sort((a, b) => (b[1] || 0) - (a[1] || 0)) as [RejectCode, number][];
  const rejectedTotal = rejected.reduce((n, [, k]) => n + k, 0);
  const listed = all ? wrong : wrong.slice(0, 5);
  const weak = r.skills.filter((k) => k.got < k.n);
  const perfect = r.skills.length - weak.length;
  const unitWord = r.unit === '分' ? '分' : '题';

  /** 做错的题原样再做一遍；存着整道题的才行 */
  const redo = wrong.flatMap((q) => store.aiMistakes.get(q.itemId)?.item ?? q.item ?? []);
  const worst = [...weak].sort((a, b) => a.got / a.n - b.got / b.n).slice(0, 3);
  const practiceWeak = () => void openSkills(worst.map((k) => k.id), { level: r.paper === 8 ? 8 : 4 });
  // 期末卷：下一套（最后一套之后回到第一套）
  const sets = r.paper === 'final' ? finalGrammarEntries() : [];
  const next = sets.find((e) => e.set > (r.set ?? 0)) || sets[0];
  const again = async () => {
    const g = prefsOf(settings.grammar);
    const src = sourceOf((g as { src?: unknown }).src);
    const err = r.paper !== 'final' && src.mode !== 'bank' ? validateSettings(settings.ai) : '';
    if (err) {
      toast(`AI 未配置：${err}`, 'bad');
      return navigate('/settings/ai');
    }
    if (!(await mayReplace('exam'))) return;
    if (r.paper === 'final') {
      if (!next || !startFinal(next.id)) return navigate('/grammar');
      store.updateSettings({ grammar: { ...g, finalSet: next.set } as never });
    } else restartExam(r, settings.ai, { verify: g.verify, bank: src });
    navigate('/grammar/exam');
  };
  const actions: { label: string; run: () => void }[] = [
    ...(redo.length ? [{ label: `重练 ${redo.length} 题`, run: () => void openReplay(redo) }] : []),
    { label: r.paper === 'final' ? (next ? startSetLabel(next.set) : '回到期末模拟') : `开始一套${spec.name}`, run: () => void again() },
    ...(worst.length ? [{ label: `练最弱的 ${worst.length} 个考点`, run: practiceWeak }] : []),
  ];
  useEnterToStart(actions[0].run, true, 900);
  const partName = (id: string) => (r.paper !== 'final' && PART_TAG[id] ? PART_TAG[id] : r.parts.find((p) => p.id === id)?.name || id);

  // 走势线：最多近 6 套
  const trend = history.slice(-6);
  const tmax = r.max || 1;
  const pts = trend.map((x, i) => [trend.length === 1 ? 150 : 16 + (i / (trend.length - 1)) * 268, 96 - (x.exam!.score / tmax) * 80] as const);
  const d = new Date(s.t);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-4 border-b border-line bg-bg/90 px-4 py-3.5 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="回到模拟考试" onClick={() => navigate('/grammar')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconChevronLeft />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-[15px] font-bold">{s.title} · 成绩</h1>
          <span className="truncate text-[13px] text-ink-3">
            {d.getMonth() + 1} 月 {d.getDate()} 日 · 用时 {fmtDuration(s.durationMs)}
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 py-9 sm:px-8">
        <section aria-label="总分" className="intro flex flex-wrap items-center gap-x-10 gap-y-7 rounded-[24px] bg-hero p-7 text-hero-ink sm:p-8">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-2.5">
              <RollNumber text={r.unit === '分' ? score3(r.score) : fmtScore(r.score)} className="font-display text-[96px] leading-[0.9] font-bold [--roll-lh:0.9] sm:text-[112px]" />
              <span className="font-display text-[28px] font-semibold text-hero-ink-2">
                / {fmtScore(r.max)}
                {r.unit === '题' && <span className="ml-1 text-lg">题</span>}
              </span>
            </div>
            <span className="flex flex-wrap items-center gap-2 text-sm text-hero-ink-2">
              {delta != null && (
                <span className={cx('tabular rounded-md px-2 py-0.5 font-mono font-semibold', delta > 0 ? 'bg-ok/20 text-ok-line' : delta < 0 ? 'bg-bad/20 text-bad-line' : 'bg-hero-track text-hero-ink')}>
                  {delta > 0 ? '+' : ''}
                  {fmtScore(delta)}
                </span>
              )}
              {delta != null && '比上一套 · '}
              {r.right} / {r.total} 题正确
            </span>
          </div>

          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-4">
            {r.parts.map((p) => {
              const ratio = p.max ? p.got / p.max : 0;
              return (
                <div key={p.id} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm">
                    <span>{p.name}</span>
                    <span className="tabular font-mono font-semibold">
                      {fmtScore(p.got)} <span className="text-hero-ink-2">/ {fmtScore(p.max)}</span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-hero-track">
                    <div className="bar-grow h-full rounded-full" style={{ width: `${Math.round(ratio * 100)}%`, background: ratio >= 0.8 ? 'var(--ok-line)' : ratio >= 0.7 ? 'var(--hero-accent)' : 'var(--bad-line)' }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-[1_1_220px] flex-col gap-2.5">
            {actions.map((a, i) => (
              <button
                key={a.label}
                type="button"
                onClick={a.run}
                className={cx(
                  'press flex min-h-[52px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] text-[15px]',
                  i ? 'border border-hero-track font-medium text-hero-ink hover:bg-hero-track/40' : 'bg-hero-ink font-bold text-hero hover:opacity-90',
                )}
              >
                {a.label}
                {!i && <Kbd tone="inverse">Enter</Kbd>}
              </button>
            ))}
          </div>
        </section>

        <div className="flex flex-wrap items-start gap-5">
          <Card as="section" aria-labelledby="wrong-h" className="intro flex min-w-0 flex-[3_1_520px] flex-col p-6">
            <div className="flex items-baseline justify-between gap-3 pb-2">
              <h2 id="wrong-h" className="text-base font-bold">
                做错的题
              </h2>
              <span className="text-[13px] text-ink-3">{wrong.length ? `${wrong.length} 题` : '无'}</span>
            </div>
            {listed.map((q) => {
              const [before, after] = splitPrompt(q.prompt);
              const item = store.aiMistakes.get(q.itemId)?.item ?? q.item;
              return (
                <div key={q.key} className="animate-rise flex flex-col gap-2.5 border-t border-line py-4.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{q.no}</span>
                    <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">{partName(q.section)}</span>
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent-strong">{skillName(q.skill)}</span>
                    {q.verdict === 'accent' && <span className="rounded-md bg-warn-soft px-2 py-0.5 text-xs font-bold text-warn">只差重音</span>}
                    {q.disputed && <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-3">复核存疑</span>}
                    <span className="ml-auto">{item && <FlagItem item={item} />}</span>
                  </div>
                  <p lang="es" className="font-display text-[18px] leading-[1.7] text-pretty">
                    {before}
                    {q.user ? <span className="mx-1 text-bad line-through decoration-2">{q.user === '-' ? '（不填）' : q.user}</span> : <span className="mx-1 text-ink-3">（未答）</span>}
                    <span className="rounded-md bg-ok-soft px-1.5 py-px font-semibold text-ok">{q.answer}</span>
                    {after}
                  </p>
                  {q.why && <span className="text-sm leading-relaxed text-ink-2">{q.why}</span>}
                </div>
              );
            })}
            {wrong.length > 5 && (
              <button type="button" onClick={() => setAll((v) => !v)} className="press min-h-11 cursor-pointer border-t border-line text-sm font-semibold text-accent">
                {all ? '收起' : `展开其余 ${wrong.length - 5} 题`}
              </button>
            )}
          </Card>

          <div className="flex min-w-0 flex-[2_1_320px] flex-col gap-5">
            <Card as="section" aria-labelledby="skill-h" className="intro flex flex-col gap-3.5 p-6">
              <h2 id="skill-h" className="text-base font-bold">
                按考点
              </h2>
              {weak.slice(0, 7).map((k) => {
                const ratio = k.got / k.n;
                return (
                  <div key={k.id} className="flex flex-col gap-1.5">
                    <div className="flex justify-between gap-3 text-sm">
                      <span title={skillById(k.id)?.es}>{skillName(k.id)}</span>
                      <span className={cx('tabular font-mono font-semibold', ratio >= 0.75 ? 'text-ink' : 'text-bad')}>
                        {k.got} / {k.n}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div className={cx('bar-grow h-full rounded-full', ratio >= 0.75 ? 'bg-accent' : 'bg-bad')} style={{ width: `${Math.round(ratio * 100)}%` }} />
                    </div>
                  </div>
                );
              })}
              {perfect > 0 && <span className="border-t border-line pt-3 text-[13px] text-ink-3">{weak.length ? `其余 ${perfect} 个考点全对` : `${perfect} 个考点全对`}</span>}
            </Card>

            {trend.length > 1 && (
              <Card as="section" aria-labelledby="trend-h" className="intro flex flex-col gap-3 p-6">
                <div className="flex items-baseline justify-between">
                  <h2 id="trend-h" className="text-base font-bold">
                    近 {trend.length} 套
                  </h2>
                  <span className="tabular font-mono text-[13px] text-ink-3">
                    {fmtScore(trend[0].exam!.score)} → {fmtScore(r.score)}
                  </span>
                </div>
                <svg role="img" aria-label={`近 ${trend.length} 套成绩：${trend.map((x) => fmtScore(x.exam!.score)).join('、')}（${unitWord}）`} viewBox="0 0 300 112" className="h-[112px] w-full">
                  <line x1="0" y1="100" x2="300" y2="100" stroke="var(--line)" />
                  <polyline className="spark-draw" points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                  <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="5" fill="var(--accent)" />
                </svg>
              </Card>
            )}
          </div>
        </div>
        {rejectedTotal > 0 && (
          <p className="text-[13px] text-ink-3">
            重新生成 <span className="tabular font-mono">{rejectedTotal}</span> 次：{rejected.map(([code, n]) => `${REJECT_LABEL[code] || code} ${n}`).join('、')}
          </p>
        )}
      </main>
    </div>
  );
};

/** 题干在 ___ 处切开（括号里的原形留在后半段） */
const splitPrompt = (prompt: string): [string, string] => {
  const i = prompt.indexOf('___');
  if (i < 0) return [prompt, ''];
  return [prompt.slice(0, i), prompt.slice(i + 3)];
};
