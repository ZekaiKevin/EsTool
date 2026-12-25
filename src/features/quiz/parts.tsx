// 练习页共用部件：专注模式外框、答案输入框（重音死键 / 双击 / 撤销）、逐字母对比、快捷键提示。
import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { AccentInput, SPECIAL_CHARS } from '../../lib/spanish/accent';
import { diffChars } from '../../lib/spanish/text';
import { store } from '../../lib/db/store';
import { cx, Kbd, confirmDialog } from '../../components/ui';
import { useHeaderHeight } from '../common';
import { IconX, IconSpeaker, IconSpeakerOff } from '../../components/icons';
import { navigate, withTransition } from '../../app/router';
import { useSettings } from '../../app/hooks';
import type { Verdict } from '../../lib/db/types';

/** done：答过但还没给对错（选择题做完后判定） */
export type Seg = Verdict | 'current' | 'todo' | 'done';

const segColor: Record<Seg, string> = {
  right: 'bg-ok',
  override: 'bg-ok',
  accent: 'bg-warn',
  wrong: 'bg-bad',
  current: 'bg-accent',
  todo: 'bg-line-strong',
  done: 'bg-ink-3',
};

/** ready：已经出好的题数（AI 边生成边做时，还没出来的段显示成待生成的微光） */
export const QuizProgress = ({ segs, done, total, ready }: { segs: Seg[]; done: number; total: number; ready?: number }) => (
  <div role="progressbar" aria-label="本组进度" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} style={{ viewTransitionName: 'plan-bar' }} className="order-last min-w-0 basis-full sm:order-none sm:basis-auto sm:flex-[1_1_220px]">
    {segs.length <= 30 ? (
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.max(1, segs.length)}, minmax(0, 1fr))` }}>
        {segs.map((s, i) => (
          <span key={i} className={cx('h-1.5 rounded-full transition-colors duration-(--dur-tap)', ready !== undefined && s === 'todo' && i >= ready ? 'shim opacity-60' : segColor[s])} />
        ))}
      </div>
    ) : (
      <div className="h-1.5 overflow-hidden rounded-full bg-line-strong">
        <div className="bar h-1.5 rounded-full bg-accent" style={{ width: `${(done / Math.max(1, total)) * 100}%` }} />
      </div>
    )}
  </div>
);

/** 连对 5、10、20、30… 题才庆祝；其余时候连对标签安静地待着 */
export const isMilestone = (n: number) => n === 5 || n === 10 || (n >= 20 && n % 10 === 0);

/** “3 / 20”：总数那一半和上一页的题数是同一个元素，切页时会从那里飞过来。 */
export const Counter = ({ current, total }: { current: number; total: number }) => (
  <span className="flex items-baseline gap-1.5">
    <span>{current} /</span>
    <span style={{ viewTransitionName: 'count' }}>{total}</span>
  </span>
);

export const SpeakToggle = () => {
  const s = useSettings();
  return (
    <button
      type="button"
      aria-pressed={s.autoSpeak}
      aria-label={s.autoSpeak ? '答后自动朗读：开' : '答后自动朗读：关'}
      title={s.autoSpeak ? '答后自动朗读：开' : '答后自动朗读：关'}
      onClick={() => store.updateSettings({ autoSpeak: !s.autoSpeak })}
      className={cx('press grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl border', s.autoSpeak ? 'border-accent bg-accent text-accent-ink' : 'border-line text-ink-2 hover:bg-surface-2')}
    >
      {s.autoSpeak ? <IconSpeaker /> : <IconSpeakerOff />}
    </button>
  );
};

export const QuizFrame = ({
  title,
  subtitle,
  progress,
  position,
  exitTo,
  answered,
  aside,
  hints,
  children,
  stage,
  wide,
  keep,
}: {
  title: string;
  subtitle: string;
  progress: ReactNode;
  position: ReactNode;
  exitTo: string;
  answered: number;
  aside?: ReactNode;
  hints?: ReactNode;
  children: ReactNode;
  /** 舞台布局：答题线固定在屏幕约 47% 高度（手机上更靠上，给键盘留位置），题目在线上方，反馈从线下方展开 */
  stage?: boolean;
  wide?: boolean;
  /** 退出后能接着做 */
  keep?: boolean;
}) => {
  // 答题线的位置按顶栏的实际高度算
  const { wrap, head } = useHeaderHeight();
  return (
    <div ref={wrap} className="flex min-h-dvh flex-col">
      <header ref={head} className="sticky top-0 z-20 short:static flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line bg-bg/90 px-4 py-3.5 short:py-2 backdrop-blur-md sm:px-8">
        <button
          type="button"
          aria-label="退出练习"
          onClick={async () => {
            if (answered > 0 && !(await confirmDialog({ title: '退出练习？', body: `已答的 ${answered} 题已保存${keep ? '，可稍后继续' : ''}。`, confirmText: '退出' }))) return;
            navigate(exitTo);
          }}
          className="press grid size-11 cursor-pointer place-items-center rounded-xl border border-line text-ink-2 hover:bg-surface-2"
        >
          <IconX />
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-none">
          <span className="truncate text-[15px] font-bold">{title}</span>
          <span className="truncate text-[13px] text-ink-3">{subtitle}</span>
        </div>
        {progress}
        <span className="tabular font-mono text-sm font-semibold text-ink-2">{position}</span>
        {aside}
      </header>
      {stage ? (
        <main className="mx-auto flex w-full max-w-[1100px] flex-1 flex-col items-center px-4 pb-16 sm:px-8">{children}</main>
      ) : (
        <main className={cx('mx-auto flex w-full flex-1 flex-col gap-8 px-4 pt-10 pb-12 sm:pt-12 short:gap-5 short:pt-4', wide ? 'max-w-[1240px] sm:px-8' : 'max-w-[780px]')}>{children}</main>
      )}
      {hints && (
        <footer className="hidden flex-wrap justify-center gap-x-6 gap-y-2 border-t border-line px-4 py-3.5 text-[13px] text-ink-3 sm:flex">{hints}</footer>
      )}
    </div>
  );
};

/** 舞台上半部分：高度算到答题线为止，题目贴着底边（离线 36px） */
export const StageTop = ({ children }: { children: ReactNode }) => <div className="stage-top flex w-full flex-col items-center justify-end pb-7 sm:pb-9 short:pt-3 short:pb-3">{children}</div>;

export const Hint = ({ k, children }: { k: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    <Kbd>{k}</Kbd>
    {children}
  </span>
);

export interface AnswerInputHandle {
  focus: () => void;
}

export const AnswerInput = forwardRef<
  AnswerInputHandle,
  {
    id: string;
    label: string;
    value: string;
    onChange: (v: string) => void;
    onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
    readOnly?: boolean;
    placeholder?: string;
    spanish?: boolean;
    tone?: 'accent' | 'ok' | 'warn' | 'bad';
    shake?: boolean;
    size?: 'lg' | 'md';
    autoFocusKey?: unknown;
  }
>(({ id, label, value, onChange, onKeyDown, readOnly, placeholder, spanish = true, tone = 'accent', shake, size = 'lg', autoFocusKey }, ref) => {
  const input = useRef<HTMLInputElement>(null);
  const accent = useRef(new AccentInput(() => store.settings.accentDoubleTap));
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus({ preventScroll: true }) }));
  useEffect(() => {
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 80);
    return () => clearTimeout(t);
  }, [autoFocusKey]);

  const insert = (ch: string) => {
    const el = input.current;
    if (!el || readOnly) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + ch + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(start + ch.length, start + ch.length);
    });
  };

  // 作答中：蓝色下划线；答对：灰线上从左到右画出一条绿线；答错 / 只差重音：立即变色 + 摇一下
  const line = { accent: 'border-accent', ok: 'border-line-strong', warn: 'border-warn', bad: 'border-bad' }[tone];
  return (
    <div className="flex flex-col gap-3.5">
      <label htmlFor={id} className="text-[13px] text-ink-3">
        {label}
      </label>
      <div className="relative">
      <input
        ref={input}
        id={id}
        type="text"
        lang={spanish ? 'es' : 'zh-CN'}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="go"
        readOnly={readOnly}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(spanish ? accent.current.transform(e.target.value) : e.target.value)}
        onKeyDown={(e) => {
          if (spanish && !readOnly) {
            const restored = accent.current.keyDown(e.key, e.ctrlKey || e.metaKey || e.altKey, value);
            if (restored !== null) {
              e.preventDefault();
              onChange(restored);
              return;
            }
          }
          onKeyDown?.(e);
        }}
        className={cx(
          'w-full border-0 border-b-2 bg-transparent px-1 py-3 font-semibold tracking-[-0.01em] text-ink outline-none transition-colors duration-(--dur-tap)',
          spanish ? 'font-display' : 'font-sans',
          size === 'lg' ? 'text-[32px] sm:text-[40px]' : 'text-2xl',
          line,
          shake && 'animate-shake',
        )}
      />
      {tone === 'ok' && <span aria-hidden className="draw absolute inset-x-0 bottom-0 h-0.5 bg-ok" />}
      </div>
      {spanish && (
        <div role="group" aria-label="插入西语字母" className="flex flex-wrap gap-1.5">
          {SPECIAL_CHARS.map((ch) => (
            <button
              key={ch}
              type="button"
              tabIndex={-1}
              disabled={readOnly}
              aria-label={`插入 ${ch}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(ch)}
              className="press h-11 min-w-11 cursor-pointer rounded-[10px] border border-line bg-surface font-display text-lg font-semibold text-ink hover:border-ink-3 disabled:opacity-40"
            >
              {ch}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

