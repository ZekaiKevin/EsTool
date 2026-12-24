// 专项练习：按考点练（四大类 23 个考点），难度决定触发结构的范围；错题重练 / 变式。模拟考试在 ExamStart.tsx。
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { skillAccuracy, tone } from '../../lib/db/stats';
import { validateSettings } from '../../lib/ai/client';
import { GROUPS, SKILLS, skillName } from '../../lib/ai/skills';
import { planSlots } from '../../lib/ai/scheduler';
import { DEFAULT_GRAMMAR_PREFS, FORMATS, FORMAT_LABEL, type Format, type GrammarPrefs, type Item, type Level, type Plan, type Skill } from '../../lib/ai/model';
import { Button, Card, Notice, Segmented, cx, toast, toneBg, toneText } from '../../components/ui';
import { IconChevronRight, IconKey, IconRefresh } from '../../components/icons';
import { RecentSessions } from '../common';
import { SummaryPanel, useEnterToStart } from '../setupParts';
import { AiSettingsForm } from '../settings/AiSettingsForm';
import { startGrammarRun, startReplay } from './run';
import { mayReplace } from '../ResumeStrip';
import { sourceOf, type SourcePref } from '../../lib/bank/model';
import { bank } from '../../lib/bank/store';
import { SourceCard, sourceLine, useBank } from '../bank/SourceCard';

const COUNTS = [10, 15, 20, 30];
const SCOPES: { value: 'EEE4' | 'EEE8'; label: string }[] = [
  { value: 'EEE4', label: '专四' },
  { value: 'EEE8', label: '专八' },
];

/** 旧设置或缺字段时补齐默认值 */
export const prefsOf = (g: unknown): GrammarPrefs => {
  const p = (g || {}) as Partial<GrammarPrefs>;
  return {
    mode: p.mode === 'practice' || p.mode === 'final' ? p.mode : 'exam',
    finalSet: typeof p.finalSet === 'number' && p.finalSet >= 0 ? Math.floor(p.finalSet) : 0,
    paper: Number(p.paper) === 8 ? 8 : 4,
    scope: p.scope === 'EEE8' || p.scope === 'ALL' ? 'EEE8' : 'EEE4',
    skills: Array.isArray(p.skills) ? p.skills : DEFAULT_GRAMMAR_PREFS.skills,
    formats: Array.isArray(p.formats) && p.formats.length ? p.formats : DEFAULT_GRAMMAR_PREFS.formats,
    count: typeof p.count === 'number' ? p.count : DEFAULT_GRAMMAR_PREFS.count,
    examCount: { ...DEFAULT_GRAMMAR_PREFS.examCount, ...(p.examCount || {}) },
    verify: p.verify !== false,
    verifyModel: typeof p.verifyModel === 'string' ? p.verifyModel : '',
    brainstorm: p.brainstorm === true,
    passageSource: p.passageSource === 'corpus' ? 'corpus' : 'ai',
    src: sourceOf(p.src),
  };
};

const pctLabel = (p: number | null | undefined) => (p == null ? '新' : `${p}%`);

/** 勾选框：on / 半选 / off */
const Box = ({ state, size = 'md' }: { state: 'on' | 'some' | 'off'; size?: 'md' | 'sm' }) => (
  <span
    aria-hidden
    className={cx(
      'grid shrink-0 place-items-center rounded-[5px] border-[1.5px] text-accent-ink transition-colors duration-200',
      size === 'md' ? 'size-[18px]' : 'size-4',
      state === 'off' ? 'border-line-strong bg-surface' : 'border-accent bg-accent',
    )}
  >
    {state === 'on' ? <span className="text-[10px] leading-none font-black">✓</span> : state === 'some' ? <span className="block h-[1.5px] w-2 rounded-full bg-accent-ink" /> : null}
  </span>
);

const LevelTag = ({ level }: { level: Level }) => (
  <span className={cx('shrink-0 rounded-md px-2 py-0.5 text-[11.5px] font-bold', level === 4 ? 'bg-surface-2 text-ink-2' : 'bg-warn-soft text-warn')}>{level === 4 ? '专四' : '专八'}</span>
);

