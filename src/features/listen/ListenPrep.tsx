// 听力 · 生成中：各任务并行出题 + 合成语音；好了的任务可以先做。
import { useEffect } from 'react';
import { navigate } from '../../app/router';
import { Button, cx } from '../../components/ui';
import { IconX } from '../../components/icons';
import { LISTEN_REJECT_LABEL, type ListenReject } from '../../lib/listen/parse';
import { loadListen, retryTask, setCurrentTask, taskSpec, useListen, type ListenRun, type TaskState } from './run';

const ACCENT_NAME = { es: '西班牙', mix: '拉美混合' };

export const modeLine = (r: ListenRun) => `${r.mode === 'exam' ? '考试' : '练习'}${r.level === 'B1' ? ` · ${ACCENT_NAME[r.accent]}` : ''}`;

const clipsDone = (t: TaskState) => Object.values(t.clips).filter((c) => c.status === 'done').length;

/** 一个任务的两条进度：题目（写稿 + 审题）、语音（段数） */
export const taskProgress = (r: ListenRun, t: TaskState) => {
  const spec = taskSpec(r, t.id);
  const q = t.content ? spec.questions : Math.floor(t.progress * spec.questions * (t.status === 'checking' ? 1 : 0.9));
  const qShown = t.status === 'checking' ? Math.max(0, spec.questions - 1) : q;
  const a = clipsDone(t);
  return { q: t.content ? spec.questions : qShown, qn: spec.questions, a, an: spec.segments, all: (t.content ? 0.5 : (qShown / spec.questions) * 0.5) + (a / spec.segments) * 0.5 };
};

const STATE: Record<TaskState['status'], string> = { queued: '排队', writing: '出题', checking: '复核', voicing: '合成语音', ready: '就绪', error: '出错' };

const rejectNote = (t: TaskState) => {
  const list = Object.entries(t.rejected).filter(([, n]) => n);
  if (!list.length) return '';
  const n = list.reduce((a, [, x]) => a + (x || 0), 0);
  return `重新生成 ${n} 次 · ${list.map(([k]) => LISTEN_REJECT_LABEL[k as ListenReject]).join('、')}`;
};

export const ListenPrep = () => {
  const r = useListen();
  useEffect(() => {
    void loadListen().then((x) => {
      if (!x) navigate('/listen', { replace: true });
    });
  }, []);
  if (!r) return null;

  const readyN = r.tasks.filter((t) => t.status === 'ready').length;
  const first = r.tasks.findIndex((t) => t.status === 'ready');
  const go = (i: number) => {
    setCurrentTask(i);
    navigate('/listen/exam');
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3.5 sm:px-8">
        <button type="button" aria-label="回到选卷" onClick={() => navigate('/listen')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconX />
        </button>
        <div className="flex flex-col gap-0.5">
          <h1 className="text-base font-bold">DELE {r.level} · 听力</h1>
          <span className="text-[13px] text-ink-3">{modeLine(r)}</span>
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
              {r.tasks.map((t) => {
                const p = taskProgress(r, t);
                return (
                  <span key={t.id} className="h-2 flex-1 overflow-hidden rounded bg-hero-track">
                    <span className={cx('block h-2 rounded transition-[width] duration-(--dur-glide) ease-(--ease-out)', t.status === 'ready' ? 'bg-ok' : t.status === 'error' ? 'bg-bad' : 'bg-hero-accent')} style={{ width: `${Math.round(p.all * 100)}%` }} />
                  </span>
                );
              })}
            </div>
            <span className="text-[13px] text-hero-ink-2">{readyN === r.tasks.length ? '全部就绪' : '生成中'}</span>
          </div>
          <button
            type="button"
            disabled={first < 0}
            onClick={() => go(first)}
            className="press flex min-h-[52px] shrink-0 cursor-pointer items-center rounded-[14px] bg-hero-ink px-[22px] text-[15px] font-bold text-hero disabled:cursor-default disabled:bg-hero-track disabled:text-hero-ink-2"
          >
            {first < 0 ? '准备中…' : readyN === r.tasks.length ? '开始作答' : `开始 ${taskSpec(r, r.tasks[first].id).no}`}
          </button>
        </section>

        {r.tasks.map((t, i) => {
          const spec = taskSpec(r, t.id);
          const p = taskProgress(r, t);
          const ready = t.status === 'ready';
          const busy = !ready && t.status !== 'error';
          const note = t.status === 'error' ? t.note : rejectNote(t) || (t.unverified ? '未复核' : `${spec.segments} 段音频`);
          return (
            <section
              key={t.id}
              className={cx('intro flex flex-wrap items-center gap-x-5 gap-y-3.5 rounded-[18px] border-[1.5px] bg-surface px-5 py-5 transition-colors duration-(--dur-tap)', ready ? 'border-ink' : t.status === 'error' ? 'border-bad-line' : 'border-line')}
             
            >
              <span lang="es" className={cx('font-display grid h-10 w-11 shrink-0 place-items-center rounded-[11px] text-[15px] font-bold transition-colors duration-(--dur-tap)', ready ? 'bg-ink text-bg' : 'bg-surface-2 text-ink-2')}>
                {spec.no}
              </span>
              <span className="flex min-w-0 flex-[1_1_160px] flex-col gap-0.5">
                <span className="text-base font-bold">{spec.name}</span>
                <span className={cx('text-[13px]', t.status === 'error' ? 'text-bad' : 'text-ink-3')}>{note}</span>
              </span>
              <span className="flex flex-[2_1_280px] flex-col gap-2">
                {(
                  [
                    ['题目', p.q, p.qn, 'bg-accent'],
                    ['语音', p.a, p.an, 'bg-ok'],
                  ] as const
                ).map(([label, x, n, color]) => (
                  <span key={label} className="flex items-center gap-2.5">
                    <span className="w-8 shrink-0 text-xs text-ink-3">{label}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <span className={cx('block h-full rounded-full transition-[width] duration-(--dur-glide) ease-(--ease-out)', color)} style={{ width: `${Math.round((x / n) * 100)}%` }} />
                    </span>
                    <span className="tabular w-11 shrink-0 text-right font-mono text-xs font-semibold text-ink-2">
                      {x}/{n}
                    </span>
                  </span>
                ))}
              </span>
              <span className="flex shrink-0 justify-end max-sm:w-full sm:w-28">
                {ready && (
                  <button type="button" onClick={() => go(i)} className="animate-rise press min-h-11 cursor-pointer rounded-xl bg-ink px-4 text-sm font-bold text-bg hover:opacity-90 max-sm:w-full">
                    开始
                  </button>
                )}
                {busy && (
                  <span className="flex items-center gap-2 text-[13px] text-ink-2">
                    <span aria-hidden className={cx('size-2 animate-pulse rounded-full', t.status === 'queued' ? 'bg-line-strong' : t.status === 'voicing' ? 'bg-ok' : 'bg-accent')} />
                    {STATE[t.status]}
                  </span>
                )}
                {t.status === 'error' && (
                  <Button size="sm" variant="secondary" onClick={() => retryTask(i)}>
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
