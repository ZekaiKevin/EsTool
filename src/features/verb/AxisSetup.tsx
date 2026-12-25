// 时态时间轴：左边在轴上看（换动词、人称、主句的时间，点位置看两句对照），右边按轴上的位置出题练。
import { useState, type ReactNode } from 'react';
import { navigate, withTransition } from '../../app/router';
import { speak } from '../../app/feedback';
import { useDerived, useSettings } from '../../app/hooks';
import { setActiveSession } from '../../app/session';
import { store } from '../../lib/db/store';
import { tenseAccuracy } from '../../lib/db/stats';
import { AXIS_PHRASES } from '../../data/axisVerbs';
import { AXIS, PERSONS, axisForm, axisSentence, axisVerb, fitsAxis, triggerById, type AxisBase } from '../../lib/spanish/tenseAxis';
import type { VerbObj } from '../../lib/spanish/verbs';
import { normalizeAnswer, stripAccents } from '../../lib/spanish/text';
import type { AxisPrefs } from '../../lib/db/types';
import { Card, IconButton, Segmented, toast } from '../../components/ui';
import { IconRefresh, IconSpeaker } from '../../components/icons';
import { RecentSessions } from '../shared/common';
import { mayReplace } from '../shared/ResumeStrip';
import { HeroChip, SummaryPanel, useEnterToStart } from '../shared/setupParts';
import { buildAxisSession } from './build';
import { TenseAxis } from './TenseAxis';

const COUNTS = [10, 20, 30];
const PERSON_OPTS = PERSONS.map((x, i) => ({ value: i, label: <span lang="es">{x.label}</span> }));

