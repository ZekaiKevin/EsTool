// 极简 hash 路由 + 原生 View Transitions。
//
// 动画逻辑按“层级”决定，而不是每次切页都一样：
//   平级（侧边栏里的今日 / 默写 / 变位 / 语法 …）  → 侧边栏不动，高亮块滑到新位置；内容按列表方向轻轻落定
//   往深处走（设置 → 答题 → 结果）                  → 新页从右边推进来，侧边栏收起
//   往回走（退出、浏览器后退、再点一次顶栏图标）      → 完全反向
//   同一页里换题                                   → 只有题卡滑动，输入框不动
//   同一页里换分页（语法：模拟考试 ⇄ 专项练习）      → 标题和切换按钮不动，只有下面的内容跟着滑块方向左右滑
//   换深浅色                                       → 整页一次淡过去
// 时长、曲线和其余控件的动法见 docs/motion.md。
// 新的切换总会立刻打断还没播完的动画（连点、连按 Enter 不用等）。
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

export type NavKind = 'lateral' | 'forward' | 'back' | 'card' | 'judge' | 'tab' | 'theme';

const parse = (): string => {
  const h = location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h : '/';
};

/** 页面层级：侧边栏里的页面都是 1，答题页 2，结果页 3。 */
export const depth = (route: string) => (route.startsWith('/result/') ? 3 : /\/(quiz|exam|prep)$/.test(route) ? 2 : 1);

/** 侧边栏顺序：平级切换时决定内容从哪边落定。 */
export const SECTIONS = ['/', '/vocab', '/verb', '/grammar', '/listen', '/read', '/translate', '/bank', '/mistakes', '/library', '/settings'] as const;
export const sectionIndex = (route: string) => {
  if (route === '/') return 0;
  return SECTIONS.findIndex((s, i) => i > 0 && (route === s || route.startsWith(`${s}/`)));
};

const classify = (from: string, to: string): NavKind => {
  const a = depth(from);
  const b = depth(to);
  return b > a ? 'forward' : b < a ? 'back' : 'lateral';
};

const direction = (from: string, to: string) => (sectionIndex(to) < sectionIndex(from) ? -1 : 1);
const distance = (from: string, to: string) => Math.abs(sectionIndex(to) - sectionIndex(from)) || 1;

let current = parse();
/** 最后一次要去的页面。转场要先拍下旧画面才换页，这中间又点了别处时，得和它比，不能和还没换掉的 current 比 */
let wanted = current;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

type VT = { finished: Promise<void>; ready?: Promise<void>; updateCallbackDone?: Promise<void>; skipTransition?: () => void };
type DocWithVT = Document & { startViewTransition?: (cb: () => void) => VT };
let active: VT | null = null;

const reducedMotion = () => {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/** 在 View Transition 中同步更新界面；不支持或用户要求减少动态效果时直接切换。 */
/** pane：同一页里不止一块会左右滑时，指定滑哪一块（对应 app.css 里的 data-pane） */
export const withTransition = (update: () => void, kind: NavKind = 'lateral', dir: 1 | -1 = 1, dist = 1, pane = '') => {
  const doc = document as DocWithVT;
  if (active?.skipTransition) {
    try {
      active.skipTransition();
    } catch {
      /* ignore */
    }
  }
  if (!doc.startViewTransition || reducedMotion() || document.visibilityState !== 'visible') {
    update();
    return;
  }
  const root = document.documentElement;
  root.dataset.nav = kind;
  root.dataset.pane = pane;
  root.style.setProperty('--vt-dir', String(dir));
  // 跨过几个栏目：滚得稍久一点、更模糊一点，像老虎机转过了几格
  root.style.setProperty('--vt-dist', String(Math.max(1, Math.min(6, dist))));
  try {
    const vt = doc.startViewTransition(() => flushSync(update));
    active = vt;
    // 被下一次导航打断时 ready 会以 “Transition was skipped” 拒绝，属正常情况，不当成错误
    vt.ready?.catch(() => {});
    vt.updateCallbackDone?.catch(() => {});
    vt.finished
      .catch(() => {})
      .finally(() => {
        if (active !== vt) return;
        active = null;
        // 换主题时停掉的变色过渡要还回来
        if (kind === 'theme') delete root.dataset.nav;
      });
  } catch {
    update();
  }
};

// 动画进行中按键：直接结束动画（DOM 已是新状态，输入照常进入新题），不让动画拖住手
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      if (!active?.skipTransition || e.key === 'Enter' || e.isComposing) return;
      try {
        active.skipTransition();
      } catch {
        /* ignore */
      }
    },
    true,
  );
}

