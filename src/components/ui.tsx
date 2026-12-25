// 基础组件：按钮、分段选择、开关、步进器、标签、提示条、对话框、Toast。
// 全部是原生 <button>/<input>/<dialog>，键盘与读屏可用。
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { IconAlert, IconCheck, IconInfo, IconMinus, IconPlus, IconX } from './icons';
import { Glider, motionMs, useGlider, useLeaving } from './motion';

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

type Variant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'hero';
type Size = 'sm' | 'md' | 'lg';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-ink text-bg hover:opacity-90',
  accent: 'bg-accent text-accent-ink hover:bg-accent-strong dark:hover:opacity-90',
  secondary: 'bg-surface text-ink border border-line-strong hover:border-ink-3',
  ghost: 'text-ink-2 hover:bg-surface-2',
  danger: 'bg-bad-soft text-bad border border-bad-line hover:border-bad',
  hero: 'bg-hero-ink text-hero hover:opacity-90',
};
const SIZES: Record<Size, string> = {
  sm: 'min-h-10 px-3.5 text-sm rounded-[10px] gap-2',
  md: 'min-h-12 px-5 text-[15px] rounded-xl gap-2.5',
  lg: 'min-h-13 px-6 text-base rounded-[14px] gap-3',
};

export const Button = ({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  kbd,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; kbd?: string }) => (
  <button
    type="button"
    {...rest}
    className={cx(
      'press inline-flex items-center justify-center font-semibold select-none disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap',
      VARIANTS[variant],
      SIZES[size],
      className,
    )}
  >
    {children}
    {kbd && <Kbd tone={variant === 'primary' || variant === 'accent' || variant === 'hero' ? 'inverse' : 'default'}>{kbd}</Kbd>}
  </button>
);

export const IconButton = ({
  label,
  children,
  className,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    {...rest}
    className={cx(
      'press inline-flex size-11 shrink-0 items-center justify-center rounded-xl border cursor-pointer disabled:opacity-40',
      active ? 'bg-accent text-accent-ink border-accent' : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink',
      className,
    )}
  >
    {children}
  </button>
);

export const Kbd = ({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'inverse' }) => (
  <kbd
    className={cx(
      'kbd-hint font-mono text-[11.5px] font-semibold leading-none px-1.5 py-1 rounded-md',
      tone === 'inverse' ? 'bg-white/20 text-current dark:bg-black/20' : 'bg-surface-2 text-ink-2',
    )}
  >
    {children}
  </kbd>
);

export const Tag = ({ children, tone = 'neutral', mono, className }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'bad'; mono?: boolean; className?: string }) => {
  const tones = {
    neutral: 'bg-surface-2 text-ink-2',
    accent: 'bg-accent-soft text-accent-strong font-semibold',
    ok: 'bg-ok-soft text-ok font-semibold',
    warn: 'bg-warn-soft text-warn font-semibold',
    bad: 'bg-bad-soft text-bad font-semibold',
  };
  return <span className={cx('inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px]', mono && 'font-mono', tones[tone], className)}>{children}</span>;
};

