import { useState, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { useCurrentLibrary, useDerived } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { activeDays, lessonMastery, streakDays, todayQueue, tone, weakPoints, weekActivity } from '../../lib/db/stats';
import { Button, Card, Notice, SectionTitle, cx, toneBg, toneText } from '../../components/ui';
import { IconArrowRight, IconChevronRight, IconFlame } from '../../components/icons';
import { REVIEW_MAX, buildMultiReviewSession, buildReviewSession } from '../vocab/build';
import { ResumeStrip, useReviewLeft } from '../shared/ResumeStrip';
import { openSession, openWeak } from '../shared/launch';
import { openMistakes } from '../mistakes/MistakeBook';
import { useEnterToStart } from '../shared/setupParts';
import { TENSES } from '../../lib/spanish/verbs';
import { corpusNow, corpusStore } from '../../lib/read/corpus';
import { bank } from '../../lib/bank/store';
import { useBank } from '../bank/SourceCard';

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Buenas noches.' : h < 12 ? 'Buenos días.' : h < 20 ? 'Buenas tardes.' : 'Buenas noches.';
};

const dateLabel = () => {
  const d = new Date();
  const w = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${w}`;
};

const MIGRATION_SEEN = 'xiyu_migration_seen';

export const Home = () => {
  const lib = useCurrentLibrary();
  const queue = useDerived(() => todayQueue(store, lib), [lib]);
  const lessons = useDerived(() => lessonMastery(store, lib), [lib]);
  const weak = useDerived(() => weakPoints(store));
  const days = useDerived(() => activeDays(store));
  const streak = streakDays(days);
  const week = weekActivity(days);
  const verbCount = lib.verbs.filter((v) => !v.isVerbPhrase).length;
  // 已经加载过的语料库 / 句库才显示数量（首页不为这个去读大文件）
  useSyncExternalStore(corpusStore.subscribe, corpusStore.version);
  useBank();
  const corpusN = corpusNow()?.articles.length || 0;
  const bankN = bank.list('trans').length;
  const lastListen = useDerived(() => store.sessions.find((s) => s.kind === 'listen' && s.listen) || null);
  const [showMigration, setShowMigration] = useState(() => {
    try {
      return !!store.migration && localStorage.getItem(MIGRATION_SEEN) !== String(store.migration.at);
    } catch {
      return false;
    }
  });
  const total = queue.due.length + queue.fresh.length;
  const doneToday = useDerived(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return new Set(store.logs.filter((l) => l.k === 'vocab' && l.lib === lib.lib.id && l.t >= start.getTime()).map((l) => l.id)).size;
  }, [lib]);
  const group = Math.min(total, REVIEW_MAX);
  const minutes = Math.max(1, Math.round((group * 14) / 60));
  /** 别的词库里到期的（不带新词） */
  const others = useDerived(
    () =>
      store.libraries
        .filter((l) => l.id !== lib.lib.id)
        .map((l) => ({ p: store.parsedLibrary(l), queue: { ...todayQueue(store, store.parsedLibrary(l)), fresh: [] } }))
        .filter((x) => x.queue.due.length),
    [lib],
  );
  const othersDue = others.reduce((n, x) => n + x.queue.due.length, 0);

  // 主按钮：没做完的今日复习接着做；做完了就练最弱的一项
  const left = useReviewLeft();
  const main = left
    ? { label: `继续今日复习 ${left.done} / ${left.total}`, run: () => navigate('/vocab/quiz') }
    : total > 0
      ? { label: '开始今日复习', run: () => void openSession(buildReviewSession(queue, lib)) }
      : weak[0]
        ? { label: `练${/^[A-Za-z]/.test(weak[0].name) ? ' ' : ''}${weak[0].name}`, run: () => openWeak(weak[0]) }
        : null;
  useEnterToStart(() => main?.run(), !!main);

  const m = store.migration?.stats;

  return (
    <div className="flex flex-col gap-7">
      {/* 手机上“连续 N 天”和日期一行，不单独占一行 */}
      <header className="intro grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 sm:items-end">
        <span className="text-sm text-ink-3">{dateLabel()}</span>
        <h1 className="col-span-2 font-display text-[40px] leading-none font-bold tracking-[-0.02em] max-sm:order-last sm:col-span-1 sm:row-start-2 sm:text-[44px]" lang="es">
          {greeting()}
        </h1>
        {streak > 0 && (
          <div className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3 pl-1 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:gap-2.5 sm:py-2 sm:pr-4 sm:pl-2.5">
            <span aria-hidden className="grid size-6 place-items-center rounded-full bg-stem text-stem-ink sm:size-7">
              <IconFlame size={15} />
            </span>
            <span className="text-[13px] sm:text-sm">
              连续 <b className="tabular font-mono">{streak}</b> 天
            </span>
          </div>
        )}
      </header>

      {showMigration && m && (
        <Notice
          tone="ok"
          action={
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                try {
                  localStorage.setItem(MIGRATION_SEEN, String(store.migration!.at));
                } catch {
                  /* ignore */
                }
                setShowMigration(false);
              }}
            >
              知道了
            </Button>
          }
        >
          已迁移旧版数据：错题 {m.vocabMistakes + m.verbMistakes + m.aiMistakes} 题{m.libraries ? `、自定义词库 ${m.libraries} 套` : ''}
        </Notice>
      )}
      {!store.persistent && <Notice tone="warn">{store.temporary ? '临时使用中，练习不会保存' : '此浏览器无法保存数据（可能处于无痕模式）'}</Notice>}
      {store.broken.length > 0 && (
        <Notice
          tone="warn"
          action={
            <Button size="sm" variant="ghost" onClick={() => store.dropBroken()}>
              删除
            </Button>
          }
        >
          {store.broken.length} 条记录已损坏，无法读取
        </Notice>
      )}

      <section aria-labelledby="today-h" className="intro flex flex-wrap gap-5">
        <div className="flex min-w-0 flex-[2_1_440px] flex-col gap-7 rounded-[22px] bg-hero p-7 text-hero-ink sm:p-8">
          <div className="flex flex-wrap justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <h2 id="today-h" className="text-[15px] font-medium text-hero-ink-2">
                今日复习
              </h2>
              {total > 0 ? (
                <div className="flex items-baseline gap-2.5">
                  <span style={{ viewTransitionName: 'count' }} className="tabular font-display text-[88px] leading-[0.9] font-bold tracking-[-0.04em]">
                    {total}
                  </span>
                  <span className="text-lg text-hero-ink-2">个词</span>
                </div>
              ) : (
                <p className="max-w-sm pt-2 text-2xl leading-snug font-bold">今日复习已完成</p>
              )}
            </div>
            {total > 0 && (
              <ul className="flex flex-col gap-2 pt-2 text-sm text-hero-ink-2">
                <li className="flex items-center gap-2">
                  <span aria-hidden className="size-2 rounded-full bg-hero-accent" />
                  到期复习 {queue.due.length}
                </li>
                <li className="flex items-center gap-2">
                  <span aria-hidden className="size-2 rounded-full bg-[#F2C14E]" />
                  新词{queue.newLesson ? ` · 第 ${queue.newLesson} 课` : ''} {queue.fresh.length}
                </li>
                {queue.mistakesDue > 0 && (
                  <li className="flex items-center gap-2">
                    <span aria-hidden className="size-2 rounded-full bg-[#FF9A7A]" />
                    其中错题 {queue.mistakesDue}
                  </li>
                )}
              </ul>
            )}
          </div>
          {total > 0 && (
            <div className="flex flex-col gap-2">
              {/* 点开始后，这条线会变成答题页顶部的进度条 */}
              <div style={{ viewTransitionName: 'plan-bar' }} className="h-1.5 overflow-hidden rounded-full bg-hero-track" role="progressbar" aria-label="今日复习进度" aria-valuemin={0} aria-valuemax={doneToday + total} aria-valuenow={doneToday}>
                <div className="bar h-1.5 rounded-full bg-hero-accent" style={{ width: `${(doneToday / Math.max(1, doneToday + total)) * 100}%` }} />
              </div>
              {doneToday > 0 && <span className="tabular text-xs text-hero-ink-2">今日已练 {doneToday}</span>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            {main && (
              <Button variant="hero" size="lg" kbd="Enter" onClick={main.run} className="max-sm:w-full">
                {main.label}
              </Button>
            )}
            {othersDue > 0 && (
              <button type="button" onClick={() => void openSession(buildMultiReviewSession(others))} className="press min-h-12 cursor-pointer rounded-[14px] border border-hero-track px-4 text-[15px] font-semibold hover:bg-hero-track max-sm:w-full">
                其他词库到期 <span className="tabular font-mono">{othersDue}</span>
              </button>
            )}
            {total > 0 && !left && (
              <span className="tabular text-sm text-hero-ink-2 max-sm:order-first max-sm:w-full sm:ml-auto">
                {total > group ? `本组 ${group} 个 · ` : ''}约 {minutes} 分钟
              </span>
            )}
          </div>
          <ol aria-label="本周完成情况" className="mt-auto grid grid-cols-7 gap-2">
            {week.map((d) => (
              <li key={d.label} className="flex flex-col items-center gap-1.5">
                <span className={cx('h-1.5 w-full rounded-full', d.done ? 'bg-hero-accent' : d.today ? 'bg-hero-track' : 'bg-hero-track/60')} />
                <span className={cx('text-xs', d.today ? 'font-bold text-hero-ink' : 'text-hero-ink-2')}>
                  {d.label}
                  {d.done ? ' ✓' : ''}
                  {d.today && !d.done && <span className="hidden sm:inline"> 今天</span>}
                </span>
              </li>
            ))}
          </ol>
        </div>

        {/* 还没有练习数据时不占位，今日复习卡片铺满整行 */}
        {weak.length > 0 && (
        <Card className="flex min-w-0 flex-[1_1_300px] flex-col gap-2 p-6 sm:p-7">
          <div className="flex items-baseline justify-between pb-1">
            <h2 className="text-[17px] font-bold">薄弱点</h2>
            <span className="text-[13px] text-ink-3">近 14 天</span>
          </div>
          {/* 点一行直接开一组 */}
          <ul className="-mx-3 flex flex-col">
            {weak.map((w) => {
              const t = tone(w.pct);
              return (
                <li key={w.key}>
                  <button type="button" onClick={() => openWeak(w)} aria-label={`练 ${w.name}，正确率 ${w.pct}%`} className="press group flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-surface-2/70">
                    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="flex justify-between gap-3 text-sm">
                        <span className="font-medium">{w.name}</span>
                        <span className={cx('tabular font-mono font-semibold', toneText(t))}>{w.pct}%</span>
                      </span>
                      <span className="block h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <span className={cx('bar block h-1.5 rounded-full', toneBg(t))} style={{ width: `${w.pct}%` }} />
                      </span>
                      <span className="truncate text-xs text-ink-3">{w.note}</span>
                    </span>
                    <IconChevronRight size={16} className="shrink-0 text-ink-3 group-hover:text-ink" />
                  </button>
                </li>
              );
            })}
          </ul>
          <a
            href="#/mistakes"
            onClick={(e) => {
              e.preventDefault();
              openMistakes(weak[0].kind);
            }}
            className="press mt-auto inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent"
          >
            打开错题本 <IconArrowRight size={16} />
          </a>
        </Card>
        )}
      </section>

      <ResumeStrip />

      <section aria-labelledby="modes-h" className="intro flex flex-col gap-3.5">
        <SectionTitle id="modes-h">练习模式</SectionTitle>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {[
            { to: '/vocab', word: 'despertarse', name: '单词默写', foot: lib.lessons.length ? `第 ${lib.lessons[0]}–${lib.lessons[lib.lessons.length - 1]} 课 · ${lib.words.length.toLocaleString()} 词` : '暂无单词' },
            { to: '/verb', word: 'advirtamos', name: '变位特训', foot: `${verbCount} 个动词 · ${TENSES.length} 种时态` },
            { to: '/grammar', word: 'se casó ___', name: '语法练习', foot: 'AI 生成 · 专四 / 专八' },
            { to: '/listen', word: '¿Me oyes?', name: '听力', foot: lastListen ? `DELE A2 / B1 · 上次 ${lastListen.right} / ${lastListen.total}` : 'DELE A2 / B1 · 期末' },
            { to: '/read', word: 'según el autor', name: '阅读', foot: `DELE / 专四 / 专八${corpusN ? ` · 文章 ${corpusN} 篇` : ''}` },
            { to: '/translate', word: 'si hubiera…', name: '翻译', foot: `中译西 / 西译中${bankN ? ` · 题库 ${bankN} 题` : ''}` },
          ].map((c) => (
            <a
              key={c.to}
              href={`#${c.to}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(c.to);
              }}
              className="lift press flex min-w-0 flex-col gap-2 rounded-[18px] border border-line bg-surface p-4 text-ink sm:gap-3.5 sm:p-6"
            >
              <div className="flex items-center justify-between gap-2 sm:gap-3">
                <span lang="es" className="truncate font-display text-[19px] font-bold tracking-[-0.02em] sm:text-[28px]">
                  {c.word}
                </span>
                <IconArrowRight className="hidden shrink-0 text-ink-3 sm:block" />
              </div>
              <span className="text-[15px] font-bold sm:text-[17px]">{c.name}</span>
              <span className="tabular border-t border-surface-2 pt-2 text-[12px] leading-snug text-ink-3 sm:pt-3 sm:text-[13px]">{c.foot}</span>
            </a>
          ))}
        </div>
      </section>

      {lessons.length > 0 && (
        <section aria-labelledby="lessons-h" className="intro flex flex-col gap-3.5">
          <SectionTitle id="lessons-h">各课掌握度</SectionTitle>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2.5">
            {lessons.map((l) => {
              const t = tone(l.pct);
              return (
                <button
                  key={l.lesson}
                  type="button"
                  onClick={() => {
                    const { multiLib } = store.settings.vocab;
                    store.updateSettings({ vocab: { lessonFrom: l.lesson, lessonTo: l.lesson, ranges: { [lib.lib.id]: [l.lesson, l.lesson] }, scope: 'lessons', ...(multiLib ? { libIds: [lib.lib.id] } : {}) } });
                    navigate('/vocab');
                  }}
                  title={l.seen ? `已学 ${l.seen}/${l.total} 词` : `${l.total} 词，未学`}
                  className="lift press flex cursor-pointer flex-col gap-2.5 rounded-xl border border-line bg-surface p-3.5 text-left"
                >
                  <span className="flex items-baseline justify-between">
                    <span className="text-[13px] text-ink-3">第 {l.lesson} 课</span>
                    <span className={cx('tabular font-mono text-[13px] font-semibold', toneText(t))}>{l.pct === null ? '—' : `${l.pct}%`}</span>
                  </span>
                  <span className="h-1 overflow-hidden rounded-full bg-surface-2">
                    <span className={cx('bar block h-1', toneBg(t))} style={{ width: `${l.pct ?? 0}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
