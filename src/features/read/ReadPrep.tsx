// 阅读 · 生成中：各任务并行出题；好了的可以先做。每个任务标出“真实文章 / AI 原创”和出处。
import { useEffect } from 'react';
import { navigate } from '../../app/router';
import { Button, cx } from '../../components/ui';
import { IconX } from '../../components/icons';
import { PAPERS } from '../../lib/read/model';
import { READ_REJECT_LABEL, type ReadReject } from '../../lib/read/parse';
import { loadRead, rSpec, retryReadTask, setReadTask, useRead, type RTask } from './run';

const STATE: Record<RTask['status'], string> = { queued: '排队', writing: '出题', checking: '复核', ready: '就绪', error: '出错' };

export const srcLine = (t: Pick<RTask, 'article'>) => {
  const a = t.article;
  if (!a) return '';
  if (a.rewritten) return '据维基百科改写';
  return [a.source?.split('/')[0].trim(), a.date?.slice(0, 4), a.title].filter(Boolean).join(' · ');
};

export const ReadPrep = () => {
  const r = useRead();
  useEffect(() => {
    void loadRead().then((x) => {
      if (!x) navigate('/read', { replace: true });
    });
  }, []);
  if (!r) return null;
  const readyN = r.tasks.filter((t) => t.status === 'ready').length;
  const first = r.tasks.findIndex((t) => t.status === 'ready');
  const go = (i: number) => {
    setReadTask(i);
    navigate('/read/exam');
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3.5 sm:px-8">
        <button type="button" aria-label="回到选卷" onClick={() => navigate('/read')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconX />
        </button>
        <div className="flex flex-col gap-0.5">
          <h1 className="text-base font-bold">{PAPERS[r.paper].name} · 阅读</h1>
          <span className="text-[13px] text-ink-3">{r.mode === 'exam' ? '考试' : '练习'}</span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-5 px-4 pt-8 pb-14 sm:px-8">
        <section aria-live="polite" className="intro flex flex-wrap items-center gap-x-8 gap-y-4 rounded-[22px] bg-hero px-7 py-6 text-hero-ink">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] text-hero-ink-2">就绪</span>
            <div className="flex items-baseline gap-1.5">
              <span className="tabular font-display text-[64px] leading-none font-bold tracking-[-0.04em]">{readyN}</span>
              <span className="font-display text-2xl font-semibold text-hero-ink-2">/ {r.tasks.length}</span>
            </div>
          </div>
          <div className="flex flex-[1_1_320px] flex-col gap-2.5">
            <div className="flex gap-1">
              {r.tasks.map((t) => (
                <span key={t.id} className="h-2 flex-1 overflow-hidden rounded bg-hero-track">
                  <span className={cx('block h-2 rounded transition-[width] duration-(--dur-glide) ease-(--ease-out)', t.status === 'ready' ? 'bg-ok' : t.status === 'error' ? 'bg-bad' : 'bg-hero-accent')} style={{ width: `${Math.round((t.status === 'ready' ? 1 : t.progress * 0.9) * 100)}%` }} />
                </span>
              ))}
            </div>
            <span className="text-[13px] text-hero-ink-2">{readyN === r.tasks.length ? '全部就绪' : '生成中'}</span>
          </div>
          <button type="button" disabled={first < 0} onClick={() => go(first)} className="press flex min-h-[52px] shrink-0 cursor-pointer items-center rounded-[14px] bg-hero-ink px-[22px] text-[15px] font-bold text-hero disabled:cursor-default disabled:bg-hero-track disabled:text-hero-ink-2">
            {first < 0 ? '准备中…' : readyN === r.tasks.length ? '开始作答' : `开始 ${rSpec(r, r.tasks[first].id).no}`}
          </button>
        </section>

        {r.tasks.map((t, i) => {
          const spec = rSpec(r, t.id);
          const ready = t.status === 'ready';
          const rej = Object.entries(t.rejected).filter(([, n]) => n);
          const rejN = rej.reduce((n, [, x]) => n + (x || 0), 0);
          const note = t.status === 'error' ? t.note : rejN ? `重新生成 ${rejN} 次 · ${rej.map(([k]) => READ_REJECT_LABEL[k as ReadReject]).join('、')}` : t.unverified ? '未复核' : spec.form;
          const pct = ready ? 1 : t.status === 'checking' ? 0.95 : t.progress * 0.9;
          const origin = t.content?.origin || (t.article ? 'corpus' : spec.source === 'ai' ? 'ai' : null);
          return (
            <section key={t.id} className={cx('intro flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[18px] border-[1.5px] bg-surface px-5 py-5 transition-colors duration-(--dur-tap)', ready ? 'border-ink' : t.status === 'error' ? 'border-bad-line' : 'border-line')}>
              <span lang="es" className={cx('font-display grid h-10 w-11 shrink-0 place-items-center rounded-[11px] text-[15px] font-bold', ready ? 'bg-ink text-bg' : 'bg-surface-2 text-ink-2')}>
                {spec.no}
              </span>
              <span className="flex min-w-0 flex-[1_1_200px] flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold">{spec.name}</span>
                  {origin && <span className={cx('rounded-md px-1.5 py-0.5 text-[11px] font-bold', origin === 'corpus' ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-3')}>{origin === 'corpus' ? '真实文章' : 'AI 生成'}</span>}
                </span>
                {srcLine(t) && <span className="truncate text-xs text-ink-3">{srcLine(t)}</span>}
                <span className={cx('text-[13px]', t.status === 'error' ? 'text-bad' : 'text-ink-3')}>{note}</span>
              </span>
              <span className="flex flex-[2_1_240px] items-center gap-2.5">
                <span className="w-8 shrink-0 text-xs text-ink-3">题目</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="block h-full rounded-full bg-accent transition-[width] duration-(--dur-glide) ease-(--ease-out)" style={{ width: `${Math.round(pct * 100)}%` }} />
                </span>
                <span className="tabular w-11 shrink-0 text-right font-mono text-xs font-semibold text-ink-2">
                  {ready ? spec.questions : Math.floor(pct * spec.questions)}/{spec.questions}
                </span>
              </span>
              <span className="flex shrink-0 justify-end max-sm:w-full sm:w-28">
                {ready && (
                  <button type="button" onClick={() => go(i)} className="animate-rise press min-h-11 cursor-pointer rounded-xl bg-ink px-4 text-sm font-bold text-bg hover:opacity-90 max-sm:w-full">
                    开始
                  </button>
                )}
                {!ready && t.status !== 'error' && (
                  <span className="flex items-center gap-2 text-[13px] text-ink-2">
                    <span aria-hidden className={cx('size-2 animate-pulse rounded-full', t.status === 'queued' ? 'bg-line-strong' : 'bg-accent')} />
                    {STATE[t.status]}
                  </span>
                )}
                {t.status === 'error' && (
                  <Button size="sm" variant="secondary" onClick={() => retryReadTask(i)}>
                    重试
                  </Button>
                )}
              </span>
            </section>
          );
        })}
      </main>
    </div>
  );
};