/**
 * 并排几个选一个。选中底块是单独的一块，换选项时滑过去；全应用的单选条、分页条都用它，动法一样。
 * tabs：换的是下面的内容（role=tab）；fill：手机上占满一行、等宽。
 */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  size = 'md',
  tabs,
  fill,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode; hint?: string; count?: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
  tabs?: boolean;
  fill?: boolean;
  className?: string;
}) {
  const { ref, at } = useGlider<HTMLDivElement>((box) => box.querySelector<HTMLElement>('[data-on]'), [value, options.length]);
  return (
    <div
      ref={ref}
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      className={cx(
        'relative isolate max-w-full gap-0.5 self-start rounded-xl bg-surface-2 p-[3px]',
        fill ? 'grid w-full auto-cols-fr grid-flow-col sm:inline-flex sm:w-fit sm:flex-wrap' : 'inline-flex w-fit flex-wrap',
        className,
      )}
    >
      <Glider at={at} className="rounded-[9px] bg-surface shadow-card" />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role={tabs ? 'tab' : 'radio'}
            {...(tabs ? { 'aria-selected': on } : { 'aria-checked': on })}
            data-on={on || undefined}
            title={o.hint}
            onClick={() => onChange(o.value)}
            className={cx(
              'press cursor-pointer rounded-[9px] font-medium whitespace-nowrap',
              size === 'sm' ? 'min-h-9 text-[13px]' : 'min-h-10 text-sm',
              fill ? 'flex items-center justify-center gap-0.5 px-1 sm:gap-1.5 sm:px-3.5' : size === 'sm' ? 'px-3' : 'px-3.5',
              on ? 'text-ink' : 'text-ink-3 hover:text-ink',
              on && !at && 'bg-surface shadow-card',
            )}
          >
            {o.label}
            {o.count !== undefined && <span className={cx('tabular font-mono font-semibold', fill ? '-mt-2 text-[10px] sm:mt-0 sm:text-xs' : 'ml-1.5 text-xs', fill && !on && 'max-[389px]:hidden', on ? 'text-accent' : 'text-ink-3')}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** 单选的圆点：选中时从中间长出来。大卡片、列表里的单选都用它 */
export const RadioDot = ({ on, className, tone = 'accent' }: { on: boolean; className?: string; tone?: 'accent' | 'hero' }) => (
  <span aria-hidden className={cx('size-[18px] shrink-0 place-items-center rounded-full border-2', on ? (tone === 'hero' ? 'border-hero-ink' : 'border-accent') : 'border-line-strong', className || 'grid')}>
    <span className={cx('knob size-2 rounded-full', tone === 'hero' ? 'bg-hero-ink' : 'bg-accent', on ? 'scale-100' : 'scale-0')} />
  </span>
);

export const Switch = ({ checked, onChange, label, description, tip }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; tip?: ReactNode }) => {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-1.5">
          <span id={id} onClick={() => onChange(!checked)} className="cursor-pointer text-[15px] font-medium select-none">
            {label}
          </span>
          {tip && <InfoTip label={typeof label === 'string' ? `${label}：说明` : '说明'}>{tip}</InfoTip>}
        </span>
        {description && <span className="text-[13px] leading-relaxed text-ink-3">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        onClick={() => onChange(!checked)}
        className={cx('press relative h-7 w-12 shrink-0 cursor-pointer rounded-full', checked ? 'bg-accent' : 'bg-line-strong')}
      >
        <span
          className="knob absolute top-1 left-1 size-5 rounded-full bg-white shadow-card"
          style={{ transform: checked ? 'translateX(20px)' : 'none' }}
        />
      </button>
    </div>
  );
};

/**
 * 小问号：悬停 / 聚焦时显示一段补充说明，触屏上点一下开关。
 * 只放“有用但不是每次都要看”的信息，页面上不再堆说明文字。
 */
export const InfoTip = ({ children, label = '说明', className }: { children: ReactNode; label?: string; className?: string }) => {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const { shown, leaving } = useLeaving(open);
  const hideTimer = useRef<number | undefined>(undefined);

  const show = () => {
    window.clearTimeout(hideTimer.current);
    setOpen(true);
  };
  const hide = (force = false) => {
    if (pinned && !force) return;
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      setOpen(false);
      setPinned(false);
    }, force ? 0 : 80);
  };

  useLayoutEffect(() => {
    if (!shown) return setPos(null);
    if (!open) return;
    const place = () => {
      const b = btn.current?.getBoundingClientRect();
      const p = pop.current;
      if (!b || !p) return;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const gap = 8;
      const below = b.top - h - gap < 8;
      const left = Math.min(Math.max(8, b.left + b.width / 2 - w / 2), vw - w - 8);
      setPos({ left, top: below ? b.bottom + gap : b.top - h - gap, below });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, shown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hide(true);
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || pop.current?.contains(t)) return;
      hide(true);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}
        onFocus={show}
        onBlur={() => hide(true)}
        onClick={() => {
          if (pinned) hide(true);
          else {
            show();
            setPinned(true);
          }
        }}
        className={cx(
          'press relative inline-grid size-[17px] shrink-0 cursor-pointer place-items-center rounded-full border border-current font-sans text-[10.5px] leading-none font-bold text-ink-3 select-none hover:text-ink before:absolute before:-inset-2 before:content-[""]',
          open && 'text-ink',
          className,
        )}
      >
        ?
      </button>
      {shown && (
        <div
          ref={pop}
          id={id}
          role="tooltip"
          onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
          onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0 }}
          className={cx(
            pos && (pos.below ? 'lookup-in-down' : 'lookup-in-up'),
            leaving && 'leave',
            'fixed z-[60] w-max max-w-[min(260px,calc(100vw-16px))] rounded-xl bg-ink px-3 py-2 text-left text-[12.5px] leading-relaxed font-normal tracking-normal text-bg shadow-lift',
          )}
        >
          {children}
        </div>
      )}
    </>
  );
};

