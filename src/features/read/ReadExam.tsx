// 阅读作答：桌面左右分栏（左原文、右题目），手机上“原文 / 题目”切换。顶部任务标签、计时、交卷。
//   passage：选择题（专四指代题：点题目高亮文中的斜体词）
//   match：句子选短文字母
//   gapped：点空，再点片段
//   cloze：每空三选一
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { navigate, withTransition } from '../../app/router';
import { sfx } from '../../app/feedback';
import { Button, Notice, Segmented, confirmDialog, cx } from '../../components/ui';
import { useHeaderHeight } from '../common';
import { IconX } from '../../components/icons';
import { KEYS, LETTERS, PAPERS, type ReadQ } from '../../lib/read/model';
import { setLookupBlocked } from '../dict/LookupLayer';
import { Para, SourceLine, TextCard, paragraphs, textLabel } from './parts';
import { loadRead, rKey, rSpec, setReadAnswer, setReadTask, submitRead, useRead, type ReadRun } from './run';

const useClock = (from: number) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return { s, text: `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` };
};

const offsets = (r: ReadRun) => {
  let n = 0;
  return r.tasks.map((t) => {
    const at = n + 1;
    n += rSpec(r, t.id).questions;
    return at;
  });
};

export const ReadExam = () => {
  const r = useRead();
  useEffect(() => {
    void loadRead().then((x) => {
      if (!x) navigate('/read', { replace: true });
    });
  }, []);
  useEffect(() => {
    setLookupBlocked(r?.mode === 'exam');
    return () => setLookupBlocked(false);
  }, [r?.mode]);
  if (!r) return null;
  return <Body key={`${r.id}:${r.current}`} r={r} />;
};

