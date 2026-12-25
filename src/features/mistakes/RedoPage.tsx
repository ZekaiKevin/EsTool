// 错题本 · 重练（阅读 / 听力）：左边原文或录音，右边一题，选完马上判对错、给解析和证据句。做对不自动移出，只记一下。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { navigate, withTransition } from '../../app/router';
import { useDerived } from '../../app/hooks';
import { store } from '../../lib/db/store';
import type { SavedItem, SavedListen, SavedRead } from '../../lib/db/types';
import { KEYS, LETTERS, QTYPE_LABEL, plainBody } from '../../lib/read/model';
import { plainText } from '../../lib/listen/model';
import { choiceLabel } from '../../lib/listen/parse';
import { Button, cx } from '../../components/ui';
import { Reveal } from '../../components/motion';
import { IconSpeaker } from '../../components/icons';
import { QuizFrame, QuizProgress, useQuizKeys, type Seg } from '../quiz/parts';
import { Para, SourceLine, TextCard, paragraphs, textLabel } from '../read/parts';
import { clipUrl } from '../listen/run';
import { StarSaved } from './Star';
import { paperTag } from './labels';

type Redo = SavedRead | SavedListen;
const KEY = 'xiyu-redo';

/** 开始重练：题目 id 存在 sessionStorage，刷新后还在 */
export const startRedo = (ids: string[]) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    /* 隐私模式 */
  }
  navigate('/mistakes/redo');
};
const redoIds = (): string[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const qi = (key: string) => Number(key.split(':').pop()) || 0;

export const readChoice = (x: SavedRead, i: number) => {
  const q = x.q;
  if (x.task.kind === 'match') return `${LETTERS[i]}${q.choices[i]?.includes('·') ? q.choices[i].slice(1) : ''}`;
  if (x.task.kind === 'gapped') return `${LETTERS[i]}) ${q.choices[i]}`;
  return `${(q.choices.length === 4 ? 'ABCD' : 'abc')[i] || KEYS[i]}) ${q.choices[i]}`;
};
export const listenChoice = (x: SavedListen, i: number) => choiceLabel(x.task, x.q, i, x.pair);
/** 选项正文（字母另外显示） */
const optionText = (x: Redo, i: number) => {
  const c = x.kind === 'read' ? (x.task.kind === 'match' ? x.q.choices[i] || LETTERS[i] : x.q.choices[i]) : listenChoice(x, i);
  return c.replace(/^[A-Za-z]\)\s*/, '').replace(/^[A-Z](\s*·\s*|$)/, '') || `短文 ${LETTERS[i]}`;
};
const keyOf = (x: Redo, i: number) => (x.kind === 'listen' ? (x.task.kind === 'mc' ? 'abc'[i] : LETTERS[i]) : x.task.kind === 'match' || x.task.kind === 'gapped' ? LETTERS[i] : (x.q.choices.length === 4 ? 'ABCD' : 'abc')[i] || LETTERS[i]);

// ------------------------------------------------------------------ 左栏

const ReadPassage = ({ x, done }: { x: SavedRead; done: boolean }) => {
  const q = x.q;
  const ev = done ? q.evidence.trim() : '';
  const gap = (n: number) => <span className={cx('mx-0.5 inline-block min-w-14 border-b-2 text-center font-mono text-sm', n === qi(q.key) + 1 ? 'border-accent text-accent' : 'border-line-strong text-ink-3')}>{n === qi(q.key) + 1 ? n : ''}</span>;
  const body = (body: string) =>
    paragraphs(body).map((p, k) => (
      <p key={k}>
        <Para text={p} gap={gap} mark={(_n, w) => <i>{w}</i>} highlight={ev && plainBody(p).includes(ev) ? ev : undefined} />
      </p>
    ));
  if (x.task.kind === 'match')
    return (
      <div className="flex flex-col gap-3">
        {x.texts.map((t, k) => (
          <TextCard key={t.id || k} t={t} label={textLabel('match', k)} active={done && k === q.answer}>
            {body(t.body)}
          </TextCard>
        ))}
      </div>
    );
  const t = x.texts[q.text] || x.texts[0];
  if (!t) return null;
  return (
    <article aria-label="原文" className="flex flex-col gap-4 rounded-[22px] border border-line bg-surface px-5 py-6 sm:px-8 sm:py-7">
      <div className="flex flex-col gap-1.5 border-b border-line pb-4">
        <SourceLine t={t} />
        {t.title && (
          <h2 lang="es" className="font-display text-[24px] leading-tight font-semibold">
            {t.title}
          </h2>
        )}
        <span className="text-xs text-ink-3">{paperTag(x)}</span>
      </div>
      <div lang="es" className="flex flex-col gap-4 font-display text-[17px] leading-[1.75]">
        {body(t.body)}
      </div>
    </article>
  );
};