const SkillRow = ({ skill, on, dim, pct, onToggle }: { skill: Skill; on: boolean; dim: boolean; pct: number | null; onToggle: () => void }) => {
  const [open, setOpen] = useState(false);
  const t = tone(pct);
  return (
    <div className={cx('border-t border-line first:border-t-0 transition-opacity duration-200', dim && 'opacity-50')}>
      <div className="flex items-center gap-3 py-1.5 pr-2 pl-1.5 sm:gap-4">
        <button type="button" aria-pressed={on} onClick={onToggle} className="press flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[10px] px-2.5 text-left hover:bg-surface-2/60">
          <Box state={on ? 'on' : 'off'} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[15px] font-bold">{skill.name}</span>
            <span lang="es" className="truncate font-display text-[12.5px] text-ink-3">
              {skill.es}
            </span>
          </span>
        </button>
        <LevelTag level={skill.level} />
        <span className="hidden w-[118px] shrink-0 items-center gap-2 sm:flex" title={pct == null ? '数据不足' : `近 30 天正确率 ${pct}%`}>
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-surface-2">
            <span className={cx('block h-full rounded-full', toneBg(t))} style={{ width: `${pct ?? 0}%` }} />
          </span>
          <span className={cx('tabular w-9 text-right font-mono text-xs', toneText(t))}>{pctLabel(pct)}</span>
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${skill.name}：细项`}
          onClick={() => setOpen((o) => !o)}
          className="press grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink"
        >
          <IconChevronRight size={16} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .3s var(--ease-spring)' }} />
        </button>
      </div>
      {open && (
        <div className="animate-rise flex flex-wrap gap-1.5 pr-4 pb-4 pl-[46px]">
          {skill.subs.map((s) => (
            <span key={s} className="rounded-lg bg-surface-2 px-2.5 py-1 text-[12.5px] text-ink-2">
              {s}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

const HeroChip = ({ on, onClick, children, mono }: { on: boolean; onClick: () => void; children: ReactNode; mono?: boolean }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={cx(
      'press min-h-9 cursor-pointer rounded-[9px] border px-3 text-[13px] font-semibold',
      mono && 'tabular min-w-12 font-mono',
      on ? 'border-hero-ink bg-hero-ink text-hero' : 'border-hero-track text-hero-ink-2 hover:text-hero-ink',
    )}
  >
    {children}
  </button>
);

export const PracticeSetup = () => {
  const s = useSettings();
  const g = prefsOf(s.grammar);
  const acc = useDerived(() => skillAccuracy(store));
  const mistakes = useDerived(() => [...store.aiMistakes.values()].sort((a, b) => b.lastWrong - a.lastWrong));
  const configErr = validateSettings(s.ai);
  const [showConfig, setShowConfig] = useState(!!configErr);
  const set = (p: Partial<GrammarPrefs>) => store.updateSettings({ grammar: { ...g, ...p } as never });

  useEffect(() => {
    if (configErr) setShowConfig(true);
  }, [configErr]);

  const level: Level = g.scope === 'EEE4' ? 4 : 8;
  const inScope = (sk: Skill) => g.scope !== 'EEE4' || sk.level === 4;
  const selected = SKILLS.filter((sk) => g.skills.includes(sk.id));
  const skillsPlan: Plan = { kind: 'skills', level, skills: selected.map((sk) => sk.id), formats: g.formats, count: g.count };
  const slots = useMemo(() => (selected.length && g.formats.length ? planSlots(skillsPlan) : []), [g.skills.join(), g.formats.join(), g.count, level]); // eslint-disable-line react-hooks/exhaustive-deps
  const weakest = useMemo(
    () =>
      SKILLS.filter(inScope)
        .map((sk) => ({ sk, pct: acc[sk.id] ?? null }))
        .sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101))
        .slice(0, 3),
    [acc, g.scope], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useBank();
  const src = g.src!;
  const pool = selected.length && g.formats.length && src.mode !== 'ai' ? bank.grammarPool({ level, skills: selected.map((sk) => sk.id), formats: g.formats }, src.scope).length : 0;
  const take = Math.min(pool, g.count);
  const line = sourceLine(src.mode, pool, take, g.count);
  const total = src.mode === 'bank' ? take : g.count;

  const disabledReason = !selected.length ? '至少选一个考点' : !g.formats.length ? '至少选一种题型' : !slots.length ? '所选考点不支持这些题型' : src.mode === 'bank' && !take ? '题库里没有符合条件的题' : '';

  const go = async (plan: Plan, title: string, subtitle: string, source?: SourcePref) => {
    // 只从题库挑时不用调 AI
    if (configErr && source?.mode !== 'bank') {
      setShowConfig(true);
      return toast(`AI 未配置：${configErr}`, 'bad');
    }
    if (!(await mayReplace('grammar'))) return;
    startGrammarRun(plan, s.ai, { verify: g.verify, title, subtitle, source });
    navigate('/grammar/quiz');
  };

  const startSkills = () => {
    if (disabledReason) return toast(disabledReason);
    const names = selected.map((sk) => sk.name);
    void go(skillsPlan, `语法 · ${selected.length} 个考点`, names.length > 3 ? `${names.slice(0, 3).join('、')} 等` : names.join('、'), src);
  };
  useEnterToStart(startSkills, !disabledReason);

  const toggleSkill = (id: string) => set({ skills: g.skills.includes(id) ? g.skills.filter((x) => x !== id) : [...g.skills, id] });
  const toggleFormat = (f: Format) => set({ formats: g.formats.includes(f) ? g.formats.filter((x) => x !== f) : FORMATS.filter((x) => x === f || g.formats.includes(x)) });

  const replay = async () => {
    if (!mistakes.length || !(await mayReplace('grammar'))) return;
    startReplay(mistakes.slice(0, 20).map((m) => m.item as Item));
    navigate('/grammar/quiz');
  };
  const variants = () => {
    if (!mistakes.length) return;
    const from = mistakes.slice(0, 10).map((m) => m.item as Item);
    void go({ kind: 'variants', level, from }, '语法 · 错题变式', `${from.length} 题`);
  };

  const minutes = Math.max(1, Math.round((total * 40) / 60));

  return (
    <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_620px] flex-col gap-4">
          <div className="intro flex flex-wrap items-center justify-between gap-3 pt-2 [animation-delay:40ms]">
            <h2 className="text-[15px] font-bold">难度</h2>
            <Segmented label="难度" value={g.scope === 'EEE4' ? 'EEE4' : 'EEE8'} onChange={(scope) => set({ scope })} options={SCOPES} />
          </div>

          <SourceCard value={src} onChange={(v) => set({ src: v })} line={line} className="[animation-delay:50ms]" />

          <section aria-labelledby="weak-h" className="intro flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-accent-soft px-5 py-4 [animation-delay:60ms]">
            <h3 id="weak-h" className="text-[15px] font-bold text-accent-strong">
              最薄弱
            </h3>
            <div className="flex flex-wrap gap-2">
              {weakest.map(({ sk, pct }) => (
                <span key={sk.id} className="flex min-h-8 items-center gap-2 rounded-full bg-surface px-3 text-[13px] font-semibold">
                  {sk.name}
                  <span className={cx('tabular font-mono text-xs', toneText(tone(pct)))}>{pctLabel(pct)}</span>
                </span>
              ))}
            </div>
            <Button variant="accent" size="sm" className="ml-auto" onClick={() => set({ skills: weakest.map((w) => w.sk.id) })}>
              只练这 3 个
            </Button>
          </section>

          {GROUPS.map((grp, gi) => {
            const items = SKILLS.filter((sk) => sk.group === grp.id);
            const n = items.filter((sk) => g.skills.includes(sk.id)).length;
            const all = n === items.length;
            return (
              <Card key={grp.id} as="section" aria-labelledby={`grp-${grp.id}`} className="intro overflow-hidden p-0" style={{ animationDelay: `${80 + gi * 30}ms` }}>
                <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                  <button
                    type="button"
                    aria-pressed={all}
                    aria-label={`全选${grp.name}`}
                    onClick={() => {
                      const ids = items.map((sk) => sk.id);
                      set({ skills: all ? g.skills.filter((x) => !ids.includes(x)) : [...new Set([...g.skills, ...ids])] });
                    }}
                    className="press grid size-9 cursor-pointer place-items-center rounded-lg hover:bg-surface-2"
                  >
                    <Box state={all ? 'on' : n ? 'some' : 'off'} />
                  </button>
                  <h3 id={`grp-${grp.id}`} className="text-base font-extrabold">
                    {grp.name}
                  </h3>
                  <span lang="es" className="hidden truncate font-display text-[13px] text-ink-3 sm:block">
                    {grp.es}
                  </span>
                  <span className="tabular ml-auto font-mono text-xs text-ink-3">
                    {n} / {items.length}
                  </span>
                </div>
                <div className="px-1.5 py-1">
                  {items.map((sk) => (
                    <SkillRow key={sk.id} skill={sk} on={g.skills.includes(sk.id)} dim={!inScope(sk)} pct={acc[sk.id] ?? null} onToggle={() => toggleSkill(sk.id)} />
                  ))}
                </div>
              </Card>
            );
          })}

          {showConfig && (
            <Card className="animate-rise flex flex-col gap-5 p-6 sm:p-7">
              <div className="flex items-center gap-2.5">
                <IconKey />
                <h2 className="text-[17px] font-bold">AI 接口</h2>
              </div>
              {configErr && <Notice tone="warn">{configErr}</Notice>}
              <AiSettingsForm compact />
            </Card>
          )}
        </div>

        <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-5 lg:sticky lg:top-8">
          <SummaryPanel
            total={selected.length ? total : 0}
            minutes={minutes}
            rows={[
              ['考点', selected.length ? (selected.length > 2 ? `${selected.length} 个` : selected.map((sk) => sk.name).join('、')) : '未选'],
              ['难度', g.scope === 'EEE4' ? '专四' : '专八'],
            ]}
            startLabel={src.mode === 'bank' ? (take < g.count && take ? `开始（${take} 题）` : '开始练习') : '开始出题'}
            onStart={startSkills}
            disabledReason={disabledReason}
          >
            <div className="flex flex-col gap-2">
              <span className="text-xs text-hero-ink-2">题型</span>
              <div className="flex flex-wrap gap-1.5">
                {FORMATS.map((f) => (
                  <HeroChip key={f} on={g.formats.includes(f)} onClick={() => toggleFormat(f)}>
                    {FORMAT_LABEL[f]}
                  </HeroChip>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-xs text-hero-ink-2">题量</span>
              <div className="flex flex-wrap gap-1.5">
                {COUNTS.map((n) => (
                  <HeroChip key={n} mono on={g.count === n} onClick={() => set({ count: n })}>
                    {n}
                  </HeroChip>
                ))}
              </div>
            </div>
            <button type="button" onClick={() => setShowConfig((v) => !v)} className="press flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-white/6 px-3.5 py-3 text-left">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs text-hero-ink-2">出题模型</span>
                <span className="truncate font-mono text-[13px]">{s.ai.model || '未设置'}</span>
              </span>
              <span className={cx('flex items-center gap-1.5 text-xs', configErr ? 'text-[#FF9A7A]' : 'text-[#6FD3A6]')}>
                <span aria-hidden className={cx('size-[7px] rounded-full', configErr ? 'bg-[#FF9A7A]' : 'bg-[#6FD3A6]')} />
                {configErr ? '待配置' : '已配置'}
              </span>
            </button>
          </SummaryPanel>

          <Card className="intro flex flex-col gap-3.5 p-5 [animation-delay:120ms]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[15px] font-bold">语法错题本</span>
              <span className="tabular font-mono text-sm text-ink-2">{mistakes.length} 题</span>
            </div>
            {mistakes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {[...new Set(mistakes.map((m) => m.skill))].slice(0, 4).map((id) => (
                  <span key={id} className="rounded-lg bg-bad-soft px-2.5 py-1 text-xs font-semibold text-bad">
                    {skillName(id)}
                  </span>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={replay} disabled={!mistakes.length}>
                <IconRefresh size={16} /> 重练错题
              </Button>
              <Button variant="secondary" onClick={variants} disabled={!mistakes.length}>
                变式重练
              </Button>
            </div>
          </Card>
          <RecentSessions kind="ai" />
        </aside>
    </div>
  );
};
