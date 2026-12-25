// 动效的几个基本动作。规则见 docs/motion.md，时长和曲线都取 app.css 里的变量，页面里不再各写各的。
//   换位置（选中块、滑块）      useGlider / Glider：同一个元素滑过去
//   展开、收起                  Reveal：高度跟着内容走，收起按原路退回
//   消失（对话框、提示、气泡）  useLeaving：先播完离开，再卸载
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

export const reducedMotion = () => {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/** 取 CSS 变量里的时长（毫秒）；减少动态效果时是 0 */
export const motionMs = (name: '--dur-tap' | '--dur-fade' | '--dur-glide' | '--dur-settle' | '--dur-count') => {
  if (reducedMotion()) return 0;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.endsWith('ms') ? parseFloat(v) : v.endsWith('s') ? parseFloat(v) * 1000 : 0;
};

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 第一次出现、窗口变宽时直接到位，只有换选项才滑 */
  slide: boolean;
}

/** 选中的那一项在容器里的位置。find：在容器里找到选中项 */
export const useGlider = <T extends HTMLElement>(find: (box: T) => HTMLElement | null | undefined, deps: unknown[]): { ref: RefObject<T | null>; at: Box | null } => {
  const ref = useRef<T>(null);
  const [at, setAt] = useState<Box | null>(null);
  const finder = useRef(find);
  finder.current = find;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = (slide: boolean) => {
      const el = finder.current(box);
      if (!el) return setAt(null);
      setAt((prev) => {
        const next = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
        if (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h) return prev;
        return { ...next, slide: slide && !!prev };
      });
    };
    measure(true);
    if (typeof ResizeObserver === 'undefined') return;
    // 观察一开始会回调一次，位置没变就不动
    const ro = new ResizeObserver(() => measure(false));
    ro.observe(box);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ref, at };
};

/** 选中块。放在 relative isolate 的容器里 */
export const Glider = ({ at, className, style }: { at: Box | null; className?: string; style?: CSSProperties }) =>
  at && (
    <span
      aria-hidden
      className={`pointer-events-none absolute top-0 left-0 -z-10 ${at.slide ? 'glide' : ''} ${className || ''}`}
      style={{ transform: `translate(${at.x}px, ${at.y}px)`, width: at.w, height: at.h, ...style }}
    />
  );

/** 关掉以后先留一会儿播离开动画：shown 还要不要画，leaving 正在离开 */
export const useLeaving = (open: boolean, dur: '--dur-tap' | '--dur-fade' = '--dur-tap'): { shown: boolean; leaving: boolean } => {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  useEffect(() => {
    if (open || !shown) return;
    const t = setTimeout(() => setShown(false), motionMs(dur));
    return () => clearTimeout(t);
  }, [open, shown, dur]);
  return { shown: open || shown, leaving: !open && shown };
};

/**
 * 展开 / 收起。下面的内容跟着高度一起让开或补上，不会跳。
 * 页面打开时就是展开的不播；收起时保留最后的内容直到播完。
 */
export const Reveal = ({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) => {
  const { shown, leaving } = useLeaving(open, '--dur-fade');
  const [grown, setGrown] = useState(open);
  /** 展开完了就不再裁边，阴影、焦点框能露出来 */
  const [settled, setSettled] = useState(open);
  const last = useRef(children);
  if (open) last.current = children;
  useEffect(() => {
    if (!open) {
      setSettled(false);
      // 先恢复裁边，下一帧再收高度
      const f = requestAnimationFrame(() => setGrown(false));
      return () => cancelAnimationFrame(f);
    }
    const f = requestAnimationFrame(() => requestAnimationFrame(() => setGrown(true)));
    const t = setTimeout(() => setSettled(true), motionMs('--dur-fade') + 60);
    return () => {
      cancelAnimationFrame(f);
      clearTimeout(t);
    };
  }, [open]);
  if (!shown) return null;
  return (
    <div className="reveal" data-open={grown && !leaving ? '' : undefined} inert={leaving || undefined}>
      <div className={className} style={settled ? undefined : { overflow: 'hidden' }}>
        {open ? children : last.current}
      </div>
    </div>
  );
};

/** 数值从 0 走到目标：成绩的圆环、条形和数字同一个时长、同一条曲线，一起停 */
export const useAfterEnter = (delay = 0) => {
  const [on, setOn] = useState(reducedMotion);
  const start = useCallback(() => setOn(true), []);
  useEffect(() => {
    if (on) return;
    const t = setTimeout(start, delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return on;
};

/**
 * 里面的内容换了一份、高矮变了：外框跟着变高变矮，下面的东西不会跳。
 * 用在“换选项就换一块内容”的卡片里；窗口变宽引起的高度变化不播。
 */
export const SmoothHeight = ({ children, className }: { children: ReactNode; className?: string }) => {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = inner.current;
    const box = outer.current;
    if (!el || !box || typeof ResizeObserver === 'undefined' || typeof box.animate !== 'function') return;
    let h = el.offsetHeight;
    let w = el.offsetWidth;
    let run: Animation | null = null;
    const ro = new ResizeObserver(() => {
      const [nh, nw] = [el.offsetHeight, el.offsetWidth];
      const from = run ? box.offsetHeight : h;
      const still = nw === w && Math.abs(nh - h) > 1;
      [h, w] = [nh, nw];
      const ms = motionMs('--dur-fade');
      if (!still || !ms) return;
      run?.cancel();
      run = box.animate([{ height: `${from}px` }, { height: `${nh}px` }], { duration: ms, easing: 'cubic-bezier(0, 0, 0.2, 1)' });
      box.style.overflow = 'clip';
      run.onfinish = run.oncancel = () => {
        run = null;
        box.style.overflow = '';
      };
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      run?.cancel();
    };
  }, []);
  return (
    <div ref={outer} className={className}>
      <div ref={inner}>{children}</div>
    </div>
  );
};
