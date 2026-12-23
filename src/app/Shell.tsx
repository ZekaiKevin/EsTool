import { useRef, type ReactNode } from 'react';
import { isRouteActive, navigate, toggleRoute } from './router';
import { useDerived, useSettings } from './hooks';
import { store } from '../lib/db/store';
import { mistakeCounts } from '../lib/db/stats';
import { cx } from '../components/ui';
import { ArchiveNudge } from '../features/settings/AutoArchive';
import { IconBook, IconGrid, IconHeadphones, IconOpenBook, IconTranslate, IconLines, IconMistake, IconPen, IconSettings, IconSun, IconMoon, IconMonitor, IconSpeaker, IconSpeakerOff, IconStack } from '../components/icons';

const NAV = [
  { to: '/', label: '今日', short: '今日', Icon: IconSun },
  { to: '/vocab', label: '单词默写', short: '默写', Icon: IconPen },
  { to: '/verb', label: '变位特训', short: '变位', Icon: IconGrid },
  { to: '/grammar', label: '语法练习', short: '语法', Icon: IconLines },
  { to: '/listen', label: '听力', short: '听力', Icon: IconHeadphones },
  { to: '/read', label: '阅读', short: '阅读', Icon: IconOpenBook },
  { to: '/translate', label: '翻译', short: '翻译', Icon: IconTranslate },
  { to: '/bank', label: '题库', short: '题库', Icon: IconStack },
  { to: '/mistakes', label: '错题本', short: '错题', Icon: IconMistake },
  { to: '/library', label: '词库', short: '词库', Icon: IconBook },
  { to: '/settings', label: '设置', short: '设置', Icon: IconSettings },
];

const isActive = isRouteActive;

// 侧边栏每一项的高度和间距：高亮块按这个步长滑动（与 h-11 / gap-0.5 对应）
const ITEM_H = 44;
const ITEM_GAP = 2;

/** 手机底栏放 8 个；题库、词库、设置在顶栏 */
const TABS = NAV.filter((n) => n.to !== '/bank').slice(0, 8);

const NavLink = ({ to, label, Icon, route, badge }: { to: string; label: string; Icon: typeof IconSun; route: string; badge?: number }) => {
  const active = isActive(route, to);
  return (
    <a
      href={`#${to}`}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'nav-item relative flex h-11 items-center gap-3 rounded-[10px] px-3 text-[15px] font-medium',
        active ? 'text-accent-strong' : 'text-ink-2 hover:bg-surface-2/70 hover:text-ink',
      )}
    >
      <Icon />
      <span className="flex-1">{label}</span>
      {!!badge && <span className="tabular rounded-full bg-bad-soft px-2 py-0.5 font-mono text-xs font-semibold text-bad">{badge}</span>}
    </a>
  );
};

/** 当前项的高亮块：一个元素在列表里滑动，而不是每一项各自亮灭。 */
const NavPill = ({ index }: { index: number }) => (
  <span
    aria-hidden
    className="nav-pill pointer-events-none absolute inset-x-0 top-0 h-11 rounded-[10px] bg-accent-soft"
    style={{ transform: `translateY(${Math.max(0, index) * (ITEM_H + ITEM_GAP)}px)`, opacity: index < 0 ? 0 : 1 }}
  />
);

/** 顶栏快捷图标：再点一次回到来的地方；打开时有高亮。 */
const HeaderLink = ({ to, label, route, children }: { to: string; label: string; route: string; children: ReactNode }) => {
  const active = isActive(route, to);
  return (
    <a
      href={`#${to}`}
      onClick={(e) => {
        e.preventDefault();
        toggleRoute(to);
      }}
      aria-label={active ? `${label}（再点一次返回）` : label}
      aria-current={active ? 'page' : undefined}
      title={active ? '返回' : label}
      className={cx('press grid size-10 place-items-center rounded-[10px]', active ? 'bg-accent-soft text-accent-strong' : 'text-ink-2 hover:bg-surface-2')}
    >
      {children}
    </a>
  );
};

const ThemeCycle = () => {
  const s = useSettings();
  const next = { system: 'light', light: 'dark', dark: 'system' } as const;
  const Icon = s.theme === 'dark' ? IconMoon : s.theme === 'light' ? IconSun : IconMonitor;
  const label = { system: '跟随系统', light: '浅色', dark: '深色' }[s.theme];
  return (
    <button
      type="button"
      onClick={() => store.updateSettings({ theme: next[s.theme] })}
      aria-label={`主题：${label}（点击切换）`}
      title={`主题：${label}`}
      className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-2 hover:bg-surface-2"
    >
      <Icon />
    </button>
  );
};

const SoundToggle = () => {
  const s = useSettings();
  return (
    <button
      type="button"
      onClick={() => store.updateSettings({ sound: !s.sound })}
      aria-pressed={s.sound}
      aria-label={s.sound ? '音效已开启' : '音效已关闭'}
      title={s.sound ? '音效已开启' : '音效已关闭'}
      className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-2 hover:bg-surface-2"
    >
      {s.sound ? <IconSpeaker /> : <IconSpeakerOff />}
    </button>
  );
};