/**
 * 判定转场：答题线上的字原地变化。
 * swap = 正确答案要换上来（答错 / 中文释义不对）：写的字缩小落到线下，答案从下方浮上来接管这条线。
 */
export const judgeTransition = (update: () => void, swap: boolean) => {
  document.documentElement.dataset.judge = swap ? 'swap' : 'stay';
  withTransition(update, 'judge');
};

export type LineMode = 'right' | 'accent' | 'wrong';

/**
 * 答题线：全程只有这一条线，眼睛不用找。
 *   作答中 —— 大字直接写在线上（没有占位文字）
 *   答对   —— 字原地变绿，线从中间向两边画出颜色
 *   只差重音 —— 字不动，漏掉的重音符号落到元音上
 *   答错   —— 写的字缩小落到线下（删除线），正确答案浮上来，落定后荧光笔扫出拼错的字母
 * 输入框始终挂在页面上（判定后隐藏但保留焦点），手机键盘不会每题收起再弹出。
 */
export const AnswerLine = forwardRef<
  AnswerInputHandle,
  {
    id: string;
    label: string;
    vtKey: string | number;
    spanish: boolean;
    value: string;
    onChange: (v: string) => void;
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
    onSubmit: () => void;
    /** 未作答时为 null */
    mode: LineMode | null;
    /** 当前判定（改判后会变成 override） */
    verdict: Verdict | null;
    correct: string;
    user: string;
    label2: ReactNode;
    note?: ReactNode;
    /** 作答中的提示（写了近义词） */
    tip?: ReactNode;
    /** 不会：直接看答案，按答错记 */
    onGiveUp?: () => void;
  }