export const Stepper = ({ value, onChange, min, max, label, suffix }: { value: number; onChange: (v: number) => void; min: number; max: number; label: string; suffix?: string }) => (
  <div className="inline-flex items-center gap-1" role="group" aria-label={label}>
    <button type="button" aria-label={`${label}减少`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} className="press grid size-10 cursor-pointer place-items-center rounded-[10px] border border-line bg-surface text-ink-2 disabled:opacity-40">
      <IconMinus size={16} />
    </button>
    <span className="tabular min-w-10 text-center font-mono text-[15px] font-semibold" aria-live="polite">
      {value}
      {suffix}
    </span>
    <button type="button" aria-label={`${label}增加`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className="press grid size-10 cursor-pointer place-items-center rounded-[10px] border border-line bg-surface text-ink-2 disabled:opacity-40">
      <IconPlus size={16} />
    </button>
  </div>
);

export const Card = ({ children, className, as: As = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'aside' } & Record<string, unknown>) => (
  <As {...rest} className={cx('rounded-[20px] border border-line bg-surface', className)}>
    {children}
  </As>
);

export const Notice = ({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode; action?: ReactNode }) => {
  const t = {
    info: ['bg-accent-soft text-accent-strong', IconInfo],
    warn: ['bg-warn-soft text-warn', IconAlert],
    bad: ['bg-bad-soft text-bad', IconAlert],
    ok: ['bg-ok-soft text-ok', IconCheck],
  } as const;
  const [cls, Icon] = t[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex flex-wrap items-start gap-3 rounded-2xl px-4 py-3 text-sm leading-relaxed', cls)}>
      <Icon size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 whitespace-pre-line">{children}</div>
      {action}
    </div>
  );
};

export const SectionTitle = ({ children, aside, id }: { children: ReactNode; aside?: ReactNode; id?: string }) => (
  <div className="flex flex-wrap items-baseline justify-between gap-3">
    <h2 id={id} className="text-[17px] font-bold">
      {children}
    </h2>
    {aside && <div className="text-[13px] text-ink-3">{aside}</div>}
  </div>
);

export const ToneDot = ({ tone }: { tone: 'good' | 'ok' | 'weak' | 'none' }) => (
  <span aria-hidden className={cx('inline-block size-2.5 rounded-[3px]', { good: 'bg-ok', ok: 'bg-accent', weak: 'bg-bad', none: 'bg-line-strong' }[tone])} />
);

export const toneText = (tone: 'good' | 'ok' | 'weak' | 'none') => ({ good: 'text-ok', ok: 'text-accent', weak: 'text-bad', none: 'text-ink-3' })[tone];
export const toneBg = (tone: 'good' | 'ok' | 'weak' | 'none') => ({ good: 'bg-ok', ok: 'bg-accent', weak: 'bg-bad', none: 'bg-line-strong' })[tone];

/** 从屏幕底部弹出的一块：手机上的答题卡。点外面、按 Esc 都关 */
export const Sheet = ({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const { shown, leaving } = useLeaving(open);
  useEffect(() => {
    if (shown && !ref.current?.open) ref.current?.showModal();
  }, [shown]);
  if (!shown) return null;
  return (
    <dialog
      ref={ref}
      aria-label={title}
      data-leaving={leaving || undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="mx-auto mt-auto mb-0 w-full max-w-[640px] rounded-t-[22px] border border-b-0 border-line bg-surface p-0 text-ink shadow-lift"
    >
      <div className="flex max-h-[70dvh] flex-col gap-4 overflow-y-auto p-5 pb-[calc(20px+env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-bold">{title}</h2>
          <button type="button" aria-label="关闭" onClick={onClose} className="press -my-2 -mr-2 grid size-10 cursor-pointer place-items-center rounded-xl text-ink-3 hover:bg-surface-2">
            <IconX />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
};

// ---------------------------------------------------------------- Toast

type Toast = { id: number; text: string; tone: 'info' | 'ok' | 'bad'; leaving?: boolean };
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
let toastSeq = 0;

export const toast = (text: string, tone: Toast['tone'] = 'info', ms = 3200) => {
  const id = ++toastSeq;
  toasts = [...toasts, { id, text, tone }];
  toastListeners.forEach((l) => l());
  setTimeout(() => {
    // 先淡出、让位，再拿掉
    toasts = toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t));
    toastListeners.forEach((l) => l());
    setTimeout(() => {
      toasts = toasts.filter((t) => t.id !== id);
      toastListeners.forEach((l) => l());
    }, motionMs('--dur-fade'));
  }, ms);
};

export const Toaster = () => {
  const list = useSyncExternalStore(
    (fn) => {
      toastListeners.add(fn);
      return () => toastListeners.delete(fn);
    },
    () => toasts,
  );
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center px-4 sm:bottom-6">
      {list.map((t) => (
        <div key={t.id} className="reveal" data-open={t.leaving ? undefined : ''}>
          <div>
            <div
              className={cx(
                'animate-sheet pointer-events-auto mt-2 max-w-md rounded-2xl px-4 py-3 text-sm font-medium whitespace-pre-line shadow-lift',
                t.tone === 'bad' ? 'bg-bad text-white dark:text-bg' : t.tone === 'ok' ? 'bg-ok text-white dark:text-bg' : 'bg-ink text-bg',
              )}
            >
              {t.text}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

// ---------------------------------------------------------------- 对话框（替代 alert / confirm / prompt）

type DialogReq =
  | { kind: 'confirm'; title: string; body?: ReactNode; confirmText?: string; otherText?: string; danger?: boolean; resolve: (v: boolean | null) => void }
  | { kind: 'prompt'; title: string; body?: ReactNode; defaultValue?: string; confirmText?: string; resolve: (v: string | null) => void };

let dialogReq: DialogReq | null = null;
const dialogListeners = new Set<() => void>();
const setDialog = (d: DialogReq | null) => {
  dialogReq = d;
  dialogListeners.forEach((l) => l());
};

export const confirmDialog = (opts: { title: string; body?: ReactNode; confirmText?: string; danger?: boolean }) =>
  new Promise<boolean>((resolve) => setDialog({ kind: 'confirm', ...opts, resolve: (v) => resolve(v === true) }));

/** 二选一：主按钮 true，另一个按钮 false；按 Esc 或右上角关掉是 null，什么都不做 */
export const chooseDialog = (opts: { title: string; body?: ReactNode; confirmText: string; otherText: string }) =>
  new Promise<boolean | null>((resolve) => setDialog({ kind: 'confirm', ...opts, resolve }));

export const promptDialog = (opts: { title: string; body?: ReactNode; defaultValue?: string; confirmText?: string }) =>
  new Promise<string | null>((resolve) => setDialog({ kind: 'prompt', ...opts, resolve }));

export const DialogHost = () => {
  const req = useSyncExternalStore(
    (fn) => {
      dialogListeners.add(fn);
      return () => dialogListeners.delete(fn);
    },
    () => dialogReq,
  );
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  // 换了一个对话框（上一个刚关、下一个紧接着弹出时 dialog 可能还开着）：输入框换成新的初始值
  const [shown, setShown] = useState(req);
  if (req !== shown) {
    setShown(req);
    setText(req?.kind === 'prompt' ? req.defaultValue || '' : '');
  }
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (req && !d.open) d.showModal();
    else if (!req && d.open) d.close();
    // 打开后焦点默认落在“关闭”上：改到输入框、确定，删除这类落在取消
    const first = d.querySelector<HTMLElement>('[data-first]');
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  }, [req]);
  // 先淡出再交结果：后面跟着的跳转、下一个对话框不会和它叠在一起
  const [leaving, setLeaving] = useState(false);
  const finish = (ok: boolean | null) => {
    if (!req || leaving) return;
    const done = () => {
      // 先真正关掉，再撤掉离开的状态，不然会闪回一帧
      ref.current?.close();
      setLeaving(false);
      setDialog(null);
      if (req.kind === 'confirm') req.resolve(ok);
      else req.resolve(ok ? text.trim() || null : null);
    };
    const ms = motionMs('--dur-tap');
    if (!ms) return done();
    setLeaving(true);
    setTimeout(done, ms);
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      data-leaving={leaving || undefined}
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
      className="m-auto w-[min(440px,calc(100vw-32px))] rounded-[22px] border border-line bg-surface p-0 text-ink shadow-lift backdrop:bg-black/40"
    >
      {req && (
        <form
          method="dialog"
          className="flex flex-col gap-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            finish(true);
          }}
        >
          <div className="flex items-start justify-between gap-4">
            <h2 id="dialog-title" className="text-lg font-bold leading-snug">{req.title}</h2>
            <button type="button" aria-label="关闭" onClick={() => finish(null)} className="press -mt-1 -mr-2 grid size-10 cursor-pointer place-items-center rounded-xl text-ink-3 hover:bg-surface-2">
              <IconX />
            </button>
          </div>
          {req.body && <div className="text-[15px] leading-relaxed text-ink-2">{req.body}</div>}
          {req.kind === 'prompt' && (
            <input
              data-first
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={req.title}
              className="min-h-12 rounded-xl border border-line-strong bg-bg px-4 text-[15px] outline-none focus:border-accent"
            />
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="ghost" data-first={(req.kind === 'confirm' && req.danger) || undefined} onClick={() => finish(req.kind === 'confirm' && req.otherText ? false : null)}>
              {(req.kind === 'confirm' && req.otherText) || '取消'}
            </Button>
            <Button type="submit" variant={req.kind === 'confirm' && req.danger ? 'danger' : 'primary'} data-first={(req.kind === 'confirm' && !req.danger) || undefined}>
              {req.confirmText || '确定'}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
};
