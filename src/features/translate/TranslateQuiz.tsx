// 句子翻译 · 作答：原句 → 写译文 → AI 批改（分数、在你的译文上标出改动、要点 ✓ / ✗、其他错误、参考译文、点评）→ 下一句。
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { navigate, withTransition } from '../../app/router';
import { Button, Notice, Tag, cx } from '../../components/ui';
import { AccentInput } from '../../lib/spanish/accent';
import { store } from '../../lib/db/store';
import { DIR_LABEL, PASS, passes, type TransItem } from '../../lib/translate/model';
import { diffTokens } from '../../lib/translate/diff';
import { setLookupBlocked } from '../dict/LookupLayer';
import { AccentKeys, Hint, QuizFrame, QuizProgress, Counter, judgeTransition, useQuizKeys, type Seg } from '../quiz/parts';
import { SourceLine } from '../read/parts';
import { finishTrans, flagTrans, gotoTrans, gradeTrans, loadTrans, overrideTrans, revealTrans, selfGrade, setTransAnimator, setTransAnswer, skipTrans, startTranslate, useTrans, type TRunItem } from './run';
import { courseTitle } from '../../lib/translate/course';
import { StarSaved } from '../mistakes/Star';
import { makeSavedTrans, transSavedId } from '../mistakes/saved';

export const scoreTone = (s: number) => (s >= PASS ? 'text-ok' : s >= 5 ? 'text-warn' : 'text-bad');

/** 你的译文 → 改正后：删掉的划线标红，补上 / 改成的标绿 */
export const DiffLine = ({ from, to, zh }: { from: string; to: string; zh: boolean }) => {
  const parts = diffTokens(from, to, zh);
  if (!parts.some((p) => p.t !== 'same')) return <span>{to}</span>;
  return (
    <span>
      {parts.map((p, i) =>
        p.t === 'same' ? (
          <span key={i}>{p.s}</span>
        ) : p.t === 'del' ? (
          <del key={i} className="rounded-[3px] bg-bad-soft px-0.5 text-bad decoration-bad/70">
            {p.s}
          </del>
        ) : (
          <ins key={i} className="rounded-[3px] bg-ok-soft px-0.5 text-ok no-underline">
            {p.s}
          </ins>
        ),
      )}
    </span>
  );
};

const REF_LABEL = { book: '课本译文', teacher: '老师给的译文', ai: '参考译文' } as const;

const Mark = ({ ok }: { ok: boolean }) => (
  <span aria-label={ok ? '做到' : '没做到'} className={cx('grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-black', ok ? 'bg-ok-soft text-ok' : 'bg-bad-soft text-bad')}>
    {ok ? '✓' : '✗'}
  </span>
);

