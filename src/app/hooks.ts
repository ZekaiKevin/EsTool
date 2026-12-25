import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { withTransition } from './router';
import { store, type ParsedLibrary } from '../lib/db/store';
import type { Settings } from '../lib/db/types';

/** 订阅数据仓库：任何写入都会让组件重新渲染。 */
export const useStoreVersion = () => useSyncExternalStore(store.subscribe, store.getVersion);

export const useSettings = (): Settings => {
  useStoreVersion();
  return store.settings;
};

export const useCurrentLibrary = (): ParsedLibrary => {
  const v = useStoreVersion();
  const lib = store.currentLibrary;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => store.parsedLibrary(lib), [lib, v]);
};

/** 按依赖重算派生数据（store 版本变化时也重算）。 */
export const useDerived = <T,>(fn: () => T, deps: unknown[] = []): T => {
  const v = useStoreVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(fn, [v, ...deps]);
};

export const useMediaQuery = (query: string) => {
  const [match, setMatch] = useState(() => (typeof matchMedia === 'function' ? matchMedia(query).matches : false));
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
};

/** 把 settings.theme 应用到 <html data-theme>，并镜像一份到 localStorage 供首屏脚本使用。 */
export const useApplyTheme = (pref: Settings['theme']) => {
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  useLayoutEffect(() => {
    const next = pref === 'dark' || (pref === 'system' && systemDark) ? 'dark' : 'light';
    const root = document.documentElement;
    // 第一次直接定下来；之后整页一起淡过去，不让底色、卡片、文字各变各的
    if (root.dataset.theme && root.dataset.theme !== next && document.readyState === 'complete') withTransition(() => void (root.dataset.theme = next), 'theme');
    else root.dataset.theme = next;
    try {
      localStorage.setItem('xiyu_theme', pref);
    } catch {
      /* ignore */
    }
  }, [pref, systemDark]);
};

/** 计时器：返回从挂载起经过的毫秒数的 ref。 */
export const useStartedAt = () => useRef(Date.now());

/** 自动聚焦（切题时的短延迟，等动画开始后再聚焦，避免滚动跳动）。 */
export const useAutoFocus = <T extends HTMLElement>(deps: unknown[], delay = 60) => {
  const ref = useRef<T>(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus({ preventScroll: true }), delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
};
