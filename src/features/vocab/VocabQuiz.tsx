import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '../../app/hooks';
import { navigate, withTransition } from '../../app/router';
import { getActiveSession, getProgress, setActiveSession, setProgress, type VocabQ } from '../../app/session';
import { sfx, speak, stopSpeaking } from '../../app/feedback';
import { pickExample } from '../../lib/spanish/examples';
import { ExampleCard } from './ExampleCard';
import { store, vocabCardId } from '../../lib/db/store';
import type { CheckResult } from '../../lib/spanish/text';
import { judgeMeaning, judgeSpanish, nearSynonym } from '../../lib/spanish/judge';
import { describePos, displayPos, getVocabCategory, POS_LABELS } from '../../lib/spanish/vocab';
import { findOrBuildVerbObject } from '../../lib/spanish/verbs';
import type { Card as CardT, Session, Verdict } from '../../lib/db/types';
import { Button, Tag, cx } from '../../components/ui';
import { Reveal } from '../../components/motion';
import { IconSpeaker, IconChevronDown, IconCheck, IconX } from '../../components/icons';
import { Counter, isMilestone, isOverrideKey, AnswerLine, QuizFrame, QuizProgress, SpeakToggle, StageTop, judgeTransition, optionKeys, useLookPause, useQuizKeys, type AnswerInputHandle, type LineMode, type Seg, JudgedActions } from '../quiz/parts';
import { ConjugationTable } from '../verb/ConjugationTable';
import { PRONOUNS_DISPLAY } from '../../lib/spanish/verbs';

export const SessionGone = () => (
  <div className="grid min-h-dvh place-items-center p-6 text-center">
    <div className="flex flex-col items-center gap-4">
      <p className="text-ink-2">没有进行中的练习</p>
      <Button variant="primary" onClick={() => navigate('/', { replace: true })}>
        回到今日
      </Button>
    </div>
  </div>
);

interface Answered {
  verdict: Verdict;
  /** 第一次判定（改判后 verdict 变成 override，答题线的布局仍按第一次判定） */
  first: Verdict;
  check: CheckResult;
  user: string;
  before: CardT | undefined;
  /** 选择模式选了第几项 */
  picked?: number;
}