>(({ id, label, vtKey, spanish, value, onChange, onKeyDown, onSubmit, mode, verdict, correct, user, label2, note, tip, onGiveUp }, ref) => {
  const input = useRef<HTMLInputElement>(null);
  const accent = useRef(new AccentInput(() => store.settings.accentDoubleTap));
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus({ preventScroll: true }) }));
  const asking = mode === null;
  useEffect(() => {
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [vtKey]);

  const insert = (ch: string) => {
    const el = input.current;
    if (!el || !asking) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    onChange(value.slice(0, start) + ch + value.slice(end));
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(start + ch.length, start + ch.length);
    });
  };

  const swap = mode === 'wrong' || (!spanish && mode === 'accent');
  const ok = verdict === 'right' || verdict === 'override';
  const tone = asking ? 'bg-accent' : ok ? 'bg-ok' : verdict === 'accent' ? 'bg-warn' : 'bg-bad';
  const fg = ok ? 'text-ok' : verdict === 'accent' ? 'text-warn' : 'text-bad';
  const typedName = `typed-${vtKey}`;
  const answerName = `answer-${vtKey}`;
  // 中文释义可能很长：按长度收字号，尽量一行放下
  const cnSize = (t: string) => (t.length <= 6 ? 'text-[clamp(34px,8vw,56px)] short:text-[34px]' : t.length <= 11 ? 'text-[clamp(28px,6vw,40px)]' : 'text-[clamp(22px,4.5vw,30px)]');
  const face = (t: string) => (spanish ? 'font-display text-[clamp(34px,8vw,56px)] short:text-[34px] font-semibold tracking-[-0.02em]' : cx('font-sans font-bold', cnSize(t)));

  return (
    <div className="flex w-full max-w-[680px] flex-col items-center">
      <label htmlFor={id} className="relative flex min-h-[84px] w-full cursor-text items-center justify-center short:min-h-[60px]">
        <input
          ref={input}
          id={id}
          type="text"
          aria-label={label}
          lang={spanish ? 'es' : 'zh-CN'}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint={asking ? 'go' : 'next'}
          value={asking ? value : user}
          onChange={(e) => asking && onChange(spanish ? accent.current.transform(e.target.value) : e.target.value)}
          onKeyDown={(e) => {
            if (spanish && asking) {
              const restored = accent.current.keyDown(e.key, e.ctrlKey || e.metaKey || e.altKey, value);
              if (restored !== null) {
                e.preventDefault();
                onChange(restored);
                return;
              }
            }
            onKeyDown(e);
          }}
          style={asking ? { viewTransitionName: typedName, viewTransitionClass: 'typed' } as CSSProperties : undefined}
          className={cx(
            'answer-field bg-transparent text-center leading-[84px] text-ink caret-accent outline-none',
            face(value),
            // 判定后：隐藏但保留焦点（键盘不收起，回车直接下一题）
            !asking && 'pointer-events-none absolute inset-0 opacity-0',
          )}
        />
        {!asking &&
          (swap ? (
            <span lang={spanish ? 'es' : 'zh-CN'} style={{ viewTransitionName: answerName, viewTransitionClass: 'answer' } as CSSProperties} className={cx('max-w-full text-center leading-tight text-balance', face(correct))}>
              {spanish ? <DiffWord correct={correct} user={user} mode="wrong" delay={0.55} bare /> : correct}
            </span>
          ) : (
            <span className="relative inline-flex max-w-full">
              <span lang={spanish ? 'es' : 'zh-CN'} style={{ viewTransitionName: typedName, viewTransitionClass: 'typed' } as CSSProperties} className={cx('max-w-full text-center leading-tight text-balance', face(user), ok && 'text-ok')}>
                {spanish && mode === 'accent' ? <DiffWord correct={correct} user={user} mode="accent" bare /> : user}
              </span>
              {/* 答对：词尾画出一个对勾（挂在字的右边，不挤动字的位置） */}
              {verdict === 'right' && (
                <svg aria-hidden viewBox="0 0 24 24" className="check-draw absolute top-1/2 left-full ml-[0.35em] size-[clamp(24px,4.5vw,36px)] -translate-y-1/2 text-ok" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4.5 12.5l5 5L19.5 7" />
                </svg>
              )}
            </span>
          ))}
      </label>
      <span aria-hidden className="relative block h-0.5 w-full rounded-full bg-line-strong">
        {/* 答对：线下泛起一层柔和的绿光，随后散去 */}
        {verdict === 'right' && <span className="ok-glow pointer-events-none absolute inset-x-[8%] -top-3 h-6 rounded-full bg-ok/35 blur-xl" />}
        <span key={asking ? 'ask' : 'judged'} className={cx('absolute inset-0 rounded-full transition-colors duration-(--dur-tap)', tone, !asking && 'draw-c')} />
      </span>

      <section aria-live="polite" className="flex min-h-11 w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-4 text-sm">
        {asking ? (
          <>
          {tip && <span className="fade-up w-full text-center font-semibold text-warn">{tip}</span>}
          {spanish && (
            <div role="group" aria-label="插入西语字母" style={{ viewTransitionName: 'keys' }} className="flex flex-wrap items-center justify-center gap-1.5">
              {SPECIAL_CHARS.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  tabIndex={-1}
                  aria-label={`插入 ${ch}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(ch)}
                  className="press size-10 cursor-pointer rounded-[10px] border border-line bg-surface font-display text-[17px] font-semibold text-ink-2 hover:border-ink-3 hover:text-ink"
                >
                  {ch}
                </button>
              ))}
            </div>
          )}
          </>
        ) : (
          <div style={{ viewTransitionName: 'vd' }} className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <span className={cx('fade-up flex items-center gap-1.5 rounded-full px-3 py-1 font-bold', fg, ok ? 'bg-ok-soft' : verdict === 'accent' ? 'bg-warn-soft' : 'bg-bad-soft')}>
              <span aria-hidden className="text-[13px]">{ok ? '✓' : verdict === 'accent' ? '!' : '×'}</span>
              {label2}
            </span>
            {swap && user && (
              <span className="flex items-baseline gap-2">
                <span className="text-ink-3">你写的</span>
                <span
                  lang={spanish ? 'es' : 'zh-CN'}
                  style={{ viewTransitionName: typedName, viewTransitionClass: 'typed' } as CSSProperties}
                  className={cx('text-lg font-semibold decoration-[1.5px]', spanish && 'font-display', ok ? 'text-ok' : 'text-bad line-through')}
                >
                  {user}
                </span>
              </span>
            )}
            {note && <span className="fade-up text-ink-3">{note}</span>}
          </div>
        )}
      </section>
      {asking && (
        <div style={{ viewTransitionName: 'ask' }} className="mt-1 flex min-h-10 items-center justify-center gap-1">
          {value.trim() && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onSubmit} className="press min-h-10 cursor-pointer rounded-lg px-3 font-mono text-xs text-ink-3 hover:bg-surface-2 hover:text-ink">
              Enter 提交
            </button>
          )}
          {onGiveUp && (
            <button type="button" onClick={onGiveUp} className="press min-h-10 cursor-pointer rounded-lg px-3 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink">
              不会
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/** 写错的字母不多时才逐字母标红；几乎全错时直接展示正确答案。 */
export const shouldMarkDiff = (correct: string, user: string) => {
  const d = diffChars(correct, user);
  const miss = d.filter((c) => c.miss).length;
  return miss > 0 && miss <= d.length * 0.6;
};

const BASE: Record<string, [string, string]> = {
  á: ['a', '´'], é: ['e', '´'], í: ['ı', '´'], ó: ['o', '´'], ú: ['u', '´'], ü: ['u', '¨'],
  Á: ['A', '´'], É: ['E', '´'], Í: ['I', '´'], Ó: ['O', '´'], Ú: ['U', '´'], Ü: ['U', '¨'],
};

/**
 * 揭示正确答案。三种情况各一个动作：
 *   right  —— 安静地显示，不动
 *   accent —— 只有漏掉的重音符号从上方落到字母上
 *   wrong  —— 等输入框摇完，再像荧光笔一样从左往右扫出写错的字母（几乎全错时不标）
 */
export const DiffWord = ({ correct, user, mode, className, delay = 0.3, bare }: { correct: string; user: string; mode: 'right' | 'accent' | 'wrong'; className?: string; delay?: number; /** 不带自己的字体样式，跟随外层 */ bare?: boolean }) => {
  const chars = [...correct];
  let body: ReactNode;
  if (mode === 'wrong' && shouldMarkDiff(correct, user)) {
    let n = 0;
    body = diffChars(correct, user).map((c, i) =>
      c.miss ? (
        <span key={i} aria-hidden className="hl" style={{ animationDelay: `${(delay + Math.min(0.05 * n++, 0.3)).toFixed(2)}s` }}>
          {c.ch === ' ' ? '\u00a0' : c.ch}
        </span>
      ) : (
        <span key={i} aria-hidden>
          {c.ch === ' ' ? '\u00a0' : c.ch}
        </span>
      ),
    );
  } else if (mode === 'accent') {
    const typed = [...user.trim().toLowerCase()];
    body = chars.map((ch, i) => {
      const b = BASE[ch];
      const missing = b && typed[i] !== ch.toLowerCase();
      if (!missing) return <span key={i} aria-hidden>{ch === ' ' ? '\u00a0' : ch}</span>;
      return (
        <span key={i} aria-hidden className="relative inline-block">
          {b[0]}
          <span className="drop">{b[1]}</span>
        </span>
      );
    });
  } else {
    body = <span aria-hidden>{correct}</span>;
  }
  return (
    <span lang="es" className={cx(!bare && 'font-display font-bold tracking-[-0.02em]', className)} aria-label={correct}>
      {body}
    </span>
  );
};

export const verdictStyle = (v: Verdict) =>
  ({
    right: { bg: 'bg-ok-soft', fg: 'text-ok', line: 'border-ok-line', icon: '✓', tone: 'ok' as const },
    override: { bg: 'bg-ok-soft', fg: 'text-ok', line: 'border-ok-line', icon: '✓', tone: 'ok' as const },
    accent: { bg: 'bg-warn-soft', fg: 'text-warn', line: 'border-warn-line', icon: '!', tone: 'warn' as const },
    wrong: { bg: 'bg-bad-soft', fg: 'text-bad', line: 'border-bad-line', icon: '×', tone: 'bad' as const },
  })[v];

export const VerdictBadge = ({ v, children }: { v: Verdict; children: ReactNode }) => {
  const s = verdictStyle(v);
  return (
    <span className={cx('flex items-center gap-2 text-[15px] font-bold', s.fg)}>
      <span aria-hidden className={cx('grid size-[22px] place-items-center rounded-full text-[13px] text-surface', s.tone === 'ok' ? 'bg-ok' : s.tone === 'warn' ? 'bg-warn' : 'bg-bad')}>
        {s.icon}
      </span>
      {children}
    </span>
  );
};

/** 答错后留一小会儿看答案：这期间连按 Enter、连点按钮不算“下一题” */
export const useLookPause = () => {
  const until = useRef(0);
  return useRef({
    start: (v: Verdict) => void (until.current = v === 'right' ? 0 : Date.now() + 400),
    over: () => Date.now() >= until.current,
  }).current;
};

/**
 * 选项上的键盘操作：方向键在选项间移动；Enter 提交已选中的，焦点在别的选项上时先选中它。
 * instant：点了就判的（选中 = 作答），方向键只移动焦点，Enter 交给按钮自己
 */
export const optionKeys = (e: KeyboardEvent<HTMLButtonElement>, o: { instant: boolean; selected: boolean; pick: () => void; confirm: () => void }) => {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (step) {
    e.preventDefault();
    const all = [...e.currentTarget.parentElement!.querySelectorAll('button')];
    const to = all[(all.indexOf(e.currentTarget) + step + all.length) % all.length];
    to.focus();
    if (!o.instant) to.click();
  } else if (e.key === 'Enter' && !o.instant) {
    e.preventDefault();
    if (!e.repeat) (o.selected ? o.confirm : o.pick)();
  }
};
/** 焦点已经在选项上时，按数字键选了哪个，焦点跟到哪个 */
export const followFocus = (i: number) => document.activeElement?.closest('[aria-label="选项"]')?.querySelectorAll('button')[i]?.focus();

/** “算我对”：Ctrl / ⌘ + Enter */
export const isOverrideKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean }) => e.key === 'Enter' && (e.ctrlKey || e.metaKey);

/** 练习页的全局快捷键：焦点不在输入框 / 按钮上时，Enter / Ctrl + Enter / Delete 仍然有效。 */
export const useQuizKeys = (handlers: { enter?: () => void; override?: () => void; del?: () => void; digit?: (n: number) => void }) => {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      // 按住不放：不当成一次次地按（焦点在“下一题”上时会一路跳过去）
      if (e.key === 'Enter' && e.repeat && tag !== 'TEXTAREA') return e.preventDefault();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return;
      if (document.querySelector('dialog[open]')) return;
      if (isOverrideKey(e) && ref.current.override) {
        e.preventDefault();
        ref.current.override();
        return;
      }
      if ((tag === 'BUTTON' || tag === 'A') && (e.key === 'Enter' || e.key === ' ')) return;
      if (e.key === 'Enter' && ref.current.enter) {
        e.preventDefault();
        ref.current.enter();
      } else if (e.key === 'Delete' && ref.current.del) {
        e.preventDefault();
        ref.current.del();
      } else if (/^[1-9]$/.test(e.key) && ref.current.digit && !e.ctrlKey && !e.metaKey && !e.altKey) {
        ref.current.digit(Number(e.key));
        followFocus(Number(e.key) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
};