const Body = ({ r }: { r: ReadRun }) => {
  const { wrap, head } = useHeaderHeight();
  const clock = useClock(r.startedAt);
  const paper = PAPERS[r.paper];
  const ti = Math.min(r.current, r.tasks.length - 1);
  const t = r.tasks[ti];
  const spec = rSpec(r, t.id);
  const c = t.status === 'ready' ? t.content : null;
  const starts = offsets(r);
  const base = starts[ti];
  const total = r.tasks.reduce((n, x) => n + rSpec(r, x.id).questions, 0);
  const answered = Object.keys(r.answers).length;
  const [pane, setPaneNow] = useState<'text' | 'qs'>('text');
  // 手机上“原文 / 题目”：页内分页，原文在左、题目在右
  const scrolled = useRef({ text: 0, qs: 0 });
  const setPane = (v: 'text' | 'qs') => {
    if (v === pane) return;
    scrolled.current[pane] = window.scrollY;
    withTransition(() => setPaneNow(v), 'tab', v === 'qs' ? 1 : -1);
  };
  // 换过来时回到这一页刚才看到的地方（宽屏两栏都在，不动）
  useLayoutEffect(() => {
    if (window.matchMedia('(max-width: 1023px)').matches) window.scrollTo(0, scrolled.current[pane]);
  }, [pane]);
  const [active, setActive] = useState(0); // 专四：当前指代题 / 段落还原：当前空
  const val = (qi: number) => r.answers[rKey(t.id, qi)];
  const pick = (qi: number, v: number) => setReadAnswer(rKey(t.id, qi), val(qi) === v ? null : v);
  const refCount = spec.refs || 0;
  // 只做部分题型：限时按题量比例缩短
  const allQ = paper.tasks.reduce((k, x) => k + x.questions, 0);
  const runQ = r.tasks.reduce((k, x) => k + rSpec(r, x.id).questions, 0);
  const limit = paper.minutes ? Math.max(1, Math.round((paper.minutes * runQ) / allQ)) : null;
  const overtime = limit && clock.s > limit * 60;

  // 点了指代题：把文中的词滚到眼前
  useEffect(() => {
    if (!refCount || active >= refCount) return;
    document.getElementById(`mk-${t.id}-${active + 1}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active, refCount, t.id]);

  const submit = async () => {
    const notReady = r.tasks.filter((x) => x.status !== 'ready').length;
    const left = total - answered;
    if (notReady && !(await confirmDialog({ title: `${notReady} 部分未就绪，交卷？`, body: '未就绪的部分不计分。', confirmText: '交卷' }))) return;
    if (!notReady && left > 0 && !(await confirmDialog({ title: `${left} 题未答，交卷？`, body: '未答的题计为错误。', confirmText: '交卷' }))) return;
    const id = await submitRead();
    if (!id) return;
    sfx.done();
    navigate(`/result/${id}`, { replace: true });
  };

  // ------------------------------------------------------------------ 原文
  const fragKey = (qi: number) => (val(qi) == null ? '' : LETTERS[val(qi)!]);
  const textPane = () => {
    if (!c) return null;
    const mark = (n: number, word: string) => (
      <button
        type="button"
        id={`mk-${t.id}-${n}`}
        onClick={() => {
          setActive(n - 1);
          setPane('qs');
        }}
        className={cx('press cursor-pointer rounded px-0.5 italic', active === n - 1 ? 'bg-accent-soft text-accent-strong' : 'hover:bg-surface-2')}
      >
        {word}
        <sup className="ml-0.5 font-mono text-[10px] font-semibold not-italic text-ink-3">{base + n - 1}</sup>
      </button>
    );
    const gap = (n: number) => {
      const qi = n - 1;
      const v = val(qi);
      const label = spec.kind === 'cloze' ? (v != null ? c.qs[qi].choices[v] : '') : fragKey(qi);
      return (
        <button
          type="button"
          onClick={() => {
            setActive(qi);
            if (spec.kind === 'gapped') setPane('qs');
          }}
          className={cx(
            'press mx-0.5 inline-flex min-w-16 cursor-pointer items-center justify-center gap-1 rounded-lg border-[1.5px] px-2 align-baseline font-sans text-[13px] font-semibold',
            v != null ? 'tap-pop border-ink bg-ink text-bg' : active === qi ? 'border-accent border-dashed bg-accent-soft text-accent-strong' : 'border-dashed border-line-strong text-ink-3',
          )}
        >
          <span className="font-mono text-[11px] opacity-70">{base + qi}</span>
          {label && <span lang="es">{label}</span>}
        </button>
      );
    };
    if (c.texts.length > 1)
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {c.texts.map((x, i) => (
            <TextCard key={x.id} t={x} label={textLabel(spec.kind, i)}>
              {paragraphs(x.body).map((p, k) => (
                <p key={k}>
                  <Para text={p} />
                </p>
              ))}
            </TextCard>
          ))}
        </div>
      );
    const x = c.texts[0];
    return (
      <article className="flex flex-col gap-3">
        {x.title && (
          <h2 lang="es" className="font-display text-[22px] leading-snug font-bold">
            {x.title}
          </h2>
        )}
        <SourceLine t={x} />
        <div lang="es" className="flex flex-col gap-3.5 font-display text-[17px] leading-[1.8] text-pretty">
          {paragraphs(x.body).map((p, k) => (
            <p key={k}>
              <Para text={p} mark={mark} gap={gap} />
            </p>
          ))}
        </div>
      </article>
    );
  };

  // ------------------------------------------------------------------ 题目
  const opt = (on: boolean, key: string, text: string, onClick: () => void) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cx('press flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2 text-left transition-colors duration-200', on ? 'tap-pop border-ink bg-ink text-bg' : 'border-line bg-surface hover:border-line-strong')}
    >
      <span className={cx('grid size-6 shrink-0 place-items-center rounded-[7px] font-mono text-[13px] font-semibold', on ? 'bg-ink-2 text-bg' : 'bg-surface-2 text-ink-2')}>{key}</span>
      <span lang="es" className="font-display text-[16px] leading-snug">
        {text}
      </span>
    </button>
  );

  const mcCard = (q: ReadQ, qi: number) => {
    const isRef = qi < refCount;
    const on = isRef && active === qi;
    return (
      <section
        key={q.id}
        onClick={isRef ? () => setActive(qi) : undefined}
        className={cx('flex flex-col gap-3 rounded-[18px] border-[1.5px] bg-surface px-5 py-4 transition-colors duration-200', on ? 'border-accent' : 'border-line')}
      >
        <div className="flex items-center gap-2.5">
          <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{base + qi}</span>
          {spec.perText && (
            <span lang="es" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
              Texto {q.text + 1}
            </span>
          )}
        </div>
        <p lang="es" className="font-display text-[17px] leading-normal">
          {q.stem}
        </p>
        <div role="radiogroup" aria-label={`第 ${base + qi} 题`} className="flex flex-col gap-2">
          {q.choices.map((ch, k) => opt(val(qi) === k, (spec.options === 4 ? 'ABCD' : 'abc')[k] || KEYS[k], ch, () => pick(qi, k)))}
        </div>
      </section>
    );
  };

  const matchRows = () => {
    const owners = new Map<number, number>();
    c!.qs.forEach((_, qi) => val(qi) != null && owners.set(val(qi)!, qi));
    return c!.qs.map((q, qi) => (
      <section key={q.id} className="flex flex-col gap-2.5 rounded-[18px] border border-line bg-surface px-5 py-4">
        <p lang="es" className="flex gap-2.5 font-display text-[16.5px] leading-snug">
          <span className="tabular font-mono text-[13px] font-semibold text-ink-3">{base + qi}</span>
          {q.stem}
        </p>
        <div role="radiogroup" aria-label={`第 ${base + qi} 句`} className="flex flex-wrap gap-1.5">
          {c!.texts.map((_, k) => {
            const on = val(qi) === k;
            const usedElse = !spec.reuse && owners.has(k) && owners.get(k) !== qi;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${base + qi} · ${LETTERS[k]}`}
                onClick={() => {
                  if (usedElse) setReadAnswer(rKey(t.id, owners.get(k)!), null);
                  pick(qi, k);
                }}
                className={cx('press grid h-10 w-10 cursor-pointer place-items-center rounded-[10px] border-[1.5px] font-mono text-sm font-semibold', on ? 'tap-pop border-ink bg-ink text-bg' : usedElse ? 'border-line text-ink-3/60' : 'border-line text-ink-2 hover:border-line-strong')}
              >
                {LETTERS[k]}
              </button>
            );
          })}
        </div>
      </section>
    ));
  };

  const gappedPanel = () => {
    const frags = c!.qs[0].choices;
    const owner = new Map<number, number>();
    c!.qs.forEach((_, qi) => val(qi) != null && owner.set(val(qi)!, qi));
    const assign = (k: number) => {
      const prev = owner.get(k);
      if (prev === active) return setReadAnswer(rKey(t.id, active), null);
      if (prev != null) setReadAnswer(rKey(t.id, prev), null);
      setReadAnswer(rKey(t.id, active), k);
      const next = c!.qs.findIndex((_, qi) => qi > active && val(qi) == null);
      setActive(next >= 0 ? next : active);
    };
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="空">
          {c!.qs.map((_, qi) => (
            <button
              key={qi}
              type="button"
              role="tab"
              aria-selected={active === qi}
              onClick={() => setActive(qi)}
              className={cx('press flex h-10 min-w-14 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border-[1.5px] px-2.5 font-mono text-sm font-semibold', active === qi ? 'border-accent bg-accent-soft text-accent-strong' : val(qi) != null ? 'border-ink bg-ink text-bg' : 'border-dashed border-line-strong text-ink-3')}
            >
              {base + qi}
              {val(qi) != null && <span>{LETTERS[val(qi)!]}</span>}
            </button>
          ))}
        </div>
        <section aria-label="片段" className="flex flex-col gap-2">
          {frags.map((f, k) => {
            const o = owner.get(k);
            return (
              <button
                key={k}
                type="button"
                onClick={() => assign(k)}
                className={cx('press flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border-[1.5px] px-3.5 py-2.5 text-left transition-[opacity,background-color]', o != null ? (o === active ? 'border-ink bg-surface' : 'border-line bg-surface-2/60 opacity-55') : 'border-line bg-surface hover:border-line-strong')}
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-surface-2 font-mono text-[13px] font-semibold text-ink-2">{LETTERS[k]}</span>
                <span lang="es" className="flex-1 font-display text-[15.5px] leading-snug">
                  {f}
                </span>
                {o != null && <span className="shrink-0 font-mono text-xs font-semibold text-ink-3">→ {base + o}</span>}
              </button>
            );
          })}
        </section>
      </div>
    );
  };

  const clozeRows = () =>
    c!.qs.map((q, qi) => (
      <div key={q.id} role="radiogroup" aria-label={`第 ${base + qi} 空`} className={cx('flex flex-wrap items-center gap-2 rounded-2xl border-[1.5px] bg-surface px-4 py-3', active === qi ? 'border-accent' : 'border-line')} onClick={() => setActive(qi)}>
        <span className="tabular w-8 font-mono text-[13px] font-semibold text-ink-3">{base + qi}</span>
        {q.choices.map((ch, k) => (
          <button key={k} type="button" role="radio" aria-checked={val(qi) === k} onClick={() => pick(qi, k)} className={cx('press min-h-10 cursor-pointer rounded-[10px] border-[1.5px] px-3 font-display text-[15px]', val(qi) === k ? 'tap-pop border-ink bg-ink text-bg' : 'border-line hover:border-line-strong')}>
            <span className="mr-1.5 font-mono text-xs opacity-60">{KEYS[k]}</span>
            {ch}
          </button>
        ))}
      </div>
    ));

  const questions = () =>
    !c ? null : (
      <div className="flex flex-col gap-3">
        <p lang="es" className="px-1 font-display text-[15.5px] leading-relaxed text-ink-2">
          {spec.instruction}
        </p>
        {spec.kind === 'passage' && c.qs.map(mcCard)}
        {spec.kind === 'match' && matchRows()}
        {spec.kind === 'gapped' && gappedPanel()}
        {spec.kind === 'cloze' && clozeRows()}
      </div>
    );

  const waiting = useMemo(
    () =>
      t.status === 'error' ? (
        <Notice tone="bad">生成失败：{t.note}</Notice>
      ) : (
        <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-surface p-6" aria-busy="true">
          <span className="flex items-center gap-2.5 text-[13px] text-ink-3">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
            准备中 · {t.status === 'checking' ? '复核' : '出题'}
          </span>
          {[92, 76, 84].map((w) => (
            <div key={w} className="shim h-[18px] rounded-md" style={{ width: `${w}%` }} />
          ))}
        </div>
      ),
    [t.status, t.note],
  );

  return (
    <div ref={wrap} className="flex min-h-dvh flex-col">
      <header ref={head} className="sticky top-0 z-20 short:static flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur-md sm:px-8">
        <button type="button" aria-label="离开" onClick={() => navigate('/read/prep')} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
          <IconX />
        </button>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-base font-bold">{paper.name} · 阅读</h1>
          <span className="text-[13px] text-ink-3">
            {r.mode === 'exam' ? '考试' : '练习'} · {answered}/{total}
          </span>
        </div>
        <nav aria-label="任务" className="order-last flex w-full gap-1.5 overflow-x-auto pb-0.5 lg:order-none lg:ml-4 lg:w-auto">
          {r.tasks.map((x, i) => {
            const sp = rSpec(r, x.id);
            const ready = x.status === 'ready';
            const n = Array.from({ length: sp.questions }, (_, qi) => r.answers[rKey(x.id, qi)]).filter((v) => v != null).length;
            return (
              <button
                key={x.id}
                type="button"
                disabled={!ready}
                aria-current={i === ti ? 'true' : undefined}
                onClick={() => i !== ti && withTransition(() => setReadTask(i), 'tab', i > ti ? 1 : -1)}
                className={cx('press flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-[10px] border-[1.5px] px-3 text-sm disabled:cursor-default', i === ti ? 'border-ink bg-ink text-bg' : ready ? 'border-line hover:border-line-strong' : 'border-dashed border-line-strong text-ink-3')}
              >
                <span className="font-display font-bold">{sp.no}</span>
                <span className="tabular font-mono text-xs opacity-75">{ready ? `${n}/${sp.questions}` : '…'}</span>
              </button>
            );
          })}
        </nav>
        <span className="ml-auto flex items-center gap-2.5">
          <span role="timer" aria-label="已用时间" className={cx('tabular flex min-h-10 items-center rounded-[10px] border bg-surface px-3 font-mono text-[15px] font-semibold', overtime ? 'border-bad-line text-bad' : 'border-line')}>
            {clock.text}
            {limit ? <span className="ml-1 text-ink-3">/ {limit}:00</span> : null}
          </span>
          <Button size="sm" variant="primary" onClick={() => void submit()} disabled={!r.tasks.some((x) => x.status === 'ready')}>
            交卷
          </Button>
        </span>
      </header>

      {c && (
        <div className="sticky top-[var(--hdr)] z-10 flex short:top-0 justify-center bg-bg/90 px-4 py-2 backdrop-blur-md lg:hidden">
          <Segmented
            label="看原文还是题目"
            value={pane}
            onChange={setPane}
            options={[
              { value: 'text', label: '原文' },
              { value: 'qs', label: '题目' },
            ]}
          />
        </div>
      )}

      <main className="tab-pane mx-auto grid w-full max-w-[1320px] flex-1 items-start gap-6 px-4 pt-6 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {!c ? (
          <div className="lg:col-span-2">{waiting}</div>
        ) : (
          <>
            <section aria-label="原文" key={`t-${t.id}`} className={cx('rounded-[22px] border border-line bg-surface p-5 sm:p-7 lg:sticky lg:top-[88px] lg:block lg:max-h-[calc(100dvh-108px)] lg:overflow-y-auto', pane === 'text' ? 'block' : 'hidden')}>
              {textPane()}
            </section>
            <section aria-label="题目" key={`q-${t.id}`} className={cx('lg:block', pane === 'qs' ? 'block' : 'hidden')}>
              {questions()}
            </section>
          </>
        )}
      </main>
    </div>
  );
};