export const VocabQuiz = () => {
  const session = getActiveSession();
  const qs = (session?.kind === 'vocab' ? session.questions : []) as VocabQ[];
  // 中途退出或刷新过的：从没答的那题接着做
  const [saved] = useState(getProgress);
  const [idx, setIdx] = useState(saved?.verdicts.length ?? 0);
  const [value, setValue] = useState('');
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [verdicts, setVerdicts] = useState<Verdict[]>(saved?.verdicts ?? []);
  const [items, setItems] = useState<Session['items']>(saved?.items ?? []);
  const [streak, setStreak] = useState(saved?.streak ?? 0);
  const [best, setBest] = useState(saved?.best ?? 0);
  const [removed, setRemoved] = useState(false);
  /** 选中但还没判的选项（选择题判定不是“立即”时） */
  const [sel, setSel] = useState<number | null>(null);
  const judge = useSettings().choiceJudge;
  const [showTable, setShowTable] = useState(false);
  /** 写了近义词：提示换一个，这次不记 */
  const [tip, setTip] = useState('');
  /** 撤销“算我对” */
  const undo = useRef<(() => void) | null>(null);
  const look = useLookPause();
  /** 答这题之前连对几题（改判后接上） */
  const streakBefore = useRef(0);
  const startedAt = useRef(Date.now() - (saved?.ms ?? 0));
  const inputRef = useRef<AnswerInputHandle>(null);
  useEffect(() => {
    if (verdicts.length) setProgress({ verdicts, items, streak, best, ms: Date.now() - startedAt.current });
  }, [verdicts, items, streak, best]);

  const q = qs[idx];
  const verbObj = useMemo(() => {
    if (!q) return null;
    const isVerb = getVocabCategory(q.word.type) === 'verb' || /(^|[\s;/])(tr\.|intr\.|prnl\.|v\.)/.test(q.word.type) || !!q.word.conjugationNote;
    if (!isVerb) return null;
    const lists = store.libraries.map((l) => store.parsedLibrary(l).verbs);
    const own = store.parsedLibrary(store.libraries.find((l) => l.id === q.libId) || store.currentLibrary).verbs;
    return findOrBuildVerbObject(q.word.es, q.word.cn, q.word.conjugationNote, [own, ...lists]);
  }, [q]);

  const cnToEs = q?.dir === 'cn_to_es';
  const choice = q?.choice;
  const cardId = q ? vocabCardId(q.libId, q.word.entryId) : '';
  const inBook = (store.getCard(cardId)?.wrong || 0) > 0;
  // 例句按这次作答前的复习次数轮换：同一个词每次复习看到不同的句子（别的词库里同词同义的也算）
  const example = q ? pickExample(store.practiceExamples(q.libId, q.word), (answered ? answered.before : store.getCard(cardId))?.srs.reps ?? 0) : null;

  /** giveUp：不会，直接看答案，按答错记 */
  const submit = (giveUp = false) => {
    if (!session || !q || answered || (!giveUp && !value.trim())) return;
    const user = giveUp ? '' : value.trim();
    const before = store.getCard(cardId);
    const pool = cnToEs ? store.libraries.flatMap((l) => store.parsedLibrary(l).words) : [];
    const check: CheckResult = giveUp ? { isCorrect: false } : cnToEs ? judgeSpanish(user, q.word, before?.ok, pool) : judgeMeaning(user, q.word, before?.ok);
    if (cnToEs && !giveUp && !check.isCorrect && !check.isFuzzy && !check.msg) {
      const near = nearSynonym(user, q.word, pool);
      if (near) {
        setTip(`${user} 是近义词，答案以 ${[...q.word.es][0]} 开头`);
        setValue('');
        return;
      }
    }
    const verdict: Verdict = check.isCorrect ? 'right' : check.isFuzzy ? 'accent' : 'wrong';
    look.start(verdict);
    store.recordVocab(q.libId, q.word, verdict, user);
    const item = {
      prompt: cnToEs ? q.word.cn : q.word.es,
      answer: cnToEs ? q.word.es : q.word.cn,
      user,
      verdict,
      tag: POS_LABELS[getVocabCategory(q.word.type)],
      note: displayPos(q.word.type),
      ref: cardId,
    };
    // 判定转场：答错时正确答案换上答题线，写的字退到线下
    judgeTransition(() => {
      setAnswered({ verdict, first: verdict, check, user, before });
      setVerdicts((v) => [...v, verdict]);
      setItems((list) => [...list, item]);
      setShowTable(false);
      setTip('');
    }, verdict === 'wrong' || (!cnToEs && verdict === 'accent'));
    streakBefore.current = streak;
    const s = verdict === 'right' ? streak + 1 : 0;
    setStreak(s);
    setBest((b) => Math.max(b, s));
    if (verdict === 'right') sfx.right();
    else if (verdict === 'accent') sfx.almost();
    else sfx.wrong();
    // 像百词斩一样：答对不读；答错（含只错重音）读一遍单词，再读例句
    if (verdict !== 'right') setTimeout(() => speak([q.word.es, example?.ex.es || '']), 120);
  };

  const pick = (k: number) => {
    if (!session || !q || !choice || answered || k < 0 || k >= choice.options.length) return;
    const user = choice.options[k];
    const verdict: Verdict = k === choice.answer ? 'right' : 'wrong';
    const before = store.getCard(cardId);
    store.recordVocab(q.libId, q.word, verdict, user);
    const item = {
      prompt: cnToEs ? q.word.cn : q.word.es,
      answer: cnToEs ? q.word.es : q.word.cn,
      user,
      verdict,
      tag: POS_LABELS[getVocabCategory(q.word.type)],
      note: displayPos(q.word.type),
      ref: cardId,
    };
    const list = [...items, item];
    const vs = [...verdicts, verdict];
    const s = verdict === 'right' ? streak + 1 : 0;
    setItems(list);
    setVerdicts(vs);
    setShowTable(false);
    setStreak(s);
    setBest((b) => Math.max(b, s));
    if (judge === 'end') return advance(list, vs, Math.max(best, s));
    look.start(verdict);
    setAnswered({ verdict, first: verdict, check: { isCorrect: verdict === 'right' }, user, before, picked: k });
    if (verdict === 'right') sfx.right();
    else sfx.wrong();
    if (verdict !== 'right') setTimeout(() => speak([q.word.es, example?.ex.es || '']), 120);
  };

  const tap = (k: number) => {
    if (!choice || answered || k < 0 || k >= choice.options.length) return;
    if (judge === 'pick') pick(k);
    else setSel(k);
  };
  const confirm = () => sel !== null && pick(sel);

  const setVerdict = (v: Verdict) => {
    setAnswered((a) => a && { ...a, verdict: v });
    setVerdicts((list) => [...list.slice(0, -1), v]);
    setItems((list) => [...list.slice(0, -1), { ...list[list.length - 1], verdict: v }]);
    const s = v === 'override' ? streakBefore.current + 1 : 0;
    setStreak(s);
    setBest((b) => Math.max(b, s));
  };
  const canOverride = !!answered && !choice && !!answered.user && (answered.verdict === 'wrong' || answered.verdict === 'accent');
  /** 算我对：这次改成答对，写法记下来，以后这样写直接算对 */
  const override = () => {
    if (!q || !answered || !canOverride) return;
    undo.current = store.overrideVocab(q.libId, q.word, answered.before, answered.user);
    setVerdict('override');
    sfx.right();
  };
  const undoOverride = () => {
    if (!answered || answered.verdict !== 'override') return;
    undo.current?.();
    undo.current = null;
    setVerdict(answered.first);
  };

  const finish = (finalItems: Session['items'], finalVerdicts: Verdict[], bestStreak: number) => {
    if (!session) return;
    const right = finalVerdicts.filter((v) => v === 'right' || v === 'override').length;
    const rec: Session = {
      id: session.id,
      t: Date.now(),
      kind: 'vocab',
      title: session.title,
      subtitle: session.subtitle,
      total: finalVerdicts.length,
      right,
      accent: finalVerdicts.filter((v) => v === 'accent').length,
      durationMs: Date.now() - startedAt.current,
      bestStreak,
      items: finalItems,
      compareKey: session.compareKey,
    };
    store.addSession(rec);
    sfx.done();
    // 会话在新页面提交时才清掉：转场拍到的旧画面仍是答题页，进度条才能变成结果环
    navigate(`/result/${rec.id}`, { replace: true, onCommit: () => setActiveSession(null) });
  };

  const advance = (list: Session['items'], vs: Verdict[], bestStreak: number) => {
    stopSpeaking();
    if (idx >= qs.length - 1) return finish(list, vs, bestStreak);
    // 换题：只有题卡滑动（答完的向左离开，下一张从右进来），输入框留在原地
    withTransition(() => {
      setIdx(idx + 1);
      setValue('');
      setAnswered(null);
      setRemoved(false);
      setSel(null);
      setTip('');
    }, 'card');
    undo.current = null;
  };
  const next = () => answered && look.over() && advance(items, verdicts, best);
  // 上次停在最后一题答完、还没看结果
  useEffect(() => {
    if (session && qs.length && idx >= qs.length) finish(items, verdicts, best);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeFromBook = () => {
    if (!inBook || removed) return;
    store.removeFromBook(cardId);
    setRemoved(true);
  };

  useQuizKeys({
    enter: () => (answered ? next() : choice ? confirm() : submit()),
    override,
    del: removeFromBook,
    digit: (n) => tap(n - 1),
  });

  if (!session || !q) return <SessionGone />;

  const segs: Seg[] = qs.map((x, i) => (verdicts[i] && judge === 'end' && x.choice ? 'done' : verdicts[i]) || (i === idx ? 'current' : 'todo'));
  const v = answered?.verdict;
  const mode: LineMode | null = answered ? (answered.first === 'wrong' ? 'wrong' : answered.first === 'accent' ? 'accent' : 'right') : null;
  const label2 = !v ? '' : v === 'right' ? (q.isNew ? '正确 · 新词' : '正确') : v === 'override' ? '已改判为正确' : v === 'accent' ? (cnToEs ? '只差重音' : '意思接近') : '错误';
  const note = !answered
    ? null
    : v === 'accent'
      ? cnToEs
        ? '计为错误'
        : '需完整释义 · 计为错误'
      : v === 'right'
        ? answered.check.msg || (!cnToEs && answered.user !== q.word.cn ? q.word.cn : null)
        : v === 'wrong'
          ? answered.check.msg
          : null;

  return (
    <QuizFrame
      stage
      title={session.title}
      subtitle={session.subtitle}
      exitTo={session.home}
      keep
      answered={verdicts.length}
      progress={<QuizProgress segs={segs} done={verdicts.length} total={qs.length} />}
      position={<Counter current={idx + 1} total={qs.length} />}
      aside={<SpeakToggle />}
    >
      <StageTop>
        <div key={idx} style={{ viewTransitionName: 'card' }} className="card-enter flex flex-col items-center gap-3.5 text-center low:gap-2.5 short:gap-2">
          <div className="flex flex-wrap justify-center gap-2">
            {q.word.type !== 'other' && <Tag mono>{displayPos(q.word.type)}</Tag>}
            {q.word.type !== 'other' && <Tag>{describePos(q.word.type)}</Tag>}
            {q.isNew && <Tag tone="accent">新词</Tag>}
            {/* 按作答前的状态显示：答错后不在题目上临时加标签，题目不会在判定时晃动 */}
            {(answered ? (answered.before?.wrong || 0) > 0 : inBook) && !removed && <Tag tone="bad">错题本</Tag>}
            {streak >= 3 && !(choice && judge === 'end') && (
              <span key={isMilestone(streak) ? streak : 'streak'} className={isMilestone(streak) ? 'animate-pop' : ''}>
                <Tag tone="warn">连对 {streak}</Tag>
              </span>
            )}
          </div>
          {cnToEs ? (
            <h1 className="text-[clamp(44px,8vw,84px)] low:text-[54px] short:text-[36px] leading-[1.12] font-black tracking-[0.02em] text-balance">{q.word.cn}</h1>
          ) : (
            <div className="flex items-center gap-3">
              <h1 lang="es" className="font-display text-[clamp(44px,8vw,80px)] low:text-[54px] short:text-[36px] leading-[1.08] font-bold tracking-[-0.03em]">
                {q.word.es}
              </h1>
              <button type="button" aria-label={`朗读 ${q.word.es}`} onClick={() => speak(q.word.es, true)} className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2">
                <IconSpeaker />
              </button>
            </div>
          )}
        </div>
      </StageTop>

      {choice ? (
        <div role="radiogroup" aria-label="选项" className="grid w-full max-w-[680px] grid-cols-1 gap-3 sm:grid-cols-2 tiny:gap-2">
          {choice.options.map((o, k) => {
            const isAns = k === choice.answer;
            const mine = answered ? answered.picked === k : sel === k;
            const tone = !answered ? (mine ? 'sel' : 'idle') : isAns ? 'right' : mine ? 'wrong' : 'dim';
            return (
              <button
                key={`${idx}-${k}`}
                type="button"
                role="radio"
                aria-checked={mine}
                disabled={!!answered}
                onClick={() => tap(k)}
                onKeyDown={(e) => optionKeys(e, { instant: judge === 'pick', selected: sel === k, pick: () => tap(k), confirm })}
                className={cx(
                  'press flex min-h-[72px] items-center gap-4 rounded-2xl border-[1.5px] px-5 py-3 text-left tiny:min-h-14 tiny:py-2',
                  tone === 'idle' && 'cursor-pointer border-line bg-surface hover:border-line-strong',
                  tone === 'sel' && 'cursor-pointer border-accent bg-accent-soft',
                  tone === 'right' && 'border-ok bg-ok-soft text-ok',
                  tone === 'wrong' && 'border-bad bg-bad-soft text-bad',
                  tone === 'dim' && 'border-line bg-surface opacity-45',
                )}
              >
                <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg font-mono text-[13px] font-semibold', tone === 'right' ? 'bg-ok text-white' : tone === 'wrong' ? 'bg-bad text-white' : tone === 'sel' ? 'bg-accent text-white' : 'bg-surface-2 text-ink-2')}>{k + 1}</span>
                <span lang={cnToEs ? 'es' : undefined} className={cx('min-w-0 flex-1 text-[20px] leading-snug font-bold', cnToEs && 'font-display', tone === 'idle' || tone === 'sel' || tone === 'dim' ? 'text-ink' : '')}>
                  {o}
                </span>
                {tone === 'right' && <IconCheck size={20} aria-label="正确答案" />}
                {tone === 'wrong' && <IconX size={18} aria-label="你选的" />}
              </button>
            );
          })}
        </div>
      ) : (
      <AnswerLine
        ref={inputRef}
        id="answer"
        label={cnToEs ? '写出西语' : '写出中文意思'}
        vtKey={idx}
        spanish={cnToEs}
        value={value}
        onChange={setValue}
        onSubmit={() => submit()}
        onGiveUp={() => submit(true)}
        tip={tip}
        mode={mode}
        verdict={v || null}
        correct={cnToEs ? q.word.es : q.word.cn}
        user={answered?.user || ''}
        label2={label2}
        note={note}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (isOverrideKey(e)) {
            e.preventDefault();
            override();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat) answered ? next() : submit();
          } else if (e.key === 'Delete' && answered && inBook) {
            e.preventDefault();
            removeFromBook();
          }
        }}
      />
      )}

      {choice && !answered && judge !== 'pick' && (
        <div className="flex justify-center pt-6">
          <Button variant="primary" kbd="Enter" onClick={confirm} disabled={sel === null}>
            {judge === 'confirm' ? '确认' : idx >= qs.length - 1 ? '看结果' : '下一题'}
          </Button>
        </div>
      )}

      {answered && v && (
        <div style={{ viewTransitionName: 'fb' }} className="fade-up flex w-full max-w-[680px] flex-col items-center gap-5 pt-5 low:gap-4 low:pt-3 tiny:gap-3 tiny:pt-3">
          {choice && (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
              <Tag tone={v === 'right' ? 'ok' : 'bad'}>{v === 'right' ? (q.isNew ? '正确 · 新词' : '正确') : '错误'}</Tag>
              {/* 选项里省掉了括号注释，答完给全文 */}
              {!cnToEs && choice.options[choice.answer] !== q.word.cn && <span className="text-sm text-ink-2">{q.word.cn}</span>}
            </div>
          )}
          {/* “下一题”排在最前：答对答错都在同一个位置，连点不会误触别的 */}
          <JudgedActions
            next={
              <Button variant="primary" kbd="Enter" onClick={next}>
                {idx >= qs.length - 1 ? '看结果' : '下一题'}
              </Button>
            }
          >
            <Button variant="ghost" onClick={() => speak(q.word.es, true)}>
              <IconSpeaker size={16} /> 朗读
            </Button>
            {canOverride && (
              <Button variant="ghost" kbd="Ctrl Enter" onClick={override}>
                算我对
              </Button>
            )}
            {v === 'override' && (
              <Button variant="ghost" onClick={undoOverride}>
                撤销改判
              </Button>
            )}
            {(inBook || removed) && (
              <Button variant="ghost" kbd="Del" onClick={removeFromBook} disabled={removed}>
                {removed ? '已移出错题本' : '移出错题本'}
              </Button>
            )}
          </JudgedActions>
          {example && <ExampleCard ex={example.ex} />}
          {verbObj && verbObj.indicative.length >= 6 && (
            <div className="flex w-full flex-col gap-3 border-t border-line pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] text-ink-3">陈述式现在时{verbObj.derived === 'rule' && ' · 规则变位'}</span>
                {!verbObj.derived && (
                  <button type="button" onClick={() => setShowTable((x) => !x)} aria-expanded={showTable} className="press flex min-h-9 cursor-pointer items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-ink-2 hover:bg-surface-2">
                    {showTable ? '收起变位表' : '完整变位表'}
                    <IconChevronDown size={15} className="chev" />
                  </button>
                )}
              </div>
              <div>
                <Reveal open={showTable}>
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <ConjugationTable verbObj={verbObj} />
                  </div>
                </Reveal>
                <Reveal open={!showTable}>
                  <div lang="es" className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[15px] sm:grid-cols-3">
                    {verbObj.indicative.slice(0, 6).map((f, i) => (
                      <span key={i} className="min-w-0 truncate">
                        <span className="text-ink-3">{PRONOUNS_DISPLAY[i].split(' ')[0]}</span> <b className="font-semibold">{f}</b>
                      </span>
                    ))}
                  </div>
                </Reveal>
              </div>
            </div>
          )}
        </div>
      )}
    </QuizFrame>
  );
};
