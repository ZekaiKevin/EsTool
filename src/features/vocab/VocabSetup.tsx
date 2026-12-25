import { useEffect, useMemo, useState } from 'react';
import { navigate } from '../../app/router';
import { useCurrentLibrary, useDerived, useSettings } from '../../app/hooks';
import { setActiveSession } from '../../app/session';
import { store, vocabCardId } from '../../lib/db/store';
import { lessonMastery, todayQueue } from '../../lib/db/stats';
import { getVocabCategory, POS_LABELS, type PosCategory, type Word } from '../../lib/spanish/vocab';
import type { VocabMode, VocabPrefs } from '../../lib/db/types';
import { Card, Segmented, Switch, cx, toast } from '../../components/ui';
import { SmoothHeight } from '../../components/motion';
import { PageHeader, RecentSessions } from '../shared/common';
import { ResumeStrip, mayReplace } from '../shared/ResumeStrip';
import { CheckChip, LessonStrip, RadioCards, SectionHead, SummaryPanel, useEnterToStart } from '../shared/setupParts';
import { REVIEW_MAX, buildMultiReviewSession, buildVocabSession, lessonRangeLabel, newWordsLeftToday } from './build';
import { Pills } from '../listen/ListenStart';
import type { ParsedLibrary } from '../../lib/db/store';

const POS_KEYS = Object.keys(POS_LABELS) as PosCategory[];

const DIRS: { value: VocabPrefs['direction']; name: string }[] = [
  { value: 'cn_to_es', name: '中 → 西' },
  { value: 'es_to_cn', name: '西 → 中' },
  { value: 'mixed', name: '混合' },
];

const MODES: { value: VocabMode; name: string; demo: string }[] = [
  { value: 'type', name: '默写', demo: '写出答案' },
  { value: 'choice', name: '选择', demo: '四选一' },
];


