// 语法练习答题页：一个渲染器覆盖四种题型。
//   单选 —— 句中一条空线，下方 4 个选项（1–4 键）；选错时在你的选项下说明它错在哪
//   填空 —— 填空框就在句子里；写错的划掉，正确答案从下方浮上来
//   篇章 —— 一段短文多个空，回车跳到下一空，答完逐空给出解析
//   改错 —— 句子里的词都能点：点出错的词（可以连着点扩展成词组），再写出改正后的样子
// AI 边生成边做：还没出好的题在进度条上显示为微光，等题时只有一句话。
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { navigate, withTransition } from '../../app/router';
import { useSettings } from '../../app/hooks';
import { sfx } from '../../app/feedback';
import { store } from '../../lib/db/store';
import { answerSummary, answerText, checkItem, textParts } from '../../lib/ai/item';
import { skillName } from '../../lib/ai/skills';
import { FORMAT_LABEL, type Answer, type Item, type ItemCheck } from '../../lib/ai/model';
import type { Session, Verdict } from '../../lib/db/types';
import { Button, IconButton, Kbd, Notice, Tag, cx, toast } from '../../components/ui';
import { reducedMotion } from '../../components/motion';
import { IconBulb, IconStop } from '../../components/icons';
import { AccentKeys, Counter, isMilestone, isOverrideKey, QuizFrame, QuizProgress, followFocus, optionKeys, useLookPause, useQuizKeys, type Seg } from '../quiz/parts';
import { cancelGrammarRun, clearGrammarRun, grammarProgress, setGrammarProgress, startGrammarRun, useGrammarRun } from './run';
import { Coach } from './Coach';
import { GapInput, type GapInputHandle } from './GapInput';
import { StarAi } from '../mistakes/Star';
import { bank } from '../../lib/bank/store';
import { bankId, sourceOf } from '../../lib/bank/model';

interface Answered {
  verdict: Verdict;
  answer: Answer;
  check: ItemCheck;
}

/** 改错题里可以点的“词” */
const WORD_RE = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;
/** 介词题“不填”的答案写作 - */
const show = (a: string) => (a === '-' ? '（不填）' : a);

const toneOf = (v: Verdict) => (v === 'right' || v === 'override' ? 'ok' : v === 'accent' ? 'warn' : 'bad') as 'ok' | 'warn' | 'bad';

const CheckMark = ({ className }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" className={cx('check-draw inline-block size-[0.8em] align-[-0.06em] text-ok', className)} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
    <path d="M4.5 12.5l5 5L19.5 7" />
  </svg>
);

