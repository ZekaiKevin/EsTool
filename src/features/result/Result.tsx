import { useEffect, useMemo, useRef } from 'react';
import { navigate } from '../../app/router';
import { useDerived } from '../../app/hooks';
import { confetti } from '../../app/feedback';
import { store } from '../../lib/db/store';
import { tenseTag } from '../../lib/spanish/verbs';
import type { Session, Verdict } from '../../lib/db/types';
import { REJECT_LABEL, type RejectCode } from '../../lib/ai/model';
import { Button, Card, cx } from '../../components/ui';
import { IconChevronLeft } from '../../components/icons';
import { COUNT_DELAY, fmtDuration, RollNumber } from '../shared/common';
import { useAfterEnter } from '../../components/motion';
import { ExamReport } from '../grammar/ExamReport';
import { ListenReport } from '../listen/ListenReport';
import { ReadReport } from '../read/ReadReport';
import { TranslateReport } from '../translate/TranslateReport';
import { FinalReport } from '../final/FinalReport';
import { missedRefs, setActiveSession } from '../../app/session';
import { mayReplace } from '../shared/ResumeStrip';
import { buildVocabRetry } from '../vocab/build';
import { buildVerbRetry } from '../verb/build';
import { againOf } from '../shared/launch';
import { useEnterToStart } from '../shared/setupParts';
import { startReplay } from '../grammar/run';
import { bank } from '../../lib/bank/store';
import { bankId, type GrammarEntry } from '../../lib/bank/model';

const C = 2 * Math.PI * 54;


const headline = (pct: number) => (pct >= 90 ? '¡Excelente!' : pct >= 80 ? '¡Muy bien!' : pct >= 60 ? '¡Bien!' : '¡Ánimo!');

const verdictTag: Record<Verdict, { label: string; cls: string }> = {
  wrong: { label: '错', cls: 'bg-bad-soft text-bad' },
  accent: { label: '重音', cls: 'bg-warn-soft text-warn' },
  right: { label: '对', cls: 'bg-ok-soft text-ok' },
  override: { label: '改判', cls: 'bg-ok-soft text-ok' },
};