let player: HTMLAudioElement | null = null;

const ListenPanel = ({ x, done }: { x: SavedListen; done: boolean }) => {
  const [playing, setPlaying] = useState(false);
  const [missing, setMissing] = useState(false);
  const [script, setScript] = useState(false);
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), [x.id]);
  useEffect(() => {
    setScript(false);
    setMissing(false);
  }, [x.id]);
  const play = async () => {
    if (playing) return stop.current();
    const clip = await clipUrl(x.runId, x.q.segId);
    if (!clip) return setMissing(true);
    player ??= new Audio();
    const a = player;
    a.src = clip.url;
    const end = () => setPlaying(false);
    a.onended = end;
    stop.current = () => {
      a.pause();
      end();
    };
    setPlaying(true);
    void a.play().catch(end);
  };
  const two = x.segment.speakers.length > 1;
  const ev = plainText(x.q.evidence).toLowerCase();
  const show = script || done;
  return (
    <div className="flex flex-col gap-4 rounded-[22px] border border-line bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-pressed={playing}
          disabled={missing}
          onClick={() => void play()}
          className={cx('press flex min-h-12 cursor-pointer items-center gap-2.5 rounded-[14px] px-5 text-[15px] font-bold disabled:cursor-default disabled:opacity-50', playing ? 'bg-ink text-bg' : 'bg-accent text-accent-ink hover:bg-accent-strong')}
        >
          {playing ? (
            <span aria-hidden className="flex h-4 items-center gap-[2px]">
              {[60, 100, 70].map((h, k) => (
                <span key={k} className="lwave on w-[3px] rounded-sm bg-current" style={{ height: `${h}%`, animationDelay: `${k * 0.12}s` }} />
              ))}
            </span>
          ) : (
            <IconSpeaker size={18} />
          )}
          {missing ? '音频已清理' : playing ? '暂停' : '播放'}
        </button>
        <span className="text-[13px] text-ink-3">{paperTag(x)}</span>
        {!done && (
          <button type="button" aria-expanded={script} onClick={() => setScript((v) => !v)} className="press ml-auto min-h-10 cursor-pointer rounded-[10px] border border-line px-3.5 text-sm text-ink-2 hover:bg-surface-2">
            {script ? '收起录音稿' : '录音稿'}
          </button>
        )}
      </div>
      <Reveal open={show}>
        <div lang="es" className="flex flex-col gap-2 border-t border-line pt-4 font-display text-[16.5px] leading-relaxed">
          {x.segment.turns.map((t, k) => {
            const line = plainText(t.text);
            const at = done && ev ? line.toLowerCase().indexOf(ev) : -1;
            return (
              <p key={k}>
                {two && <b className="mr-1.5 font-sans text-[13px] font-bold text-ink-3">{t.s}</b>}
                {at < 0 ? (
                  line
                ) : (
                  <>
                    {line.slice(0, at)}
                    <mark className="rounded bg-warn-soft px-0.5 text-ink">{line.slice(at, at + ev.length)}</mark>
                    {line.slice(at + ev.length)}
                  </>
                )}
              </p>
            );
          })}
        </div>
      </Reveal>
    </div>
  );
};

// ------------------------------------------------------------------ 页面

