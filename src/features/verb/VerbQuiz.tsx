import { useEffect, useRef, useState } from 'react';
import { navigate, withTransition } from '../../app/router';
import { getActiveSession, getProgress, setActiveSession, setProgress, type VerbQ } from '../../app/session';
import { sfx, speak } from '../../app/feedback';
import { store, verbCardId } from '../../lib/db/store';
import { alternatives, diagnoseVerbAnswer, tenseById, STEM_CHANGE_FAMILIES, type Diagnosis } from '../../lib/spanish/verbs';
import type { Card as CardT, Session, Verdict } from '../../lib/db/types';
import { Button, Tag, cx } from '../../components/ui';
import { IconSpeaker } from '../../components/icons';
import { Counter, isMilestone, isOverrideKey, AnswerLine, QuizFrame, QuizProgress, SpeakToggle, StageTop, judgeTransition, useLookPause, useQuizKeys, verdictStyle, type LineMode, type Seg, JudgedActions } from '../quiz/parts';
import { ConjugationTable } from './ConjugationTable';
import { TenseAxis } from './TenseAxis';
import { SessionGone } from '../vocab/VocabQuiz';

interface Answered {
  verdict: Verdict;
  first: Verdict;
  diag: Diagnosis;
  user: string;
  before: CardT | undefined;
  /** 时间轴：写了另一种也说得通的时态 */
  also?: boolean;
}