const VerdictPill = ({ v }: { v: Verdict }) => {
  const t = toneOf(v);
  return (
    <span className={cx('flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold', t === 'ok' ? 'bg-ok-soft text-ok' : t === 'warn' ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>
      <span aria-hidden className="text-[13px]">{t === 'ok' ? '✓' : t === 'warn' ? '!' : '×'}</span>
      {v === 'right' ? '正确' : v === 'override' ? '已改判为正确' : v === 'accent' ? '只差重音' : '错误'}
    </span>
  );
};

const FLAG_REASONS = ['有歧义', '答案错了', '句子不自然', '其他'];

/** 答题后的“这题有问题”：点开选一个原因（可不选，点“其他”），题目移出题库、以后不再出 */
export const FlagItem = ({ item }: { item: Item }) => {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(() => store.isFlagged(item.id));
  const first = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  const flag = (reason: string) => {
    store.flagAi(item, reason);
    bank.flag(bankId.grammar(item.id), reason);
    setDone(true);
    setOpen(false);
    toast('已标记', 'ok', 1800);
  };
  if (done) return <span className="px-2 text-[13px] text-ink-3">已标记</span>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="press min-h-9 cursor-pointer rounded-lg px-2 text-[13px] font-semibold text-ink-3 hover:bg-surface-2 hover:text-ink">
        报告问题
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label="这题有什么问题"
      className="animate-fade flex flex-wrap items-center gap-1.5"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      {FLAG_REASONS.map((r, i) => (
        <button
          key={r}
          ref={i === 0 ? first : undefined}
          type="button"
          onClick={() => flag(r)}
          className="press min-h-9 cursor-pointer rounded-full border border-line px-3 text-[13px] font-semibold text-ink-2 hover:border-bad hover:text-bad"
        >
          {r}
        </button>
      ))}
      <button type="button" aria-label="取消" onClick={() => setOpen(false)} className="press grid size-9 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink">
        ×
      </button>
    </div>
  );
};

/** 改错题：把句子切成可点的词和不可点的间隔 */
const tokenize = (text: string) => {
  const words: { start: number; end: number; text: string }[] = [];
  for (const m of text.matchAll(WORD_RE)) words.push({ start: m.index!, end: m.index! + m[0].length, text: m[0] });
  return words;
};

export const GrammarQuiz = () => {
  const run = useGrammarRun();
  // 中途退出或刷新过的：从没答的那题接着做
  const [saved] = useState(grammarProgress);
  const [idx, setIdx] = useState(saved?.verdicts.length ?? 0);
  const [inputs, setInputs] = useState<string[]>([]);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [hint, setHint] = useState(false);
  /** 选中但还没判的选项（选择题判定不是“立即”时） */
  const [choice, setChoice] = useState<string | null>(null);
  const judge = useSettings().choiceJudge;
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [verdicts, setVerdicts] = useState<Verdict[]>(saved?.verdicts ?? []);
  const [log, setLog] = useState<Session['items']>(saved?.items ?? []);
  const [streak, setStreak] = useState(saved?.streak ?? 0);
  const [best, setBest] = useState(saved?.best ?? 0);
  const startedAt = useRef(Date.now() - (saved?.ms ?? 0));
  useEffect(() => {
    if (verdicts.length) setGrammarProgress({ verdicts, items: log, streak, best, ms: Date.now() - startedAt.current });
  }, [verdicts, log, streak, best]);
  /** 这一题出现的时间（记用时） */
  const shownAt = useRef(Date.now());
  /** 撤销“算我对” */
  const undo = useRef<(() => void) | null>(null);
  const look = useLookPause();
  /** 答这题之前连对几题（改判后接上） */
  const streakBefore = useRef(0);
  const gapRefs = useRef<(GapInputHandle | null)[]>([]);
  /** 判定后的解析：不在屏幕里就滚上来，不用自己找 */
  const fb = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!answered) return;
    const t = setTimeout(() => fb.current?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!answered]);
  const fixRef = useRef<GapInputHandle | null>(null);

  const item: Item | undefined = run?.items[idx];
  const generating = run?.status === 'generating';
  const waiting = !!run && !item && generating;
  const words = useMemo(() => (item?.format === 'fix' ? tokenize(item.text) : []), [item]);

  useEffect(() => {
    shownAt.current = Date.now();
  }, [item?.id]);

  // 新题出现：填空 / 篇章聚焦第一个空
  useEffect(() => {
    if (!item || answered) return;
    if (item.format === 'fill' || item.format === 'cloze') {
      const t = setTimeout(() => gapRefs.current[0]?.focus(), 80);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  // 改错：选好词后光标跳到“改成”
  useEffect(() => {
    if (sel && !answered) fixRef.current?.focus();
  }, [sel, answered]);

  const setInput = (i: number, v: string) =>
    setInputs((prev) => {
      const n = [...prev];
      n[i] = v;
      return n;
    });

  const selectedFragment = item && sel ? item.text.slice(words[sel[0]].start, words[sel[1]].end) : '';

  const submit = (answer: Answer) => {
    if (!item || answered || !run) return;
    const check = checkItem(item, answer);
    const verdict: Verdict = check.verdict;
    store.recordAi(item, verdict, answerText(item, answer), run.fromMistakes);
    bank.record(bankId.grammar(item.id), { t: Date.now(), right: verdict === 'right' ? 1 : 0, total: 1, input: answerText(item, answer), ms: Date.now() - shownAt.current, run: run.id });
    const vs = [...verdicts, verdict];
    const list = [...log, { prompt: item.text, answer: answerSummary(item), user: answerText(item, answer), verdict, tag: skillName(item.skill), note: item.expl, ref: item.id }];
    streakBefore.current = streak;
    const s = verdict === 'right' ? streak + 1 : 0;
    setVerdicts(vs);
    setLog(list);
    setStreak(s);
    setBest((b) => Math.max(b, s));
    if (item.format === 'choice' && judge === 'end') return advance(vs, list, Math.max(best, s));
    look.start(verdict);
    const show = () => setAnswered({ verdict, answer, check });
    // 单选：没选中的错误选项收起来，留下的滑到新位置，解析跟着上来
    if (item.format === 'choice') withTransition(show, 'judge');
    else show();
    if (verdict === 'right') sfx.right();
    else if (verdict === 'accent') sfx.almost();
    else sfx.wrong();
  };

  const tap = (opt: string) => (judge === 'pick' ? submit([opt]) : setChoice(opt));

  /** 按当前题型收集作答并提交；缺了就把光标带过去 */
  const submitCurrent = () => {
    if (!item || answered) return;
    if (item.format === 'choice') return choice !== null && submit([choice]);
    if (item.format === 'fill' || item.format === 'cloze') {
      const vals = item.gaps.map((_, i) => (inputs[i] || '').trim());
      const empty = vals.findIndex((v) => !v);
      if (empty >= 0) return gapRefs.current[empty]?.focus();
      submit(vals);
    } else if (item.format === 'fix') {
      if (!sel) return;
      const fix = (inputs[0] || '').trim();
      if (!fix) return fixRef.current?.focus();
      submit([selectedFragment, fix]);
    }
  };

  const setVerdict = (v: Verdict) => {
    setAnswered((a) => a && { ...a, verdict: v });
    setVerdicts((list) => [...list.slice(0, -1), v]);
    setLog((list) => [...list.slice(0, -1), { ...list[list.length - 1], verdict: v }]);
    const s = v === 'override' ? streakBefore.current + 1 : 0;
    setStreak(s);
    setBest((b) => Math.max(b, s));
  };
  const override = () => {
    if (!item || !answered || answered.verdict === 'right' || answered.verdict === 'override') return;
    const a = store.overrideAi(item);
    const b = bank.overrideLast(bankId.grammar(item.id));
    undo.current = () => (a(), b());
    setVerdict('override');
    sfx.right();
  };
  const undoOverride = () => {
    if (!answered || answered.verdict !== 'override') return;
    undo.current?.();
    undo.current = null;
    setVerdict(answered.check.verdict);
  };

  const finish = (vs = verdicts, list = log, bestStreak = best) => {
    if (!run) return;
    cancelGrammarRun();
    const rec: Session = {
      id: run.id,
      t: Date.now(),
      kind: 'ai',
      title: run.title,
      subtitle: run.subtitle,
      total: vs.length,
      right: vs.filter((v) => v === 'right' || v === 'override').length,
      accent: vs.filter((v) => v === 'accent').length,
      durationMs: Date.now() - startedAt.current,
      bestStreak,
      items: list,
      compareKey: run.compareKey,
    };
    if (Object.values(run.rejected || {}).some((n) => (n || 0) > 0)) rec.rejected = { ...run.rejected };
    if (run.plan) {
      rec.brainstorm = !!run.brainstorm;
      rec.asked = run.total;
    }
    if (judge === 'end') rec.late = true;
    if (rec.total) store.addSession(rec);
    sfx.done();
    // 题目在新页面提交时才清掉，转场拍到的旧画面仍是答题页
    if (rec.total) navigate(`/result/${rec.id}`, { replace: true, onCommit: clearGrammarRun });
    else navigate('/grammar', { replace: true, onCommit: clearGrammarRun });
  };

  const last = !!run && !generating && idx + 1 >= run.items.length;
  const advance = (vs: Verdict[], list: Session['items'], bestStreak: number) => {
    if (last) return finish(vs, list, bestStreak);
    withTransition(() => {
      setIdx(idx + 1);
      setInputs([]);
      setSel(null);
      setHint(false);
      setChoice(null);
      setAnswered(null);
    }, 'card');
    undo.current = null;
  };
  const next = () => run && answered && look.over() && advance(verdicts, log, best);

  // 等题时生成结束了：后面没有题了，直接出结果
  useEffect(() => {
    if (run && !item && !generating && verdicts.length > 0 && idx >= run.items.length) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.status, item]);

  const retry = () => {
    if (!run?.plan) return navigate('/grammar', { replace: true });
    const g = store.settings.grammar as { verify?: boolean };
    startGrammarRun(run.plan, store.settings.ai, { verify: g.verify !== false, title: run.title, subtitle: run.subtitle, source: sourceOf((g as { src?: unknown }).src) });
    setIdx(0);
    setVerdicts([]);
    setLog([]);
    setAnswered(null);
    setInputs([]);
    setSel(null);
    setChoice(null);
    startedAt.current = Date.now();
  };

  useQuizKeys({
    enter: () => (answered ? next() : submitCurrent()),
    override,
  });

  // 单选：1–4 / A–D 直接作答；H 看提示；改错：Esc 取消选择
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (!item || answered) return;
      const k = e.key.toLowerCase();
      if (k === 'h' && item.hint) return setHint(true);
      if (k === 'escape' && sel) return setSel(null);
      const opts = item.format === 'choice' ? item.gaps[0]?.options : undefined;
      if (!opts) return;
      let i = -1;
      if (k >= '1' && k <= '4') i = Number(k) - 1;
      else if (k >= 'a' && k <= 'd') i = k.charCodeAt(0) - 97;
      if (i >= 0 && i < opts.length) {
        e.preventDefault();
        tap(opts[i]);
        followFocus(i);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!run) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="flex flex-col items-center gap-4">
          <p className="text-ink-2">没有进行中的练习</p>
          <Button variant="primary" onClick={() => navigate('/grammar', { replace: true })}>
            回到语法练习
          </Button>
        </div>
      </div>
    );
  }

  const total = Math.max(run.total, run.items.length, verdicts.length, 1);
  const segs: Seg[] = Array.from({ length: total }, (_, i) => (verdicts[i] && judge === 'end' && run.items[i]?.format === 'choice' ? 'done' : verdicts[i]) || (i === idx ? 'current' : 'todo'));
  const v = answered?.verdict;

  /** 篇章 / 填空的输入框按键：回车下一空或提交；判定后回车下一题、Ctrl + 回车改判 */
  const onGapKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (isOverrideKey(e)) {
      e.preventDefault();
      override();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (answered) return next();
      if (item?.format === 'cloze' && i < item.gaps.length - 1 && !(inputs[i + 1] || '').trim()) return gapRefs.current[i + 1]?.focus();
      submitCurrent();
    }
  };

  /** 一个空在判定后的样子：对 → 绿；只差重音 → 黄 + 正确写法；错 → 划掉 + 正确答案浮上来 */
  const renderGap = (i: number): ReactNode => {
    if (!item) return null;
    const g = answered?.check.gaps[i];
    const tone = !answered ? 'ask' : g?.isCorrect ? 'ok' : g?.isFuzzy ? 'warn' : 'bad';
    const isCloze = item.format === 'cloze';
    return (
      <span className="inline whitespace-nowrap">
        {isCloze && <sup className="tabular mr-0.5 font-mono text-[0.55em] font-semibold text-ink-3">{i + 1}</sup>}
        <GapInput
          ref={(el) => {
            gapRefs.current[i] = el;
          }}
          id={i === 0 ? 'g-answer' : undefined}
          label={isCloze ? `第 ${i + 1} 空` : '填空'}
          value={answered ? answered.answer[i] || '' : inputs[i] || ''}
          onChange={(val) => setInput(i, val)}
          onKeyDown={onGapKey(i)}
          readOnly={!!answered}
          tone={tone}
          struck={!!answered && !g?.isCorrect && !g?.isFuzzy}
          minCh={isCloze ? 5 : 4}
        />
        {answered && g?.isCorrect && <CheckMark />}
        {answered && g && !g.isCorrect && (
          <span lang="es" className="rise-in ml-1 font-semibold text-ok">
            {show(item.gaps[i].answer)}
          </span>
        )}
      </span>
    );
  };

  /** 题干：按题型把 ___ 换成空线 / 输入框，改错题切成可点的词 */
  const sentence = (it: Item) => {
    if (it.format === 'fix') {
      const gap = it.gaps[0];
      if (answered) {
        const at = it.text.indexOf(gap.wrong || '');
        if (at < 0) return it.text;
        return (
          <>
            {it.text.slice(0, at)}
            <span className="rounded-md bg-bad-soft px-1 text-bad line-through decoration-2">{gap.wrong}</span>
            <span lang="es" className="rise-in ml-1.5 rounded-md bg-ok-soft px-1 text-ok">
              {gap.answer === '-' ? '（删去）' : gap.answer}
            </span>
            {it.text.slice(at + (gap.wrong || '').length)}
          </>
        );
      }
      const out: ReactNode[] = [];
      let pos = 0;
      words.forEach((w, i) => {
        if (w.start > pos) out.push(<Fragment key={`s${i}`}>{it.text.slice(pos, w.start)}</Fragment>);
        const on = !!sel && i >= sel[0] && i <= sel[1];
        out.push(
          <button
            key={`w${i}`}
            type="button"
            aria-pressed={on}
            data-token={w.text}
            onClick={() =>
              setSel((s) => {
                if (!s) return [i, i];
                const [a, b] = s;
                if (i === a - 1) return [i, b];
                if (i === b + 1) return [a, i];
                if (a === b && i === a) return null;
                if (i === a) return [a + 1, b];
                if (i === b) return [a, b - 1];
                return [i, i];
              })
            }
            className="fix-token cursor-pointer px-[0.06em] text-[length:inherit] leading-[inherit] font-[inherit]"
          >
            {w.text}
          </button>,
        );
        pos = w.end;
      });
      if (pos < it.text.length) out.push(<Fragment key="tail">{it.text.slice(pos)}</Fragment>);
      return out;
    }

    return textParts(it).map((part, i) =>
      part.type === 'text' ? (
        <Fragment key={i}>{part.text}</Fragment>
      ) : it.format === 'choice' ? (
        <span
          key={i}
          className={cx(
            'mx-1.5 inline-block min-w-[3.2em] border-b-[3px] px-1.5 text-center transition-colors duration-(--dur-tap)',
            !answered ? 'border-accent' : answered.verdict === 'right' || answered.verdict === 'override' ? 'border-ok text-ok' : 'border-bad text-ok',
          )}
        >
          {answered ? <span className="rise-in">{show(it.gaps[0].answer)}</span> : '\u00a0'}
        </span>
      ) : (
        <Fragment key={i}>
          {renderGap(part.index)}
          {part.base && (
            <span lang="es" className="mr-0.5 font-sans text-[0.68em] font-medium text-ink-3">
              ({part.base})
            </span>
          )}
        </Fragment>
      ),
    );
  };

  const options = item?.format === 'choice' ? item.gaps[0]?.options || [] : [];
  const picked = answered?.answer[0];
  const isRight = (o: string) => !!item && (o === item.gaps[0].answer || item.gaps[0].alts.includes(o));

  return (
    <QuizFrame
      title={run.title}
      subtitle={run.subtitle}
      exitTo="/grammar"
      keep
      answered={verdicts.length}
      progress={<QuizProgress segs={segs} done={verdicts.length} total={total} ready={run.items.length} />}
      position={<Counter current={Math.min(idx + 1, total)} total={total} />}
      aside={
        generating ? (
          <IconButton label="停止生成" onClick={cancelGrammarRun}>
            <IconStop size={16} />
          </IconButton>
        ) : undefined
      }
    >
      {run.status === 'error' && !item && (
        <div className="flex flex-col gap-4 pt-6">
          <Notice tone="bad">{run.error || '没有可用的题目'}</Notice>
          <div className="flex flex-wrap gap-2.5">
            {run.plan && (
              <Button variant="primary" onClick={retry}>
                重试
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate('/grammar', { replace: true })}>
              返回
            </Button>
          </div>
        </div>
      )}

      {waiting && (
        <div className="flex flex-col gap-6 pt-6" aria-live="polite" aria-busy="true">
          <span className="flex items-center gap-2.5 text-sm text-ink-3">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
            {idx === 0 ? '正在出题' : `正在出第 ${idx + 1} 题`}
            {run.pending > 0 && <span className="tabular font-mono text-xs">· 复核中 {run.pending}</span>}
          </span>
          <div className="flex flex-col gap-3.5">
            <div className="shim h-9 w-[86%] rounded-xl" />
            <div className="shim h-9 w-[58%] rounded-xl" />
          </div>
          {run.note && <span className="text-[13px] text-ink-3">{run.note}</span>}
        </div>
      )}

      {item && (
        <>
          <div key={idx} style={{ viewTransitionName: 'card' }} className="card-enter flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone="accent">{skillName(item.skill)}</Tag>
              <Tag>{FORMAT_LABEL[item.format]}</Tag>
              {run.fromMistakes && <Tag tone="bad">错题</Tag>}
              {item.verified === false && <Tag tone="warn">未复核</Tag>}
              {streak >= 3 && (
                <span key={isMilestone(streak) ? streak : 'streak'} className={isMilestone(streak) ? 'animate-pop' : ''}>
                  <Tag tone="warn">连对 {streak}</Tag>
                </span>
              )}
            </div>
            <p
              lang="es"
              className={cx(
                'font-display font-semibold tracking-[-0.01em] text-pretty',
                item.format === 'cloze' ? 'text-[clamp(19px,2.4vw,25px)] leading-[1.95] low:text-[20px] low:leading-[1.8]' : 'text-[clamp(23px,3.2vw,34px)] leading-[1.55] low:text-[26px] low:leading-[1.45]',
              )}
            >
              {sentence(item)}
            </p>
            {answered && item.trans && <p className="fade-up -mt-1 text-[15px] leading-relaxed text-ink-3">{item.trans}</p>}

            {item.format === 'fix' && !answered && (
              <div className={cx('flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 text-[15px] transition-opacity duration-(--dur-tap)', !sel && 'opacity-50')}>
                {sel ? (
                  <>
                    <span lang="es" className="rounded-md bg-accent-soft px-2 py-0.5 font-display font-semibold text-accent-strong">
                      {selectedFragment}
                    </span>
                    <span className="text-ink-3">改成</span>
                    <span className="font-display text-xl">
                      <GapInput
                        ref={fixRef}
                        id="fix-answer"
                        label="改成"
                        value={inputs[0] || ''}
                        onChange={(val) => setInput(0, val)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (!e.repeat) submitCurrent();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setSel(null);
                          }
                        }}
                        minCh={6}
                      />
                    </span>
                  </>
                ) : (
                  <span className="text-ink-3">点选错误的词</span>
                )}
              </div>
            )}

            {!answered && item.hint && (
              <div>
                {hint ? (
                  <span className="animate-fade inline-flex items-start gap-2 rounded-xl bg-warn-soft px-3.5 py-2.5 text-sm text-warn">
                    <IconBulb size={16} className="mt-0.5 shrink-0" />
                    {item.hint}
                  </span>
                ) : (
                  <button type="button" onClick={() => setHint(true)} className="press inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] font-semibold text-ink-3 hover:bg-surface-2 hover:text-ink">
                    <IconBulb size={15} /> 提示 <Kbd>H</Kbd>
                  </button>
                )}
              </div>
            )}
          </div>

          {item.format === 'choice' && (
            <div key={`o${idx}`} role="group" aria-label="选项" style={{ viewTransitionName: 'card-b' }} className="card-enter grid gap-2.5 sm:grid-cols-2">
              {options.map((opt, i) => {
                const isAnswer = !!answered && isRight(opt);
                const isPicked = !!answered && picked === opt;
                if (answered && !isAnswer && !isPicked) return null;
                const isSel = !answered && choice === opt;
                const note = isPicked && !isAnswer ? item.distractors?.[opt] : undefined;
                return (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={judge === 'pick' ? undefined : isSel || isPicked}
                    disabled={!!answered}
                    onClick={() => tap(opt)}
                    onKeyDown={(e) => optionKeys(e, { instant: judge === 'pick', selected: choice === opt, pick: () => tap(opt), confirm: submitCurrent })}
                    style={{ '--opt': `opt-${i}` } as CSSProperties}
                    className={cx(
                      'opt press flex min-h-[60px] cursor-pointer flex-col justify-center gap-1.5 rounded-[14px] border-[1.5px] px-4 py-3 text-left disabled:cursor-default tiny:min-h-[52px] tiny:py-2',
                      !answered && (isSel ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-accent'),
                      isAnswer && 'border-ok bg-ok-soft',
                      isPicked && !isAnswer && 'border-bad bg-bad-soft',
                    )}
                  >
                    <span className="flex items-center gap-3.5">
                      <span
                        className={cx(
                          'grid size-[26px] shrink-0 place-items-center rounded-[7px] font-mono text-[13px] font-semibold',
                          isAnswer ? 'bg-ok text-surface' : isPicked ? 'bg-bad text-surface' : isSel ? 'bg-accent text-surface' : 'bg-surface-2 text-ink-2',
                        )}
                      >
                        {isAnswer ? '✓' : isPicked ? '×' : i + 1}
                      </span>
                      <span lang="es" className={cx('flex-1 font-display text-xl font-semibold', isPicked && !isAnswer && 'line-through decoration-2')}>
                        {show(opt)}
                      </span>
                      {isAnswer && !isPicked && <span className="text-[13px] font-bold text-ok">正确答案</span>}
                      {isPicked && !isAnswer && <span className="text-[13px] font-bold text-bad">你的选择</span>}
                    </span>
                    {note && <span className="pl-10 text-[13.5px] leading-relaxed text-ink-2">{note}</span>}
                  </button>
                );
              })}
              {answered && options.some((o) => o !== picked && !isRight(o)) && (
                <span className="px-1 text-sm text-ink-3 sm:col-span-2">
                  其他选项{' '}
                  <span lang="es" className="font-display">
                    {options.filter((o) => o !== picked && !isRight(o)).map(show).join('、')}
                  </span>
                </span>
              )}
            </div>
          )}

          {!answered && (item.format !== 'choice' || judge !== 'pick') && (
            <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3">
              {item.format !== 'choice' && <AccentKeys className="mr-auto" />}
              <Button variant="accent" kbd="Enter" onClick={submitCurrent} disabled={item.format === 'choice' ? choice === null : item.format === 'fix' ? !sel || !(inputs[0] || '').trim() : false}>
                {item.format !== 'choice' ? '提交' : judge === 'confirm' ? '确认' : last ? '看结果' : '下一题'}
              </Button>
            </div>
          )}

          {answered && v && (
            <>
              <section ref={fb} aria-live="polite" style={{ viewTransitionName: 'fb' }} className="fade-up flex scroll-mt-24 scroll-mb-24 flex-col gap-4 border-t border-line pt-6 low:gap-3 low:pt-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <VerdictPill v={v} />
                  {item.sub && <Tag>{item.sub}</Tag>}
                  {item.format === 'fix' && v !== 'right' && v !== 'override' && (
                    <span lang="es" className="text-sm text-ink-3">
                      你改的：<span className="font-display font-semibold text-ink-2">{answered.answer[0]}</span> → <span className="font-display font-semibold text-ink-2">{answered.answer[1]}</span>
                    </span>
                  )}
                </div>
                {item.expl && <p className="text-base leading-[1.85] text-ink-2">{item.expl}</p>}
                {item.format === 'cloze' && item.gaps.some((g) => g.why) && (
                  <ol className="flex flex-col gap-2.5">
                    {item.gaps.map((g, i) => {
                      const c = answered.check.gaps[i];
                      return (
                        <li key={i} className="flex gap-3 text-[15px] leading-relaxed">
                          <span className={cx('tabular grid size-6 shrink-0 place-items-center rounded-full font-mono text-xs font-bold', c?.isCorrect ? 'bg-ok-soft text-ok' : c?.isFuzzy ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>{i + 1}</span>
                          <span className="text-ink-2">
                            <b lang="es" className="font-display font-semibold text-ink">
                              {show(g.answer)}
                            </b>
                            {g.base && <span className="text-ink-3"> ({g.base})</span>}
                            {g.why && <> · {g.why}</>}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
              <div className="fade-up">
                <Coach key={`coach-${idx}`} item={item} answer={answered.answer} check={answered.check} />
              </div>
              {/* 内容比一屏长时这一行贴着底边，下一题总在手边 */}
              <div className="fade-up bottom-0 z-10 -mt-2 flex flex-wrap items-center justify-end gap-2.5 bg-linear-to-t from-bg from-75% to-transparent pt-6 pb-3 sm:sticky short:static">
                <div className="mr-auto flex flex-wrap items-center gap-1">
                  <StarAi item={item} />
                  <FlagItem key={item.id} item={item} />
                </div>
                {(v === 'wrong' || v === 'accent') && (
                  <Button variant="secondary" kbd="Ctrl Enter" onClick={override}>
                    算我对
                  </Button>
                )}
                {v === 'override' && (
                  <Button variant="ghost" onClick={undoOverride}>
                    撤销改判
                  </Button>
                )}
                <Button variant="primary" kbd="Enter" onClick={next} className="max-sm:hidden short:hidden">
                  {last ? '看结果' : '下一题'}
                </Button>
              </div>
              {/* 手机上解析很长：下一题固定在屏幕底部，不用往下找 */}
              <div className="hidden h-14 max-sm:block short:block" />
              <div className="fixed inset-x-0 bottom-0 z-20 hidden border-t border-line bg-bg/92 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur-md max-sm:block short:block short:pt-2 short:pb-2">
                <Button variant="primary" onClick={next} className="w-full">
                  {last ? '看结果' : '下一题'}
                </Button>
              </div>
            </>
          )}

          {run.note && <p className="text-[13px] text-ink-3">{run.note}</p>}
        </>
      )}
    </QuizFrame>
  );
};