export const RedoPage = () => {
  const [items] = useState<Redo[]>(() => redoIds().flatMap((id) => {
    const x = store.saved.get(id);
    return x && x.kind !== 'trans' ? [x] : [];
  }));
  const [i, setI] = useState(0);
  const [picks, setPicks] = useState<Record<number, number>>({});
  const [finished, setFinished] = useState(false);
  const removed = useDerived(() => new Set(items.filter((x) => !store.saved.has(x.id)).map((x) => x.id)), [items]);

  useEffect(() => {
    if (!items.length) navigate('/mistakes', { replace: true });
  }, [items.length]);

  const x = items[i];
  const pick = x ? picks[i] : undefined;
  const done = pick != null;
  const ok = (n: number | undefined, it: Redo | undefined = x) => !!it && n != null && (n === it.q.answer || (it.q.alt != null && n === it.q.alt));
  const right = Object.entries(picks).filter(([k, v]) => ok(v as number, items[Number(k)])).length;

  const choose = (n: number) => {
    if (!x || done) return;
    setPicks((p) => ({ ...p, [i]: n }));
    store.recordSaved(x.id, ok(n));
  };
  const next = () => {
    if (!done) return;
    if (i + 1 >= items.length) return withTransition(() => setFinished(true), 'forward');
    withTransition(() => setI(i + 1), 'card');
  };
  useQuizKeys({
    enter: next,
  });
  useEffect(() => {
    if (done || !x) return;
    const onKey = (e: KeyboardEvent) => {
      const t = (e.target as HTMLElement | null)?.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toUpperCase();
      const n = x.q.choices.findIndex((_, j) => keyOf(x, j).toUpperCase() === k);
      if (n >= 0) {
        e.preventDefault();
        choose(n);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!x) return null;
  const kindName = x.kind === 'read' ? '阅读' : '听力';
  const kinds = new Set(items.map((y) => y.kind));
  const title = `错题本 · ${kinds.size > 1 ? '阅读 / 听力' : kindName}`;
  const segs: Seg[] = items.map((y, k) => (picks[k] == null ? (k === i ? 'current' : 'todo') : ok(picks[k], y) ? 'right' : 'wrong'));

  if (finished) {
    return (
      <QuizFrame title={title} subtitle={`重练 · ${items.length} 题`} progress={<QuizProgress segs={segs} done={items.length} total={items.length} />} position={`${items.length} / ${items.length}`} exitTo="/mistakes" answered={0}>
        <section className="fade-up flex flex-col items-center gap-6 py-10 text-center">
          <span className="tabular font-display text-[88px] leading-none font-bold tracking-[-0.05em]">
            {right}
            <span className="text-[32px] text-ink-3"> / {items.length}</span>
          </span>
          <span className="text-[15px] text-ink-2">答对 {right} 题</span>
          <div className="flex flex-wrap justify-center gap-2.5">
            <Button variant="secondary" onClick={() => withTransition(() => (setPicks({}), setI(0), setFinished(false)), 'back')}>
              再练一遍
            </Button>
            <Button variant="primary" onClick={() => navigate('/mistakes')}>
              回到错题本
            </Button>
          </div>
        </section>
      </QuizFrame>
    );
  }

  const isRemoved = removed.has(x.id);

  return (
    <QuizFrame
      wide
      title={title}
      subtitle={`重练 · ${items.length} 题`}
      progress={<QuizProgress segs={segs} done={Object.keys(picks).length} total={items.length} />}
      position={`${i + 1} / ${items.length}`}
      exitTo="/mistakes"
      answered={0}
      hints={
        <>
          <span>A–D 选择</span>
          <span>Enter 下一题</span>
        </>
      }
    >
      <div className="flex flex-wrap items-start gap-6" style={{ viewTransitionName: 'card' }}>
        <div className="min-w-0 flex-[1_1_540px] lg:sticky lg:top-24">{x.kind === 'read' ? <ReadPassage x={x} done={done} /> : <ListenPanel x={x} done={done} />}</div>
        <div className="flex min-w-0 flex-[1_1_400px] flex-col gap-3.5">
          <section aria-label="题目" className="flex flex-col gap-3 rounded-[18px] border-[1.5px] border-accent bg-surface p-5">
            <div className="flex flex-wrap items-center gap-2">
              <RedoTags x={x} />
            </div>
            <p lang="es" className="font-display text-[19px] leading-snug">
              {x.q.stem || `第 ${x.q.no} 题`}
            </p>
            <div role="radiogroup" aria-label={`第 ${x.q.no} 题`} className="flex flex-col gap-2">
              {x.q.choices.map((_, n) => {
                const sel = pick === n;
                const isAns = n === x.q.answer || n === x.q.alt;
                const st = !done ? 'idle' : isAns ? 'right' : sel ? 'wrong' : 'muted';
                return (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={sel}
                    disabled={done}
                    onClick={() => choose(n)}
                    className={cx(
                      'press flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2 text-left disabled:cursor-default',
                      st === 'idle' && 'border-line bg-surface hover:border-line-strong',
                      st === 'right' && 'border-ok bg-ok-soft',
                      st === 'wrong' && 'animate-pop border-bad bg-bad-soft',
                      st === 'muted' && 'border-line bg-surface text-ink-3',
                    )}
                  >
                    <span className={cx('grid size-[26px] shrink-0 place-items-center rounded-[7px] font-mono text-[13px] font-semibold', st === 'right' ? 'bg-ok text-white' : st === 'wrong' ? 'bg-bad text-white' : 'bg-surface-2 text-ink-2')}>{keyOf(x, n)}</span>
                    <span lang="es" className={cx('flex-1 font-display text-[16.5px] leading-snug', st === 'wrong' && 'line-through decoration-bad/60')}>
                      {optionText(x, n)}
                    </span>
                    {st === 'right' && <span className="text-xs font-bold text-ok">正确答案</span>}
                    {st === 'wrong' && <span className="text-xs font-bold text-bad">你的选择</span>}
                  </button>
                );
              })}
            </div>
          </section>
          {done && (
            <>
              <section aria-live="polite" className="animate-rise flex flex-col gap-2.5 rounded-[18px] border border-line bg-surface px-5 py-4">
                <span className={cx('flex items-center gap-2 text-[15px] font-bold', ok(pick) ? 'text-ok' : 'text-bad')}>
                  <span aria-hidden className={cx('grid size-[22px] place-items-center rounded-full text-[13px] text-white', ok(pick) ? 'bg-ok' : 'bg-bad')}>
                    {ok(pick) ? '✓' : '×'}
                  </span>
                  {ok(pick) ? '正确' : '错误'}
                </span>
                {x.q.why && <p className="text-[15px] leading-relaxed text-ink-2">{x.q.why}</p>}
              </section>
              <div className="flex flex-wrap items-center gap-2">
                <StarSaved id={x.id} make={() => x} className="min-h-11" />
                <button type="button" disabled={isRemoved} onClick={() => store.removeSaved(x.id)} className="press min-h-11 cursor-pointer rounded-xl px-3 text-sm text-ink-3 hover:bg-surface-2 hover:text-ink disabled:cursor-default disabled:hover:bg-transparent">
                  {isRemoved ? '已移出' : '移出错题本'}
                </button>
                <Button variant="primary" kbd="Enter" className="ml-auto" onClick={next}>
                  {i + 1 >= items.length ? '看结果' : '下一题'}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </QuizFrame>
  );
};

export const RedoTags = ({ x, children }: { x: SavedItem; children?: ReactNode }) => (
  <>
    {x.wrong > 0 && <span className="rounded-md bg-bad-soft px-2 py-0.5 text-xs font-bold text-bad">答错</span>}
    {x.starred && <StarTag />}
    <span lang="es" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
      {paperTag(x)}
    </span>
    {x.kind === 'read' && <span className="rounded-md border border-line px-2 py-px text-xs text-ink-2">{QTYPE_LABEL[x.q.type]}</span>}
    {children}
  </>
);

export const StarTag = () => (
  <span className="flex items-center gap-1 rounded-md bg-accent-soft py-0.5 pr-2 pl-1.5 text-xs font-bold text-accent-strong">
    <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.36l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z" />
    </svg>
    收藏
  </span>
);