// 历史记录里记一个序号：能判断“上一页是不是应用里的页面”，再点一次顶栏图标时才敢用 history.back()
const histIndex = (): number => {
  const st = history.state as { i?: number } | null;
  return typeof st?.i === 'number' ? st.i : 0;
};
try {
  if (typeof history.state?.i !== 'number') history.replaceState({ ...(history.state || {}), i: 0 }, '');
} catch {
  /* ignore */
}

// 转场播放时 Chrome 把所有点击都交给 <html>（覆盖层挡住了真实元素），连点侧边栏会丢掉第二下。
// 这里按坐标找到指针下面真正的控件，替它补发一次点击：新的点击立刻接管，不排队、不丢。
const CLICKABLE = 'a[href], button:not(:disabled), [role="button"], [role="radio"], [role="tab"], summary';
const pickAt = (x: number, y: number): HTMLElement | null => {
  let best: HTMLElement | null = null;
  let area = Infinity;
  for (const el of document.querySelectorAll<HTMLElement>(CLICKABLE)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const a = r.width * r.height;
    if (a < area) {
      area = a;
      best = el;
    }
  }
  return best;
};
if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    (e) => {
      if (!active || e.target !== document.documentElement || !e.isTrusted) return;
      const el = pickAt(e.clientX, e.clientY);
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      el.click();
    },
    true,
  );
}

/**
 * onCommit：在新页面真正提交的那一刻执行（转场已经拍下旧画面之后）。
 * 比如答完最后一题时清空会话——若提前清，旧画面会先闪一下“练习已结束”，进度条也飞不成结果环。
 */
export const navigate = (to: string, opts: { replace?: boolean; animate?: boolean; kind?: NavKind; dir?: 1 | -1; keepScroll?: boolean; onCommit?: () => void } = {}) => {
  if (to === wanted) return;
  wanted = to;
  const kind = opts.kind || classify(current, to);
  const dir = opts.dir ?? direction(current, to);
  const apply = () => {
    opts.onCommit?.();
    current = to;
    emit();
    if (!opts.keepScroll) window.scrollTo({ top: 0 });
  };
  try {
    if (opts.replace) history.replaceState({ i: histIndex() }, '', `#${to}`);
    else history.pushState({ i: histIndex() + 1 }, '', `#${to}`);
  } catch {
    /* file:// 某些环境不允许 pushState，忽略即可 */
  }
  if (opts.animate === false) apply();
  else withTransition(apply, kind, dir, distance(current, to));
};

/** 下一次 popstate 用的动画类型（比如“再点一次图标返回”要播返回动画，而不是平级淡入）。 */
let pendingKind: NavKind | null = null;

/** 返回上一页：上一条历史是应用内的就后退，否则回首页。 */
export const goBack = () => {
  if (histIndex() > 0) {
    pendingKind = 'back';
    history.back();
  } else navigate('/', { kind: 'back', replace: true });
};

export const isRouteActive = (route: string, to: string) => (to === '/' ? route === '/' : route === to || route.startsWith(`${to}/`));

/** 顶栏快捷图标：没打开就打开，已经打开就回到来的地方。 */
export const toggleRoute = (to: string) => {
  if (isRouteActive(current, to)) goBack();
  else navigate(to, { kind: 'forward' });
};

window.addEventListener('popstate', () => {
  const next = parse();
  const kind = pendingKind || classify(current, next);
  pendingKind = null;
  if (next === wanted) return;
  wanted = next;
  const dir = direction(current, next);
  const dist = distance(current, next);
  withTransition(() => {
    current = next;
    emit();
  }, kind, dir, dist);
});

export const useRoute = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