export const Result = ({ id }: { id: string }) => {
  const s = useDerived(() => store.sessions.find((x) => x.id === id), [id]);
  const prev = useDerived(() => (s ? store.sessions.find((x) => x.id !== s.id && x.compareKey === s.compareKey && x.t < s.t) : undefined), [s]);
  // 撒花只留给真正的里程碑：同类练习刷新最好正确率，或者 5 题以上全对
  const record = useDerived(() => {
    if (!s || s.total < 5) return false;
    const pctOf = (x: { right: number; total: number }) => x.right / Math.max(1, x.total);
    const earlier = store.sessions.filter((x) => x.id !== s.id && x.compareKey === s.compareKey && x.t < s.t);
    if (s.right === s.total) return true;
    return earlier.length > 0 && earlier.every((x) => pctOf(s) > pctOf(x));
  }, [s]);
  const buildAgain = () => (s?.kind === 'vocab' ? buildVocabRetry(s) : s?.kind === 'verb' ? buildVerbRetry(s) : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const againCount = useMemo(() => buildAgain()?.questions.length ?? 0, [s]);
  const pct = s && s.total ? Math.round((s.right / s.total) * 100) : 0;
  const drawn = useAfterEnter(COUNT_DELAY);
  const fired = useRef(false);
  const again = useDerived(() => (s ? againOf(s) : null), [s]);
  const main = useRef<() => void>(() => {});
  useEnterToStart(() => main.current(), true, 900);

  useEffect(() => {
    if (s && record && !fired.current && Date.now() - s.t < 5000) {
      fired.current = true;
      setTimeout(confetti, 1300);
    }
  }, [s, record]);

  if (!s) {
    return (
      <div className="grid min-h-dvh place-items-center p-6">
        <Button variant="primary" onClick={() => navigate('/', { replace: true })}>
          回到今日
        </Button>
      </div>
    );
  }

  if (s.exam) return <ExamReport s={s} />;
  if (s.listen) return <ListenReport s={s} />;
  if (s.final) return <FinalReport s={s} />;
  if (s.read) return <ReadReport s={s} />;
  if (s.translate) return <TranslateReport s={s} />;

  const misses = s.items.filter((it) => it.verdict === 'wrong' || it.verdict === 'accent');
  const groups = new Map<string, { n: number; ok: number }>();
  for (const it of s.items) {
    const tag = s.kind === 'verb' ? tenseTag(it.tag) : it.tag;
    const g = groups.get(tag) || { n: 0, ok: 0 };
    g.n++;
    if (it.verdict === 'right' || it.verdict === 'override') g.ok++;
    groups.set(tag, g);
  }
  const back = s.kind === 'vocab' ? (s.compareKey.startsWith('review') ? '/' : '/vocab') : s.kind === 'verb' ? '/verb' : '/grammar';
  const delta = prev ? s.right - prev.right : null;
  // 语法题：错题本或题库里还有整道题的才能直接重练
  const itemOf = (id: string) => store.aiMistakes.get(id)?.item ?? (bank.get(bankId.grammar(id)) as GrammarEntry | undefined)?.item ?? [];
  const redo = s.kind === 'ai' ? missedRefs(s.items).flatMap(itemOf) : [];
  const count = s.kind === 'ai' ? redo.length : againCount;
  const retry = async () => {
    // 一题都找不回来（词库删了、题删了）：去错题本
    if (!count) return navigate('/mistakes');
    if (!(await mayReplace(s.kind === 'ai' ? 'grammar' : 'vocab'))) return;
    if (s.kind === 'ai') {
      startReplay(redo);
      return navigate('/grammar/quiz');
    }
    setActiveSession(buildAgain());
    navigate(`/${s.kind}/quiz`);
  };
  const rejected = Object.entries(s.rejected || {})
    .filter(([, n]) => (n || 0) > 0)
    .sort((a, b) => (b[1] || 0) - (a[1] || 0)) as [RejectCode, number][];
  const rejectedTotal = rejected.reduce((n, [, k]) => n + k, 0);
  // 第一个按钮也是回车键：有错题先重练，全对接着下一组
  const goBackHome = () => navigate(back);
  const actions: { label: string; run: () => void }[] = [
    ...(misses.length ? [{ label: count ? `重练 ${count} 题` : '打开错题本', run: () => void retry() }] : []),
    ...(again ? [{ label: again.label, run: again.start }] : []),
    ...(!again || !misses.length ? [{ label: back === '/' ? '回到今日' : '回到开始页', run: goBackHome }] : []),
  ].slice(0, 2);
  main.current = actions[0].run;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-4 border-b border-line bg-bg/90 px-4 py-3.5 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="返回" onClick={() => navigate(back)} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconChevronLeft />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-[15px] font-bold">本组结果</h1>
          <span className="truncate text-[13px] text-ink-3">
            {s.title} · {s.subtitle}
          </span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-7 px-4 py-10 sm:px-8">
        <Card className="flex flex-wrap items-center gap-8 p-7 sm:p-8">
          <div className="relative size-[168px] shrink-0">
            <svg role="img" aria-label={`正确率 ${pct}%`} width="168" height="168" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="54" fill="none" stroke="var(--surface-2)" strokeWidth="10" />
              <circle cx="60" cy="60" r="54" fill="none" stroke={pct >= 80 ? 'var(--ok)' : pct >= 60 ? 'var(--accent)' : 'var(--bad)'} strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - (drawn ? s.right : 0) / Math.max(1, s.total))} style={{ transition: 'stroke-dashoffset var(--dur-count) var(--ease-count)', visibility: s.right ? undefined : 'hidden' }} transform="rotate(-90 60 60)" />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <RollNumber text={String(s.right)} className="font-display text-[52px] leading-none font-bold" />
              <span className="flex gap-1 text-[13px] text-ink-3">
                <span>/</span>
                <span>{s.total}</span>
                <span>题</span>
              </span>
            </div>
          </div>
          <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <span lang="es" className="font-display text-[40px] leading-none font-bold tracking-[-0.02em]">
                {s.right === s.total ? '¡Perfecto!' : record ? '¡Récord!' : headline(Math.min(99, pct))}
              </span>
              <span className="text-[15px] text-ink-2">
                {[delta === null ? '' : delta > 0 ? `比上次多对 ${delta} 题` : delta < 0 ? `比上次少对 ${-delta} 题` : '和上次持平', misses.length ? `${misses.length} 题进入错题本` : '全部正确'].filter(Boolean).join(' · ')}
              </span>
            </div>
            <dl className="flex flex-wrap gap-7">
              {[
                ['正确率', `${pct}%`, ''],
                ['用时', fmtDuration(s.durationMs), ''],
                ['最长连对', String(s.bestStreak), ''],
                ...(s.accent ? [['只差重音', String(s.accent), 'text-warn']] : []),
              ].map(([k, v, cls]) => (
                <div key={k} className="flex flex-col gap-0.5">
                  <dt className="text-xs text-ink-3">{k}</dt>
                  <dd className={cx('tabular font-mono text-xl font-semibold', cls)}>{v}</dd>
                </div>
              ))}
            </dl>
            {s.kind === 'ai' && rejectedTotal > 0 && (
              <p className="text-[13px] text-ink-3">
                重新生成 <span className="tabular font-mono">{rejectedTotal}</span> 题：{rejected.map(([code, n]) => `${REJECT_LABEL[code] || code} ${n}`).join('、')}
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-2.5">
            {actions.map((a, i) => (
              <Button key={a.label} variant={i ? 'secondary' : 'primary'} size="lg" kbd={i ? undefined : 'Enter'} onClick={a.run}>
                {a.label}
              </Button>
            ))}
          </div>
        </Card>

        <div className="flex flex-wrap items-start gap-5">
          <Card className="flex min-w-0 flex-[2_1_460px] flex-col p-6">
            <h2 className="mb-2 text-base font-bold">{misses.length ? '错题' : '本组题目'}</h2>
            <ul className="flex flex-col">
              {(misses.length ? misses : s.items).map((it, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-surface-2 py-3.5">
                  <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
                    <span lang={s.kind === 'vocab' ? undefined : 'es'} className={cx('text-[15px] font-semibold', s.kind === 'ai' && 'font-display font-medium')}>
                      {it.prompt}
                    </span>
                    {it.note && s.kind !== 'ai' && <span className="text-xs text-ink-3">{it.note}</span>}
                  </div>
                  <span lang="es" className="flex-[1_1_140px] font-display text-xl font-bold">
                    {it.answer}
                  </span>
                  {it.verdict !== 'right' && it.verdict !== 'override' && (
                    <span className="flex-[1_1_120px] text-sm text-ink-3">
                      {it.user ? (
                        <>
                          你写：<span className={cx('line-through', it.verdict === 'accent' ? 'text-warn' : 'text-bad')}>{it.user === '-' ? '不填' : it.user}</span>
                        </>
                      ) : (
                        '不会'
                      )}
                    </span>
                  )}
                  <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold', verdictTag[it.verdict].cls)}>{verdictTag[it.verdict].label}</span>
                  {s.late && it.note && <p className="basis-full text-[13.5px] leading-relaxed text-ink-2">{it.note}</p>}
                </li>
              ))}
            </ul>
          </Card>
          <Card className="flex min-w-0 flex-[1_1_260px] flex-col gap-4 p-6">
            <h2 className="text-base font-bold">{s.kind === 'vocab' ? '按词性' : s.kind === 'verb' ? '按时态' : '按考点'}</h2>
            {[...groups.entries()].map(([tag, g]) => {
              const p = Math.round((g.ok / g.n) * 100);
              return (
                <div key={tag} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm">
                    <span>{tag}</span>
                    <span className="tabular font-mono font-semibold">
                      {g.ok} / {g.n}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                    <div className={cx('bar h-2 rounded-full', p >= 80 ? 'bg-ok' : p >= 60 ? 'bg-accent' : 'bg-bad')} style={{ width: `${p}%` }} />
                  </div>
                </div>
              );
            })}
          </Card>
        </div>
      </main>
    </div>
  );
};

export type { Session };