export const LibrarySelect = ({ className }: { className?: string }) => {
  const s = useSettings();
  return (
    <label className={cx('flex flex-col gap-1.5', className)}>
      <span className="text-xs text-ink-3">当前词库</span>
      <select
        value={s.currentLibraryId}
        onChange={(e) => store.updateSettings({ currentLibraryId: e.target.value })}
        className="min-h-11 w-full cursor-pointer appearance-none rounded-[10px] border border-line-strong bg-surface bg-[length:14px] bg-[right_12px_center] bg-no-repeat pr-9 pl-3 text-sm font-medium text-ink"
        style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")` }}
      >
        {store.libraries.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
};

export const Shell = ({ route, children }: { route: string; children: ReactNode }) => {
  const counts = useDerived(() => mistakeCounts(store));
  const lib = useDerived(() => store.parsedLibrary(store.currentLibrary));
  const tabIndex = TABS.findIndex((n) => isActive(route, n.to));
  // 打开不在标签栏里的页面（词库 / 设置）时高亮块原地淡出，回来时从原地淡入，不从第一格滑过来
  const lastTab = useRef(Math.max(0, tabIndex));
  if (tabIndex >= 0) lastTab.current = tabIndex;
  return (
    <div className="min-h-dvh lg:flex">
      <nav aria-label="主导航" style={{ viewTransitionName: 'nav-rail' }} className="sticky top-0 hidden h-dvh w-[248px] self-start shrink-0 flex-col gap-7 overflow-y-auto border-r border-line bg-surface px-4 py-7 lg:flex">
        <a
          href="#/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
          className="flex items-center gap-2.5 px-2"
        >
          <span aria-hidden className="grid size-9 place-items-center rounded-[10px] bg-accent font-display text-[21px] font-bold text-accent-ink">ñ</span>
          <span className="flex flex-col leading-tight">
            <span className="text-base font-bold text-ink">西语助手</span>
            <span className="text-xs text-ink-3">EEE4 / EEE8 备考</span>
          </span>
        </a>
        <div className="relative flex flex-col gap-0.5">
          <NavPill index={NAV.findIndex((n) => isActive(route, n.to))} />
          {NAV.map((n) => (
            <NavLink key={n.to} {...n} route={route} badge={n.to === '/mistakes' ? counts.total : undefined} />
          ))}
        </div>
        <div className="mt-auto flex flex-col gap-3 rounded-2xl bg-bg p-3.5">
          <ArchiveNudge />
          <LibrarySelect />
          <span className="tabular text-xs text-ink-3">
            {lib.lessons.length} 课、{lib.words.length.toLocaleString()} 词、{lib.verbs.length} 个动词
          </span>
          <div className="-mx-1 flex gap-1 border-t border-line pt-2">
            <ThemeCycle />
            <SoundToggle />
          </div>
        </div>
      </nav>

      <header style={{ viewTransitionName: 'nav-top' }} className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/85 px-4 py-2.5 backdrop-blur-md lg:hidden">
        <span className="flex items-center gap-2">
          <span aria-hidden className="grid size-8 place-items-center rounded-[9px] bg-accent font-display text-lg font-bold text-accent-ink">ñ</span>
          <span className="font-bold">西语助手</span>
        </span>
        <span className="flex items-center gap-0.5">
          <ThemeCycle />
          <HeaderLink to="/bank" label="题库" route={route}>
            <IconStack />
          </HeaderLink>
          <HeaderLink to="/library" label="词库" route={route}>
            <IconBook />
          </HeaderLink>
          <HeaderLink to="/settings" label="设置" route={route}>
            <IconSettings />
          </HeaderLink>
        </span>
      </header>

      <main className="min-w-0 flex-1 px-4 pt-6 pb-28 sm:px-8 lg:px-12 lg:pt-10 lg:pb-16">
        <div className="mx-auto w-full max-w-[1100px]">{children}</div>
      </main>

      <nav aria-label="主导航" style={{ viewTransitionName: 'nav-tabs' }} className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-8 border-t border-line bg-surface/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
        <span
          aria-hidden
          className="tab-pill pointer-events-none absolute top-[5px] left-0 flex h-7 w-1/8 justify-center"
          style={{ transform: `translateX(${lastTab.current * 100}%)`, opacity: tabIndex < 0 ? 0 : 1 }}
        >
          <span className={cx('tab-pill-dot h-7 w-10 rounded-full bg-accent-soft', tabIndex < 0 && 'scale-75')} />
        </span>
        {TABS.map(({ to, short, Icon }) => {
          const active = isActive(route, to);
          return (
            <a
              key={to}
              href={`#${to}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(to);
              }}
              aria-current={active ? 'page' : undefined}
              className={cx('press relative flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] transition-colors duration-200', active ? 'font-semibold text-accent-strong' : 'text-ink-3')}
            >
              <Icon size={20} />
              {short}
              {to === '/mistakes' && counts.total > 0 && <span className="absolute top-2 right-[calc(50%-18px)] size-2 rounded-full bg-bad" aria-label={`${counts.total} 个错题`} />}
            </a>
          );
        })}
      </nav>
    </div>
  );
};