export const VerbQuiz = () => {
  const session = getActiveSession();
  const qs = (session?.kind === 'verb' ? session.questions : []) as VerbQ[];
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
  /** 撤销“算我对” */
  const undo = useRef<(() => void) | null>(null);
  const look = useLookPause();
  /** 答这题之前连对几题（改判后接上） */
  const streakBefore = useRef(0);
  const startedAt = useRef(Date.now() - (saved?.ms ?? 0));
  useEffect(() => {
    if (verdicts.length) setProgress({ verdicts, items, streak, best, ms: Date.now() - startedAt.current });
  }, [verdicts, items, streak, best]);

  const q = qs[idx];
  const tense = q ? tenseById(q.typeId)! : null;
  const cardId = q ? verbCardId(q.libId, q.verbObj.verb, q.typeId, q.pIndex) : '';
  const inBook = (store.getCard(cardId)?.wrong || 0) > 0;
  /** 时间轴的题：一句话里填空 */
  const ax = q?.axis;
  const spoken = () => {
    const form = alternatives(q!.correct)[0] || q!.correct;
    return ax ? `${ax.pre} ${form} ${ax.post}` : form;
  };

  /** giveUp：不会，直接看答案，按答错记 */
  const submit = (giveUp = false) => {
    if (!q || !tense || answered || (!giveUp && !value.trim())) return;
    const user = giveUp ? '' : value.trim();
    const like = { typeId: q.typeId, pIndex: q.pIndex, verbObj: q.verbObj };
    const first = diagnoseVerbAnswer(user, { ...like, correct: q.correct });
    const also = !first.isCorrect && !!ax?.accept && diagnoseVerbAnswer(user, { ...like, correct: ax.accept }).isCorrect;
    const diag: Diagnosis = also ? { isCorrect: true } : first;
    const verdict: Verdict = diag.isCorrect ? 'right' : diag.isFuzzy ? 'accent' : 'wrong';
    const before = store.getCard(cardId);
    look.start(verdict);
    store.recordVerb(q.libId, q.verbObj.verb, q.typeId, q.pIndex, verdict, user);
    const item = { prompt: ax ? `${ax.pre} ___ ${ax.post}（${q.verbObj.verb}）` : `${q.verbObj.verb} · ${tense.fullLabel}${q.pronoun ? ` · ${q.pronoun}` : ''}`, answer: q.correct, user, verdict, tag: tense.label, note: diag.msg, ref: cardId };
    judgeTransition(() => {
      setAnswered({ verdict, first: verdict, diag, user, before, also });
      setVerdicts((v) => [...v, verdict]);
      setItems((list) => [...list, item]);
    }, verdict === 'wrong');
    streakBefore.current = streak;
    const s = verdict === 'right' ? streak + 1 : 0;
    setStreak(s);
    setBest((b) => Math.max(b, s));
    if (verdict === 'right') sfx.right();
    else if (verdict === 'accent') sfx.almost();
    else sfx.wrong();
    setTimeout(() => speak(spoken()), 120);
  };

  const setVerdict = (v: Verdict) => {
    setAnswered((a) => a && { ...a, verdict: v });
    setVerdicts((list) => [...list.slice(0, -1), v]);
    setItems((list) => [...list.slice(0, -1), { ...list[list.length - 1], verdict: v }]);
    const s = v === 'override' ? streakBefore.current + 1 : 0;
    setStreak(s);
    setBest((b) => Math.max(b, s));
  };
  const canOverride = !!answered && !!answered.user && (answered.verdict === 'wrong' || answered.verdict === 'accent');
  const override = () => {
    if (!answered || !canOverride) return;
    undo.current = store.overrideVerb(cardId, answered.before);
    setVerdict('override');
    sfx.right();
  };
  const undoOverride = () => {
    if (!answered || answered.verdict !== 'override') return;
    undo.current?.();
    undo.current = null;
    setVerdict(answered.first);
  };

  const finish = () => {
    if (!session) return;
    const rec: Session = {
      id: session.id,
      t: Date.now(),
      kind: 'verb',
      title: session.title,
      subtitle: session.subtitle,
      total: verdicts.length,
      right: verdicts.filter((v) => v === 'right' || v === 'override').length,
      accent: verdicts.filter((v) => v === 'accent').length,
      durationMs: Date.now() - startedAt.current,
      bestStreak: best,
      items,
      compareKey: session.compareKey,
    };
    store.addSession(rec);
    sfx.done();
    // 会话在新页面提交时才清掉：转场拍到的旧画面仍是答题页，进度条才能变成结果环
    navigate(`/result/${rec.id}`, { replace: true, onCommit: () => setActiveSession(null) });
  };
  const next = () => {
    if (!session || !answered || !look.over()) return;
    if (idx >= qs.length - 1) return finish();
    withTransition(() => {
      setIdx(idx + 1);
      setValue('');
      setAnswered(null);
      setRemoved(false);
    }, 'card');
    undo.current = null;
  };
  // 上次停在最后一题答完、还没看结果
  useEffect(() => {
    if (session && qs.length && idx >= qs.length) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeFromBook = () => {
    if (!inBook || removed) return;
    store.removeFromBook(cardId);
    setRemoved(true);
  };

  useQuizKeys({ enter: () => (answered ? next() : submit()), override, del: removeFromBook });

  if (!session || !q || !tense) return <SessionGone />;

  const segs: Seg[] = qs.map((_, i) => verdicts[i] || (i === idx ? 'current' : 'todo'));
  const v = answered?.verdict;
  const vs = v ? verdictStyle(v) : null;
  const mode: LineMode | null = answered ? (answered.first === 'wrong' ? 'wrong' : answered.first === 'accent' ? 'accent' : 'right') : null;
  const stem = answered?.diag.kind === 'stem' ? answered.diag.stemChange! : null;
  const family = stem ? (STEM_CHANGE_FAMILIES[stem] || []).filter((x) => x !== q.verbObj.verb).slice(0, 4) : [];
  const diagTitle = { accent: '重音', stem: '词根变音', person: '人称', tense: '时态', regular: '不规则', pronoun: '代词' } as const;
  const label2 = !v ? '' : v === 'right' ? '正确' : v === 'override' ? '已改判为正确' : v === 'accent' ? '只差重音' : '错误';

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
        <div key={idx} style={{ viewTransitionName: 'card' }} className={cx('card-enter flex flex-col items-center gap-3.5 text-center low:gap-2 short:gap-2', ax && 'pt-4 low:pt-0')}>
          <div className="flex flex-wrap justify-center gap-2">
            {/* 时间轴考的就是用哪个时态，答完才说 */}
            {(!ax || answered) && <Tag tone="accent">{tense.fullLabel}</Tag>}
            {/* 按作答前的状态显示：答错后不在题目上临时加标签，题目不会在判定时晃动 */}
            {(answered ? (answered.before?.wrong || 0) > 0 : inBook) && !removed && <Tag tone="bad">错题本</Tag>}
            {streak >= 3 && (
              <span key={isMilestone(streak) ? streak : 'streak'} className={isMilestone(streak) ? 'animate-pop' : ''}>
                <Tag tone="warn">连对 {streak}</Tag>
              </span>
            )}
          </div>
          {ax ? (
            <>
              <span className="flex flex-wrap items-baseline justify-center gap-x-2.5 text-lg">
                <span lang="es" className="font-display font-semibold text-ink-3">{q.pronoun}</span>
                <b lang="es" className="font-display text-2xl">{q.verbObj.verb}</b>
                <span className="text-base text-ink-3">{q.verbObj.meaning}</span>
              </span>
              <p lang="es" className="max-w-[760px] font-display text-[clamp(24px,4vw,36px)] low:text-[28px] short:text-[22px] leading-snug font-semibold tracking-[-0.01em] text-balance">
                {ax.pre} <span className={cx('inline-block border-b-[3px] text-center', answered ? 'border-transparent text-accent-strong' : 'min-w-[3.2em] border-ink-3')}>{answered ? alternatives(q.correct)[0] : '\u00a0'}</span> {ax.post}
              </p>
            </>
          ) : (
          <>
          <div className="flex flex-wrap items-baseline justify-center gap-x-4 gap-y-1">
            {q.pronoun && <span className="font-display text-[clamp(24px,4vw,36px)] low:text-[26px] short:text-[24px] font-semibold text-ink-3">{q.pronoun}</span>}
            <span lang="es" className="font-display text-[clamp(48px,8vw,76px)] low:text-[50px] short:text-[36px] leading-none font-bold tracking-[-0.03em]">
              {q.verbObj.verb}
            </span>
          </div>
          <span className="text-base text-ink-3">{q.verbObj.meaning}</span>
          </>
          )}
        </div>
      </StageTop>

      <AnswerLine
        id="verb-answer"
        label={ax ? `填空：${ax.pre} … ${ax.post}` : tense.nonFinite ? `写出${tense.fullLabel.split(' ')[0]}` : `写出 ${q.pronoun} 的变位`}
        vtKey={idx}
        spanish
        value={value}
        onChange={setValue}
        onSubmit={() => submit()}
        onGiveUp={() => submit(true)}
        mode={mode}
        verdict={v || null}
        correct={q.correct}
        user={answered?.user || ''}
        label2={label2}
        note={v === 'accent' ? '计为错误' : answered?.also ? <>也可以，更常用 <b lang="es" className="font-display text-ink">{alternatives(q.correct)[0]}</b></> : null}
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

      {answered && v && vs && (
        <div style={{ viewTransitionName: 'fb' }} className="fade-up flex w-full flex-col items-center gap-5 pt-5 low:gap-4 low:pt-3">
          {/* “下一题”排在最前：答对答错都在同一个位置，连点不会误触别的 */}
          <JudgedActions
            next={
              <Button variant="primary" kbd="Enter" onClick={next}>
                {idx >= qs.length - 1 ? '看结果' : '下一题'}
              </Button>
            }
          >
            <Button variant="ghost" onClick={() => speak(spoken(), true)}>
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
          {answered.diag.kind && v !== 'override' && (
            <div className={cx('flex w-full max-w-[680px] flex-col gap-1.5 rounded-2xl px-5 py-4', vs.bg)}>
              <span className={cx('text-[13px] font-bold', vs.fg)}>
                诊断 · {diagTitle[answered.diag.kind]}
                {stem && ` ${stem}`}
              </span>
              <p className="text-[15px] leading-relaxed text-ink-2">
                {stem ? (
                  <>
                    <span lang="es">{q.verbObj.verb}</span> → <b lang="es">{q.correct}</b>
                  </>
                ) : (
                  answered.diag.msg
                )}
              </p>
              {family.length > 0 && (
                <span className="text-[13px] text-ink-3">
                  同类 <span lang="es">{family.join(', ')}</span>
                </span>
              )}
            </div>
          )}
          {ax ? (
            <section aria-label="时间轴" className="flex w-full max-w-[960px] min-w-0 flex-col gap-5 rounded-[20px] border border-line bg-surface p-4 sm:p-6">
              <h2 className="text-base font-bold">{ax.zh}</h2>
              <TenseAxis verb={q.verbObj} p={q.pIndex} base={ax.base} stop={ax.stop} mood={ax.mood} />
            </section>
          ) : (
          <section aria-label={`${q.verbObj.verb} 变位表`} className="flex w-full max-w-[960px] min-w-0 flex-col gap-3 rounded-[20px] border border-line bg-surface p-5 sm:p-6">
            <h2 className="text-base font-bold">
              <span lang="es">{q.verbObj.verb}</span> 变位表
            </h2>
            <ConjugationTable verbObj={q.verbObj} highlight={{ typeId: q.typeId, pIndex: q.pIndex }} />
          </section>
          )}
        </div>
      )}
    </QuizFrame>
  );
};