/** 批改结果（作答页和成绩页共用） */
export const Feedback = ({ it, compact, vtName }: { it: TransItem; compact?: boolean; vtName?: string }) => {
  const g = it.grade;
  const zhTarget = it.s.dir === 'es-zh';
  const c = it.s.course;
  return (
    <div className="flex flex-col gap-4">
      {g ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-ink-3">{g.self ? '你的译文 · 对照课本' : '你的译文'}</span>
          <p lang={zhTarget ? 'zh-CN' : 'es'} style={vtName ? { viewTransitionName: vtName } : undefined} className={cx('w-fit max-w-full leading-relaxed', zhTarget ? 'text-[17px]' : 'font-display text-[18px]')}>
            {g.self && !it.answer.trim() ? <span className="text-ink-3">没写</span> : <DiffLine from={it.answer} to={g.corrected} zh={zhTarget} />}
          </p>
        </div>
      ) : (
        <span className="text-sm text-ink-3">已跳过</span>
      )}
      <ul className="flex flex-col gap-2" aria-label="要点">
        {it.s.points.map((p, i) => (
          <li key={i} className="flex items-start gap-2.5 text-sm">
            {g ? <Mark ok={g.points[i]?.ok} /> : <span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] text-ink-3">{i + 1}</span>}
            <span className="flex flex-col gap-0.5">
              <span lang="es" className="font-semibold">
                {p.k}
              </span>
              {g?.points[i]?.note && !compact && <span className="text-ink-2">{g.points[i].note}</span>}
            </span>
          </li>
        ))}
      </ul>
      {g && g.errors.length > 0 && (
        <ul className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm" aria-label="其他错误">
          {g.errors.map((e, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-bad line-through decoration-bad/60">{e.wrong || '（漏译）'}</span>
              <span className="text-ink-3">→</span>
              <span className="font-semibold text-ok">{e.right || '（删除）'}</span>
              {e.why && <span className="text-ink-2">· {e.why}</span>}
            </li>
          ))}
        </ul>
      )}
      {g?.variants && g.variants.length > 0 && (
        <ul className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm" aria-label="和课本不同">
          {g.variants.map((v, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-xs font-semibold text-warn">和课本不同</span>
              <span lang="es">{v.yours}</span>
              <span className="text-ink-3">也对；课本用</span>
              <span lang="es" className="font-semibold">
                {v.book}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 rounded-xl bg-surface-2/60 px-4 py-3">
        <span className="text-xs font-semibold text-ink-3">{c ? REF_LABEL[c.from] : '参考译文'}</span>
        <p lang={zhTarget ? 'zh-CN' : 'es'} className={cx('leading-relaxed', zhTarget ? 'text-[16px]' : 'font-display text-[17px]')}>
          {it.s.ref}
        </p>
        {it.s.alt && (
          <p lang={zhTarget ? 'zh-CN' : 'es'} className={cx('leading-relaxed text-ink-2', zhTarget ? 'text-[15px]' : 'font-display text-[16px]')}>
            <span className="mr-1.5 text-xs font-semibold text-ink-3">{c ? '也对' : '另译'}</span>
            {it.s.alt}
          </p>
        )}
      </div>
      {g?.comment && <p className="text-[15px] leading-relaxed text-ink-2">{g.comment}</p>}
    </div>
  );
};

const segOf = (x: TRunItem, current: boolean): Seg => (current ? 'current' : x.state === 'graded' ? (x.grade!.score >= PASS ? 'right' : 'wrong') : x.state === 'skipped' ? 'wrong' : 'todo');

export const TranslateQuiz = () => {
  const r = useTrans();
  const [showHints, setShowHints] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const accent = useRef(new AccentInput(() => store.settings.accentDoubleTap));
  useEffect(() => {
    void loadTrans().then((x) => {
      if (!x) navigate('/translate', { replace: true });
    });
    // 批改回来：判定转场（题目不动，你写的那段文字移到批改区那一行）；第一句出好：换题转场（骨架换成真内容）
    setTransAnimator((update, kind) => (kind === 'grade' ? judgeTransition(update, false) : withTransition(update, 'card')));
    return () => {
      setLookupBlocked(false);
      setTransAnimator(null);
    };
  }, []);
  const i = r ? Math.min(r.current, Math.max(0, r.items.length - 1)) : 0;
  const it = r?.items[i];
  const answering = !!it && (it.state === 'todo' || it.state === 'grading' || it.state === 'error');
  useEffect(() => {
    setLookupBlocked(answering);
    setShowHints(false);
    if (it?.state === 'todo') setTimeout(() => box.current?.focus({ preventScroll: true }), 120);
  }, [i, answering]); // eslint-disable-line react-hooks/exhaustive-deps

  const revealing = it?.state === 'reveal';
  const self = r?.course?.grade === 'self';
  const last = !!r && i === r.items.length - 1 && r.gen !== 'generating';
  const next = async () => {
    if (!r || !it || answering || revealing) return;
    if (!last) return withTransition(() => gotoTrans(i + 1), 'card');
    const id = await finishTrans();
    navigate(id ? `/result/${id}` : '/translate', { replace: true });
  };
  /** 自己对照：判完直接下一句，不用再按一次 */
  const judgeSelf = async (ok: boolean) => {
    selfGrade(i, ok);
    if (!last) return withTransition(() => gotoTrans(i + 1), 'card');
    const id = await finishTrans();
    navigate(id ? `/result/${id}` : '/translate', { replace: true });
  };
  useQuizKeys({
    enter: () => void next(),
    digit: (n) => {
      if (revealing && (n === 1 || n === 2)) void judgeSelf(n === 2);
    },
  });
  const submit = () => (self ? revealTrans(i) : void gradeTrans(i));

  if (!r) return null;
  const doneN = r.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length;
  const total = r.gen === 'generating' ? Math.max(r.prefs.count, r.items.length) : r.items.length;
  const zhes = it?.s.dir === 'zh-es';

  const end = async () => {
    const id = await finishTrans();
    navigate(id ? `/result/${id}` : '/translate', { replace: true });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 回车提交，和别的练习一样；Shift + 回车换行。中文输入法选字时的回车不算
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!e.repeat && it?.state !== 'grading' && (self || it?.answer.trim())) submit();
      return;
    }
    if (zhes) {
      const restored = accent.current.keyDown(e.key, e.ctrlKey || e.metaKey || e.altKey, it!.answer);
      if (restored !== null) {
        e.preventDefault();
        setTransAnswer(i, restored);
      }
    }
  };

  return (
    <QuizFrame
      title={r.course ? `课内翻译 · ${courseTitle(r.course)}` : `句子翻译 · ${r.prefs.dir === 'mix' ? '中西混合' : DIR_LABEL[r.prefs.dir]}`}
      subtitle={r.course ? (self ? '自己对照' : 'AI 批改') : `${r.prefs.level === 8 ? '专八' : '专四'}${r.redo ? ' · 重练' : ''}`}
      exitTo="/translate"
      answered={0}
      progress={<QuizProgress segs={Array.from({ length: total }, (_, k) => (r.items[k] ? segOf(r.items[k], k === i) : 'todo'))} done={doneN} total={total} ready={r.items.length} />}
      position={<Counter current={i + 1} total={total} />}
      aside={
        doneN > 0 && (
          <Button size="sm" variant="secondary" onClick={() => void end()}>
            结束练习
          </Button>
        )
      }
      hints={
        <>
          <Hint k="Shift Enter">换行</Hint>
          {zhes && <Hint k="a' n'">á ñ</Hint>}
        </>
      }
    >
      {!it ? (
        r.gen === 'error' ? (
          <Notice tone="bad" action={<Button size="sm" variant="secondary" onClick={() => startTranslate(r.prefs)}>重试</Button>}>
            {r.note || '生成失败'}
          </Notice>
        ) : (
          <div aria-busy="true" aria-live="polite" className="flex flex-col gap-6">
            <div style={{ viewTransitionName: 'card' }} className="flex flex-col gap-3">
              <div className="flex gap-2">
                <span className="shim h-6 w-14 rounded-md" />
                <span className="shim h-6 w-12 rounded-md" />
              </div>
              <span className="shim h-8 w-full rounded-lg" />
              <span className="shim h-8 w-2/3 rounded-lg" />
            </div>
            <span className="shim h-[106px] w-full rounded-2xl" />
            <span className="text-[13px] text-ink-3">{r.note || '正在生成…'}</span>
          </div>
        )
      ) : (
        <article key={`${r.id}:${i}`} className="flex flex-col gap-6">
          <div style={{ viewTransitionName: 'card' }} className="card-enter flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone="accent">{DIR_LABEL[it.s.dir]}</Tag>
              {it.s.course ? (
                <Tag>
                  第 {it.s.course.lesson} 课 · 第 {it.s.course.no} 句
                </Tag>
              ) : (
                !answering && <Tag>{it.s.topic}</Tag>
              )}
              {it.s.origin === 'corpus' && <Tag tone="ok">真实句子</Tag>}
            </div>
            <p lang={zhes ? 'zh-CN' : 'es'} className={cx('leading-snug font-semibold tracking-[-0.01em]', zhes ? 'text-[24px] sm:text-[28px]' : 'font-display text-[25px] sm:text-[29px]')}>
              {it.s.src}
            </p>
            {it.s.source && <SourceLine t={{ id: '', title: '', body: '', src: it.s.source }} />}
            {answering && it.s.points.length > 0 && (
              <div className="flex flex-col gap-2">
                <button type="button" aria-expanded={showHints} onClick={() => setShowHints((v) => !v)} className="press w-fit cursor-pointer rounded-md text-[13px] font-semibold text-accent hover:text-accent-strong">
                  {showHints ? '收起' : '提示'}
                </button>
                {showHints && (
                  <ul className="animate-rise flex flex-wrap gap-1.5">
                    {it.s.points.map((p, k) => (
                      <li key={k} className="rounded-full bg-surface-2 px-3 py-1 text-[13px] text-ink-2">
                        {p.hint}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {answering ? (
            <div className="flex flex-col gap-3">
              <label htmlFor="trans-answer" className="text-[13px] text-ink-3">
                {zhes ? '西语译文' : '中文译文'}
              </label>
              <textarea
                style={it.state === 'grading' ? { viewTransitionName: 'tr-answer' } : undefined}
                id="trans-answer"
                ref={box}
                rows={3}
                lang={zhes ? 'es' : 'zh-CN'}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="sentences"
                readOnly={it.state === 'grading'}
                value={it.answer}
                onChange={(e) => setTransAnswer(i, zhes ? accent.current.transform(e.target.value) : e.target.value)}
                onKeyDown={onKey}
                className={cx(
                  'w-full resize-y rounded-2xl border-[1.5px] border-line bg-surface px-4 py-3.5 leading-relaxed outline-none focus:border-accent',
                  zhes ? 'font-display text-[19px]' : 'text-[18px]',
                  it.state === 'grading' && 'opacity-70',
                )}
              />
              {it.state === 'error' && <Notice tone="bad">{it.error || '批改失败'}</Notice>}
              {zhes && <AccentKeys />}
              <div className="flex flex-wrap items-center gap-2.5">
                <Button variant="primary" kbd="Enter" disabled={(!self && !it.answer.trim()) || it.state === 'grading'} onClick={submit}>
                  {self ? '对照' : it.state === 'grading' ? '批改中…' : it.state === 'error' ? '重新批改' : '提交'}
                </Button>
                <Button variant="ghost" disabled={it.state === 'grading'} onClick={() => skipTrans(i)}>
                  跳过
                </Button>
                {it.state === 'grading' && <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />}
              </div>
            </div>
          ) : revealing ? (
            <section aria-label="对照课本" className="fade-up flex flex-col gap-5 rounded-[22px] border border-line bg-surface p-5 sm:p-6">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-ink-3">你的译文 · 对照课本</span>
                <p lang="es" style={{ viewTransitionName: 'tr-answer' }} className="w-fit max-w-full font-display text-[18px] leading-relaxed">
                  {it.answer.trim() ? <DiffLine from={it.answer} to={it.s.ref} zh={false} /> : <span className="text-ink-3">没写</span>}
                </p>
              </div>
              <div className="flex flex-col gap-2 rounded-xl bg-surface-2/60 px-4 py-3">
                <span className="text-xs font-semibold text-ink-3">{REF_LABEL[it.s.course?.from || 'ai']}</span>
                <p lang="es" className="font-display text-[17px] leading-relaxed">
                  {it.s.ref}
                </p>
                {it.s.alt && (
                  <p lang="es" className="font-display text-[16px] leading-relaxed text-ink-2">
                    <span className="mr-1.5 text-xs font-semibold text-ink-3">也对</span>
                    {it.s.alt}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-4">
                <Button variant="secondary" kbd="1" onClick={() => void judgeSelf(false)}>
                  没记住
                </Button>
                <Button variant="primary" kbd="2" onClick={() => void judgeSelf(true)}>
                  记住了
                </Button>
              </div>
            </section>
          ) : (
            <section aria-label="批改" className="fade-up flex flex-col gap-5 rounded-[22px] border border-line bg-surface p-5 sm:p-6">
              {it.grade?.self && <span className={cx('font-display text-[28px] font-bold tracking-[-0.02em]', it.grade.score >= PASS ? 'text-ok' : 'text-bad')}>{it.grade.score >= PASS ? '记住了' : '没记住'}</span>}
              {it.grade && !it.grade.self && (
                <div className="flex items-baseline gap-2">
                  <span className={cx('tabular font-display text-[56px] leading-none font-bold tracking-[-0.04em]', scoreTone(it.grade.score))}>{it.grade.score}</span>
                  <span className="font-display text-xl font-semibold text-ink-3">/ 10</span>
                  {it.flagged ? <span className="ml-2 text-[13px] text-ink-3">已报告，不计分</span> : it.grade.was != null && <span className="ml-2 text-[13px] text-ink-3">已改判，原来 {it.grade.was} 分</span>}
                </div>
              )}
              {it.error && <Notice tone="bad">{it.error}</Notice>}
              <Feedback it={it} vtName="tr-answer" />
              <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-4">
                <Button variant="primary" kbd="Enter" onClick={() => void next()} disabled={!last && i + 1 >= r.items.length}>
                  {last ? '看成绩' : i + 1 >= r.items.length ? '正在生成…' : '下一句'}
                </Button>
                {it.grade && <StarSaved id={transSavedId(it.s.id)} make={() => makeSavedTrans(it)} className="min-h-11" />}
                {it.grade && !it.grade.self && !it.flagged && (
                  <>
                    {(it.grade.was != null || !passes(it)) && (
                      <Button variant="ghost" onClick={() => overrideTrans(i)}>
                        {it.grade.was != null ? '撤销改判' : '算我对'}
                      </Button>
                    )}
                    {it.grade.was == null && (
                      <Button variant="ghost" onClick={() => void gradeTrans(i)}>
                        重新批改
                      </Button>
                    )}
                  </>
                )}
                {it.grade && (
                  <Button variant="ghost" onClick={() => flagTrans(i)}>
                    {it.flagged ? '撤销报告' : '报告问题'}
                  </Button>
                )}
              </div>
            </section>
          )}
        </article>
      )}
    </QuizFrame>
  );
};