/** 一本词库的课次选择（多选词库时每本一条） */
const LessonPicker = ({
  x,
  range,
  onRange,
  anchor,
  onAnchor,
  title,
}: {
  x: ParsedLibrary;
  range: [number, number];
  onRange: (f: number, t: number) => void;
  anchor: number | null;
  onAnchor: (n: number | null) => void;
  title: string;
}) => {
  const mastery = useDerived(() => lessonMastery(store, x), [x]);
  const [lo, hi] = [Math.min(...range), Math.max(...range)];
  const pending = anchor !== null;
  const rangeWords = x.lessons.filter((l) => l >= lo && l <= hi).reduce((n, l) => n + x.vocab[l].length, 0);
  const rangeUnseen = mastery.filter((m) => m.lesson >= lo && m.lesson <= hi).reduce((n, m) => n + (m.total - m.seen), 0);
  const last = mastery.filter((m) => m.seen > 0).map((m) => m.lesson);
  const lastSeen = last.length ? last[last.length - 1] : null;
  const firstLesson = x.lessons[0];
  const lastLesson = x.lessons[x.lessons.length - 1];
  const quick = [
    ...(lastSeen ? [{ label: `最近一课 · 第 ${lastSeen} 课`, f: lastSeen, t: lastSeen }] : []),
    ...(lastSeen && lastSeen > firstLesson ? [{ label: `已学 · ${firstLesson}–${lastSeen} 课`, f: firstLesson, t: lastSeen }] : []),
    ...(x.lessons.length > 1 ? [{ label: `全部 ${x.lessons.length} 课`, f: firstLesson, t: lastLesson }] : []),
  ];
  const pick = (n: number) => {
    if (anchor === null) {
      onAnchor(n);
      onRange(n, n);
    } else {
      onRange(anchor, n);
      onAnchor(null);
    }
  };
  return (
    <div className="flex flex-col gap-3.5">
      <SectionHead
        title={title}
        aside={
          <div className="flex flex-wrap gap-1.5">
            {quick.map((q) => {
              const on = !pending && lo === q.f && hi === q.t;
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    onAnchor(null);
                    onRange(q.f, q.t);
                  }}
                  className={cx('press min-h-8 cursor-pointer rounded-full border px-3 text-[13px] font-medium', on ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong bg-surface text-ink-2 hover:text-ink')}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        }
      >
        <span aria-live="polite" className="text-[15px] font-semibold text-accent-strong">
          {lessonRangeLabel(lo, hi)}
        </span>
        {pending ? (
          <span className="flex items-center gap-1.5 text-[13px] text-accent-strong">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
            选择终点课 · Esc 取消
          </span>
        ) : (
          <span className="text-[13px] text-ink-3">
            {rangeWords} 词{rangeUnseen && rangeUnseen < rangeWords ? ` · ${rangeUnseen} 未学` : ''}
          </span>
        )}
      </SectionHead>
      {x.lessons.length ? (
        <LessonStrip cells={mastery.map((m) => ({ lesson: m.lesson, words: m.total, pct: m.pct }))} from={range[0]} to={range[1]} anchor={anchor} onPick={pick} onCancel={() => onAnchor(null)} />
      ) : (
        <p className="text-sm text-ink-3">词库中没有单词</p>
      )}
    </div>
  );
};

export const VocabSetup = () => {
  const s = useSettings();
  const p = s.vocab;
  const lib = useCurrentLibrary();
  const all = useDerived(() => store.libraries.map((l) => store.parsedLibrary(l)));
  /** 正在选终点课的是哪本词库的哪一课 */
  const [anchor, setAnchor] = useState<{ id: string; n: number } | null>(null);
  const set = (patch: Partial<VocabPrefs>) => store.updateSettings({ vocab: patch });
  const mode: VocabMode = p.mode === 'choice' ? 'choice' : 'type';

  // 旧版的“加练词库”：转成多选这两本
  useEffect(() => {
    if (p.extraLibraryId && !p.libIds.length && store.libraries.some((l) => l.id === p.extraLibraryId)) set({ multiLib: true, libIds: [lib.lib.id, p.extraLibraryId], extraLibraryId: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chosen = p.multiLib ? p.libIds.filter((id) => all.some((x) => x.lib.id === id)) : [];
  const libs = chosen.length ? all.filter((x) => chosen.includes(x.lib.id)) : [lib];
  const libKey = libs.map((x) => x.lib.id).join('+');
  const multi = libs.length > 1;

  // 错题范围另选词库：和错题本一致，有错词的默认都算；在这里去掉哪本，不影响按课选的
  const inBook = p.scope === 'mistakes';
  const [skipped, setSkipped] = useState<string[]>([]);
  const wrongWords = useDerived(() => new Map(all.map((x) => [x.lib.id, x.words.filter((w) => (store.cards.get(vocabCardId(x.lib.id, w.entryId))?.wrong || 0) > 0)])));
  const wrongOf = (x: ParsedLibrary) => wrongWords.get(x.lib.id) ?? [];
  const wrongLibs = all.filter((x) => wrongOf(x).length > 0);
  const kept = wrongLibs.filter((x) => !skipped.includes(x.lib.id));
  const bookLibs = kept.length ? kept : wrongLibs;
  const sumWrong = (list: ParsedLibrary[]) => list.reduce((n, x) => n + wrongOf(x).length, 0);
  const shownLibs = inBook ? bookLibs : libs;

  /** 每本词库的课次范围（超出这本词库的课号收回来） */
  const rangeOf = (x: ParsedLibrary): [number, number] => {
    const first = x.lessons[0] ?? 1;
    const lastL = x.lessons[x.lessons.length - 1] ?? 1;
    const r = p.ranges?.[x.lib.id] ?? (x.lib.id === lib.lib.id ? [p.lessonFrom, p.lessonTo] : [first, lastL]);
    const clamp = (n: number) => Math.min(lastL, Math.max(first, n));
    return [clamp(r[0]), clamp(r[1])];
  };
  const setRange = (id: string, f: number, t: number) => set({ ranges: { ...p.ranges, [id]: [f, t] }, ...(id === lib.lib.id ? { lessonFrom: f, lessonTo: t } : {}) });

  const pickLib = (id: string) => {
    setAnchor(null);
    if (inBook) {
      const on = bookLibs.some((x) => x.lib.id === id);
      if (!on || bookLibs.length > 1) setSkipped(wrongLibs.filter((x) => (x.lib.id === id ? on : !bookLibs.includes(x))).map((x) => x.lib.id));
      return;
    }
    if (!p.multiLib) return store.updateSettings({ currentLibraryId: id });
    const cur = libs.map((x) => x.lib.id);
    const next = cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id];
    set({ libIds: next });
  };

  const queues = useDerived(() => libs.map((x) => ({ p: x, queue: todayQueue(store, x) })), [libKey]);
  const due = queues.reduce((n, q) => n + q.queue.due.length, 0);
  const freshAll = queues.reduce((n, q) => n + q.queue.fresh.length, 0);
  const fresh = multi ? Math.min(freshAll, newWordsLeftToday()) : freshAll;
  const reviewTotal = due + fresh;
  const mistakeWords = sumWrong(bookLibs);
  const pending = anchor !== null;

  // 当前范围内的词
  const inRange = useMemo<Word[]>(() => {
    if (p.scope === 'mistakes') return bookLibs.flatMap(wrongOf);
    if (p.scope === 'review') return queues.flatMap((q) => [...q.queue.due.map((d) => d.word), ...q.queue.fresh]);
    return libs.flatMap((x) => {
      const [f, t] = rangeOf(x);
      return x.lessons.filter((l) => l >= Math.min(f, t) && l <= Math.max(f, t)).flatMap((l) => x.vocab[l]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.scope, p.ranges, p.lessonFrom, p.lessonTo, libKey, skipped, wrongWords, queues]);

  const posCounts = useMemo(() => {
    const c: Record<PosCategory, number> = { verb: 0, noun: 0, adj: 0, adv: 0, phrase: 0, other: 0 };
    for (const w of inRange) c[getVocabCategory(w.type)]++;
    return c;
  }, [inRange]);

  const available = p.scope === 'review' ? reviewTotal : inRange.filter((w) => p.pos[getVocabCategory(w.type)]).length;
  const total = p.scope === 'review' ? reviewTotal : p.count === 'all' ? available : Math.min(p.count, available);
  const onPos = POS_KEYS.filter((k) => p.pos[k]);
  const allPos = onPos.length === POS_KEYS.length;

  const disabledReason = pending
    ? '选择终点课'
    : p.scope === 'review' && !reviewTotal
      ? '今日复习已完成'
      : p.scope === 'mistakes' && !mistakeWords
        ? '没有错题'
        : !onPos.length && p.scope !== 'review'
          ? '至少选一种词性'
          : !total
            ? '范围内没有单词'
            : '';

  const start = async () => {
    if (disabledReason) return toast(disabledReason);
    const sess = p.scope === 'review' ? buildMultiReviewSession(queues, p.direction, REVIEW_MAX, mode) : buildVocabSession({ ...p, mode }, (p.scope === 'mistakes' ? bookLibs : libs).map((x) => ({ p: x, from: rangeOf(x)[0], to: rangeOf(x)[1] })));
    if (typeof sess === 'string') return toast(sess);
    if (!(await mayReplace('vocab'))) return;
    setActiveSession(sess);
    navigate('/vocab/quiz');
  };
  useEnterToStart(() => void start(), !disabledReason);

  const countOpts: { value: VocabPrefs['count']; label: string }[] = [10, 20, 30, 50].map((n) => ({ value: n as VocabPrefs['count'], label: String(n) }));

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="单词默写"
        desc={`${(inBook && mistakeWords ? bookLibs : libs).map((x) => x.lib.name).join(' + ')} · ${inBook && mistakeWords ? `${mistakeWords.toLocaleString()} 个错词` : `${libs.reduce((n, x) => n + x.words.length, 0).toLocaleString()} 词`}`}
      />
      <ResumeStrip kind="vocab" />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
          {(inBook ? wrongLibs : all).length > 1 && (
            <section aria-label="词库" className="intro flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[15px] font-bold">词库</h2>
                {!inBook && (
                  <Pills
                    label="词库选择方式"
                    value={p.multiLib ? 'multi' : 'single'}
                    onChange={(v) => {
                      setAnchor(null);
                      set(v === 'multi' ? { multiLib: true, libIds: libs.map((x) => x.lib.id) } : { multiLib: false });
                    }}
                    options={[
                      { value: 'single', label: '单选' },
                      { value: 'multi', label: '多选' },
                    ]}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {(inBook ? wrongLibs : all).map((x) => (
                  <CheckChip key={x.lib.id} on={shownLibs.some((y) => y.lib.id === x.lib.id)} onClick={() => pickLib(x.lib.id)} count={(inBook ? wrongOf(x) : x.words).length.toLocaleString()}>
                    {x.lib.name}
                  </CheckChip>
                ))}
              </div>
            </section>
          )}
          <section aria-label="范围" className="intro flex flex-col gap-3">
            <h2 className="text-[15px] font-bold">范围</h2>
            <RadioCards
              label="范围"
              value={p.scope}
              onChange={(scope) => {
                setAnchor(null);
                set({ scope });
              }}
              options={[
                { value: 'lessons', name: '按课', badge: `${libs.reduce((n, x) => n + x.lessons.length, 0)} 课` },
                { value: 'mistakes', name: '错题本', badge: sumWrong(wrongLibs), badgeTone: wrongLibs.length ? 'bad' : 'neutral' },
                { value: 'review', name: '今日复习', badge: reviewTotal },
              ]}
            />
          </section>

          <Card className="intro flex flex-col gap-7 p-5 sm:p-6">
            <SmoothHeight>
            {p.scope === 'lessons' && (
              <div key={`lessons-${libKey}`} className="animate-rise flex flex-col gap-7">
                {libs.map((x) => (
                  <LessonPicker
                    key={x.lib.id}
                    x={x}
                    title={multi ? x.lib.name : '课次'}
                    range={rangeOf(x)}
                    onRange={(f, t) => setRange(x.lib.id, f, t)}
                    anchor={anchor?.id === x.lib.id ? anchor.n : null}
                    onAnchor={(n) => setAnchor(n === null ? null : { id: x.lib.id, n })}
                  />
                ))}
              </div>
            )}

            {p.scope === 'mistakes' && (
              <div key="mistakes" className="animate-rise flex items-baseline gap-3 rounded-[14px] bg-bad-soft px-5 py-4">
                <span className="tabular font-display text-[32px] leading-none font-bold text-bad">{mistakeWords}</span>
                <span className="text-sm font-semibold">个错词</span>
              </div>
            )}

            {p.scope === 'review' && (
              <div key="review" className="animate-rise flex items-baseline gap-3 rounded-[14px] bg-accent-soft px-5 py-4">
                <span className="tabular font-display text-[32px] leading-none font-bold text-accent-strong">{reviewTotal}</span>
                <span className="flex items-center gap-2 text-sm font-semibold">
                  到期 {due} · 新词 {fresh}
                  {!multi && queues[0]?.queue.newLesson ? <span className="font-normal text-ink-3">第 {queues[0].queue.newLesson} 课</span> : null}
                </span>
              </div>
            )}
            </SmoothHeight>

            <div className="flex flex-col gap-3">
              <h2 className="text-[15px] font-bold">模式</h2>
              <div role="radiogroup" aria-label="模式" className="grid grid-cols-2 gap-2">
                {MODES.map((m) => {
                  const on = mode === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => set({ mode: m.value })}
                      className={cx('press flex cursor-pointer flex-col gap-1.5 rounded-xl border-[1.5px] px-3.5 py-3 text-left', on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-line-strong')}
                    >
                      <span className={cx('text-sm font-bold', on ? 'text-accent-strong' : 'text-ink')}>{m.name}</span>
                      <span className="flex flex-wrap items-center gap-1.5 text-[13px] text-ink-3">
                        <span lang="es" className="font-display font-semibold text-ink">
                          despertarse
                        </span>
                        <span aria-hidden>→</span>
                        <span>{m.demo}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <h2 className="text-[15px] font-bold">方向</h2>
              <Segmented label="方向" value={p.direction} onChange={(direction) => set({ direction })} options={DIRS.map((d) => ({ value: d.value, label: d.name }))} />
            </div>

            {p.scope !== 'review' && (
              <>
                <div className="flex flex-col gap-3">
                  <SectionHead
                    title="词性"
                    aside={
                      <button
                        type="button"
                        onClick={() => set({ pos: Object.fromEntries(POS_KEYS.map((k) => [k, allPos ? k === 'verb' : true])) as VocabPrefs['pos'] })}
                        className="press min-h-8 cursor-pointer rounded-lg px-2 text-[13px] font-semibold text-accent hover:bg-accent-soft"
                      >
                        {allPos ? '仅动词' : '全选'}
                      </button>
                    }
                  />
                  <div className="flex flex-wrap gap-2">
                    {POS_KEYS.map((k) => (
                      <CheckChip key={k} on={p.pos[k]} onClick={() => set({ pos: { ...p.pos, [k]: !p.pos[k] } })} count={posCounts[k]}>
                        {POS_LABELS[k]}
                      </CheckChip>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-10 gap-y-6">
                  <div className="flex flex-col gap-3">
                    <h2 className="text-[15px] font-bold">题量</h2>
                    <Segmented
                      label="题量"
                      value={p.count}
                      onChange={(count) => set({ count })}
                      options={[
                        ...countOpts.map((o, i) => ({ ...o, label: <span className={cx('tabular font-mono', i > 0 && (o.value as number) > available && 'opacity-35')}>{o.label}</span> })),
                        { value: 'all' as const, label: <span className="tabular font-mono">全部 {available}</span> },
                      ]}
                    />
                  </div>
                  <div className="flex min-w-0 flex-[1_1_260px] flex-col justify-end gap-1">
                    <Switch checked={p.weighted} onChange={(weighted) => set({ weighted })} label="错题优先" />
                  </div>
                </div>

              </>
            )}
          </Card>
        </div>

        <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-5 lg:sticky lg:top-8">
          <SummaryPanel
            total={total}
            minutes={Math.max(1, Math.round((total * (mode === 'choice' ? 6 : 14)) / 60))}
            rows={[
              ['范围', p.scope === 'lessons' ? (multi ? libs.map((x) => `${x.lib.name} ${lessonRangeLabel(...rangeOf(x))}`).join(' + ') : lessonRangeLabel(...rangeOf(lib))) : p.scope === 'mistakes' ? '错题本' : '今日复习'],
              ['模式', MODES.find((m) => m.value === mode)!.name],
              ['方向', DIRS.find((d) => d.value === p.direction)!.name],
              ['词性', p.scope === 'review' || allPos ? '全部' : onPos.length ? onPos.map((k) => POS_LABELS[k]).join('、') : '未选'],
              ['可选词', <span className="tabular font-mono">{available}</span>],
            ]}
            startLabel="开始默写"
            onStart={start}
            disabledReason={disabledReason}
          />
          <RecentSessions kind="vocab" />
        </aside>
      </div>
    </div>
  );
};