export const AxisSetup = () => {
  const s = useSettings();
  const a = s.verb.axis || {};
  const set = (patch: Partial<AxisPrefs>) => store.updateSettings({ verb: { axis: patch } });
  const acc = useDerived(() => tenseAccuracy(store));
  /** 常用动词在前，后面是词库里的 */
  const verbs = useDerived(() => {
    const m = new Map<string, VerbObj>();
    for (const x of AXIS_PHRASES) m.set(x.verb, axisVerb(x.verb)!);
    for (const l of store.libraries) for (const v of store.parsedLibrary(l).verbs) if (!m.has(v.verb) && fitsAxis(v)) m.set(v.verb, v);
    return m;
  });

  const verb = verbs.get(a.verb || '') || verbs.get('estar')!;
  const p = a.p ?? 2;
  const base: AxisBase = a.base === 'past' ? 'past' : 'now';
  const stops = AXIS[base];
  const stop = stops.find((x) => x.id === a.stop) || stops.find((x) => x.rel === 'same')!;
  const count = a.count ?? 10;
  const mood = a.mood ?? 'mix';

  /** 正在输入的动词；null = 没在输入，显示选中的那个 */
  const [q, setQ] = useState<string | null>(null);
  const key = stripAccents(normalizeAnswer(q ?? ''));
  const pick = (text: string) => {
    setQ(text);
    const k = stripAccents(normalizeAnswer(text));
    const hit = k && [...verbs.keys()].find((v) => stripAccents(normalizeAnswer(v)) === k);
    if (hit) set({ verb: hit });
  };
  const missing = !!key && ![...verbs.keys()].some((v) => stripAccents(normalizeAnswer(v)).startsWith(key));
  const shuffle = () => {
    const pool = AXIS_PHRASES.filter((x) => x.verb !== verb.verb);
    setQ(null);
    set({ verb: pool[Math.floor(Math.random() * pool.length)].verb });
  };

  // 换主句的时间：停在对应的位置上（前对前、后对后）
  const setBase = (b: AxisBase) => {
    if (b === base) return;
    const next = AXIS[b].find((x) => x.rel === stop.rel && !!x.by === !!stop.by) || AXIS[b][0];
    withTransition(() => set({ base: b, stop: next.id }), 'tab', b === 'past' ? -1 : 1, 1, 'axis');
  };

  const start = async () => {
    const sess = buildAxisSession({ count, mood, only: a.only ? { base, stop: stop.id } : undefined, acc });
    if (typeof sess === 'string') return toast(sess);
    if (!(await mayReplace('verb'))) return;
    setActiveSession(sess);
    navigate('/verb/quiz');
  };
  useEnterToStart(() => void start(), true);

  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
        <Card className="intro flex flex-col gap-6 p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            <div className="flex items-center gap-2">
              <input
                aria-label="动词"
                list="axis-verbs"
                lang="es"
                value={q ?? verb.verb}
                onFocus={(e) => e.target.select()}
                onChange={(e) => pick(e.target.value)}
                onBlur={() => setQ(null)}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={missing || undefined}
                className="min-h-11 w-44 rounded-[10px] border border-line-strong bg-bg px-3.5 font-display text-[19px] font-bold outline-none focus:border-accent aria-invalid:border-bad"
              />
              <datalist id="axis-verbs">
                {[...verbs.values()].map((v) => (
                  <option key={v.verb} value={v.verb}>
                    {v.meaning}
                  </option>
                ))}
              </datalist>
              <IconButton label="换一个动词" onClick={shuffle}>
                <IconRefresh size={17} />
              </IconButton>
              <span className="min-w-0 truncate text-sm text-ink-3">{missing ? '没有这个动词' : verb.meaning}</span>
            </div>
            <Segmented size="sm" label="人称" value={p} onChange={(v) => set({ p: v })} options={PERSON_OPTS} className="max-sm:w-full max-sm:justify-between max-sm:[&>button]:px-1.5" />
          </div>
          <Segmented
            label="主句的时间"
            value={base}
            onChange={setBase}
            options={[
              { value: 'past', label: '主句在过去' },
              { value: 'now', label: '主句在现在' },
            ]}
          />
          <div key={base} className="axis-pane flex flex-col gap-6">
            <TenseAxis verb={verb} p={p} base={base} stop={stop.id} onStop={(id) => set({ stop: id })} acc={acc} />
            <div aria-live="polite" className="flex flex-col gap-4 border-t border-surface-2 pt-5">
              {(['creer', 'noCreer'] as const).map((id) => {
                const trigger = triggerById(id);
                const x = axisSentence({ base, stop, trigger, verb, p });
                const form = axisForm(verb, trigger.mood === 'ind' ? stop.ind : stop.sub, p);
                const text = `${x.pre} ${form} ${x.post}`;
                return (
                  <div key={`${id}${text}`} className="animate-fade flex items-start gap-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <p lang="es" className="font-display text-[19px] leading-snug">
                        {x.pre} <b className="font-semibold text-accent-strong">{form}</b> {x.post}
                      </p>
                      {x.zh && <p className="text-sm text-ink-3">{x.zh}</p>}
                    </div>
                    <button type="button" aria-label="朗读" title="朗读" onClick={() => speak(text.replace(' … ', ' '), true)} className="press grid size-10 shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink">
                      <IconSpeaker size={17} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </Card>
      </div>

      <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-5 lg:sticky lg:top-8">
        <SummaryPanel
          total={count}
          minutes={Math.max(1, Math.round((count * 15) / 60))}
          rows={[
            ['主句', a.only ? (base === 'now' ? '在现在' : '在过去') : '现在、过去'],
            ['从句', a.only ? stop.label : '所有位置'],
            ['语式', mood === 'sub' ? '虚拟式' : '陈述式、虚拟式'],
            ['动词', <span className="tabular">{AXIS_PHRASES.length} 个常用动词</span>],
          ]}
          startLabel="开始练习"
          onStart={() => void start()}
          disabledReason=""
        >
          <Group label="位置">
            <HeroChip on={!a.only} onClick={() => set({ only: false })}>
              全部
            </HeroChip>
            <HeroChip on={!!a.only} onClick={() => set({ only: true })}>
              只练「{stop.label}」
            </HeroChip>
          </Group>
          <Group label="语式">
            <HeroChip on={mood === 'mix'} onClick={() => set({ mood: 'mix' })}>
              混合
            </HeroChip>
            <HeroChip on={mood === 'sub'} onClick={() => set({ mood: 'sub' })}>
              虚拟式
            </HeroChip>
          </Group>
          <Group label="题量">
            {COUNTS.map((n) => (
              <HeroChip key={n} mono on={count === n} onClick={() => set({ count: n })}>
                {n}
              </HeroChip>
            ))}
          </Group>
        </SummaryPanel>
        <RecentSessions kind="verb" match="verb:axis" />
      </aside>
    </div>
  );
};

const Group = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <span className="text-xs text-hero-ink-2">{label}</span>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </div>
);
