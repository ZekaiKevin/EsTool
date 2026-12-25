// 题库：出过的所有题。按类型分页（语法 / 听力 / 阅读 / 翻译），按考点或卷面部分找、搜索；模型、时间这些收在“更多筛选”里；
// 点一题看详情和每次作答；勾选几题直接练（不调 AI 出题）或删除。
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { navigate, withTransition } from '../../app/router';
import { useMediaQuery } from '../../app/hooks';
import { bank } from '../../lib/bank/store';
import {
  DAY,
  SOURCE_LABEL,
  coolUntil,
  everRight,
  everWrong,
  modelLabel,
  statsOf,
  type BankAttempt,
  type BankEntry,
  type BankSource,
  type GrammarEntry,
  type ListenEntry,
  type PassageEntry,
  type ReadEntry,
  type TransEntry,
  setLabel,
} from '../../lib/bank/model';
import { FORMAT_LABEL, SKILL_IDS, type Item } from '../../lib/ai/model';
import { skillName } from '../../lib/ai/skills';
import { PAPERS as EXAM_PAPERS } from '../../lib/ai/exam';
import { TASKS, plainText } from '../../lib/listen/model';
import { PAPERS as READ_PAPERS, plainBody } from '../../lib/read/model';
import { DIR_LABEL, type TransDir } from '../../lib/translate/model';
import { Button, Card, confirmDialog, cx, toast, Segmented, Sheet } from '../../components/ui';
import { IconChevronDown, IconPause, IconPlay, IconSearch, IconTrash } from '../../components/icons';
import { Reveal } from '../../components/motion';
import { PageHeader } from '../shared/common';
import { Pills } from '../listen/ListenStart';
import { ItemWithAnswer } from '../mistakes/MistakeBook';
import { Para, paragraphs } from '../read/parts';
import { startReplay } from '../grammar/run';
import { mayReplace } from '../shared/ResumeStrip';
import { startExamFromPassages } from '../grammar/exam';
import { listenConfigError, startListen } from '../listen/run';
import { startRead } from '../read/run';
import { startTranslate, transConfigError } from '../translate/run';
import { useBank } from './SourceCard';

type Tab = 'grammar' | 'listen' | 'read' | 'trans';
type Done = 'all' | 'none' | 'wrong' | 'right';
const TABS: { id: Tab; label: string }[] = [
  { id: 'grammar', label: '语法' },
  { id: 'listen', label: '听力' },
  { id: 'read', label: '阅读' },
  { id: 'trans', label: '翻译' },
];
const PAGE = 60;

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const md = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// ------------------------------------------------------------------ 每类题的显示

const paperOf = (e: BankEntry) => {
  if (e.kind === 'grammar') return e.item.level === 8 ? '专八' : '专四';
  if (e.kind === 'passage') return e.paper === 8 ? '专八' : '专四';
  if (e.kind === 'listen') return `DELE ${e.level}`;
  if (e.kind === 'read') return READ_PAPERS[e.paper]?.name || e.paper;
  if (e.kind === 'final' || e.kind === 'fgram') return '期末';
  if (e.kind === 'course') return '课内';
  return e.s.level === 8 ? '专八' : '专四';
};

const textOf = (e: BankEntry) => {
  if (e.kind === 'grammar') return e.item.text;
  if (e.kind === 'passage') return e.passage.text;
  if (e.kind === 'listen') return e.content.segments.flatMap((s) => s.turns.map((t) => plainText(t.text))).join(' ');
  if (e.kind === 'read') return e.content.texts.map((t) => `${t.title} ${plainBody(t.body)}`).join(' ');
  if (e.kind === 'final') return e.content.titles?.join(' ') || `第 ${e.set} 套`;
  if (e.kind === 'fgram') return [...e.content.prep, ...e.content.mix].map((it) => it.text).join(' ');
  if (e.kind === 'course') return `${e.zh} ${e.es}`;
  return `${e.s.src} ${e.s.ref}`;
};

const tagsOf = (e: BankEntry): string[] => {
  if (e.kind === 'grammar') return [skillName(e.item.skill), FORMAT_LABEL[e.item.format]];
  if (e.kind === 'passage') return [EXAM_PAPERS[e.paper]?.sections.find((s) => s.id === e.section)?.name || e.section, `${e.passage.gaps.length} 空`];
  if (e.kind === 'listen') {
    const spec = TASKS[e.level]?.find((t) => t.id === e.task);
    return [spec ? `${spec.no} ${spec.name}` : e.task, `${e.content.qs.length} 小题`];
  }
  if (e.kind === 'read') {
    const spec = READ_PAPERS[e.paper]?.tasks.find((t) => t.id === e.task);
    return [spec ? `${spec.no} ${spec.name}` : e.task, `${e.content.qs.length} 小题`];
  }
  if (e.kind === 'final' || e.kind === 'fgram') return [setLabel(e.set)];
  if (e.kind === 'course') return [`第 ${e.lesson} 课 · 第 ${e.no} 句`];
  return [DIR_LABEL[e.s.dir], e.s.topic].filter(Boolean);
};

/** 找题用的那一栏：语法、翻译是考点，短文、听力、阅读是卷面的哪一部分。order 决定先后 */
const topicOf = (e: BankEntry): { id: string; label: string; order: number } | null => {
  if (e.kind === 'grammar') {
    const i = (SKILL_IDS as readonly string[]).indexOf(e.item.skill);
    return { id: e.item.skill, label: skillName(e.item.skill), order: i < 0 ? 999 : i };
  }
  if (e.kind === 'passage') {
    const secs = EXAM_PAPERS[e.paper]?.sections ?? [];
    const i = secs.findIndex((x) => x.id === e.section);
    return { id: `${e.paper}:${e.section}`, label: `${paperOf(e)} ${secs[i]?.name ?? e.section}`, order: e.paper * 10 + i };
  }
  if (e.kind === 'listen') {
    const i = TASKS[e.level]?.findIndex((t) => t.id === e.task) ?? -1;
    return { id: e.task, label: `${e.level} ${TASKS[e.level]?.[i]?.no ?? e.task}`, order: (e.level === 'A2' ? 0 : 10) + i };
  }
  if (e.kind === 'read') {
    const papers = Object.keys(READ_PAPERS);
    const i = READ_PAPERS[e.paper]?.tasks.findIndex((t) => t.id === e.task) ?? -1;
    return { id: e.task, label: `${paperOf(e).replace('DELE ', '')} ${READ_PAPERS[e.paper]?.tasks[i]?.no ?? e.task}`, order: papers.indexOf(e.paper) * 10 + i };
  }
  return e.kind === 'trans' && e.s.topic ? { id: e.s.topic, label: e.s.topic, order: 0 } : null;
};

const accText = (e: BankEntry) => {
  const st = statsOf(e);
  if (!st.n) return '没做过';
  if (e.kind === 'trans') return `做过 ${st.n} 次 · 最近 ${st.last?.score ?? 0} 分`;
  if (e.kind === 'grammar') return `做过 ${st.n} 次 · 对 ${st.right}`;
  return `做过 ${st.n} 次 · 对 ${st.got}/${st.of}`;
};

const seconds = (e: ListenEntry) => Object.values(e.audio).reduce((a, b) => a + b, 0);
const dur = (s: number) => `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`;

/** 题干里的 ___ 画成一条空线 */
const Blanked = ({ text }: { text: string }) => (
  <>
    {text.split(/___(?:\s*\([^)]*\))?/).map((part, i) => (
      <span key={i}>
        {i > 0 && <span aria-label="空" className="mx-0.5 inline-block w-9 border-b-[1.5px] border-ink-3 align-[-3px]" />}
        {part}
      </span>
    ))}
  </>
);

const stemOf = (e: BankEntry): ReactNode => {
  if (e.kind === 'grammar') return <Blanked text={e.item.text} />;
  if (e.kind === 'passage') return <Blanked text={e.passage.text.slice(0, 160)} />;
  if (e.kind === 'listen') return plainText(e.content.segments[0]?.turns[0]?.text || '');
  if (e.kind === 'read') return e.content.texts[0]?.title || plainBody(e.content.texts[0]?.body || '').slice(0, 160);
  if (e.kind === 'final' || e.kind === 'fgram') return setLabel(e.set);
  if (e.kind === 'course') return e.zh;
  return e.s.src;
};

// ------------------------------------------------------------------ 小部件

const Chip = ({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'accent' | 'solid' | 'warn' }) => (
  <span
    className={cx(
      'rounded-md px-2 py-0.5 text-xs',
      tone === 'accent' && 'bg-accent-soft font-bold text-accent-strong',
      tone === 'solid' && 'bg-surface-2 font-bold text-ink-2',
      tone === 'warn' && 'bg-warn-soft font-bold text-warn',
      tone === 'plain' && 'border border-line text-ink-2',
    )}
  >
    {children}
  </span>
);

const Box = ({ state }: { state: 'on' | 'some' | 'off' }) => (
  <span aria-hidden className={cx('grid size-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px] text-accent-ink', state === 'off' ? 'border-line-strong bg-surface' : 'border-accent bg-accent')}>
    {state === 'on' ? <span className="text-[10px] leading-none font-black">✓</span> : state === 'some' ? <span className="block h-[1.5px] w-2 rounded-full bg-accent-ink" /> : null}
  </span>
);

const Select = ({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) => (
  <label className={cx('relative flex min-h-11 cursor-pointer items-center gap-2 rounded-[11px] border bg-surface pr-8 pl-3', value !== 'all' ? 'border-accent' : 'border-line')}>
    <span className="text-[13px] text-ink-3">{label}</span>
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="max-w-[190px] cursor-pointer truncate appearance-none border-none bg-transparent text-[13px] font-semibold text-ink outline-none">
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
    <span aria-hidden className="pointer-events-none absolute right-3 text-ink-3">
      ▾
    </span>
  </label>
);

/** 每次作答 */
const History = ({ e }: { e: BankEntry }) => {
  const list = [...e.attempts].reverse();
  const st = statsOf(e);
  const res = (a: BankAttempt) => {
    if (e.kind === 'trans') return { text: `${a.score ?? 0} 分`, ok: (a.score ?? 0) >= 7 };
    if (a.total <= 1) return { text: a.right ? '对' : '错', ok: !!a.right };
    return { text: `${a.right}/${a.total}`, ok: a.right >= a.total };
  };
  return (
    <div className="flex flex-col border-t border-line px-5 pt-3.5 pb-4">
      <div className="flex items-baseline justify-between pb-1.5">
        <span className="text-[13px] font-bold">作答记录</span>
        <span className="text-[13px] text-ink-3">{accText(e)}</span>
      </div>
      {!list.length && <span className="py-2 text-[13px] text-ink-3">还没做过</span>}
      {list.slice(0, 12).map((a, k) => {
        const r = res(a);
        return (
          <div key={k} className="flex min-h-10 items-center gap-3 border-t border-line text-[13px]">
            <span className="tabular w-11 shrink-0 font-mono text-xs text-ink-3">{md(a.t)}</span>
            <span lang="es" className="min-w-0 flex-1 truncate font-display text-[15px]">
              {a.input ?? ''}
            </span>
            <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold', r.ok ? 'bg-ok-soft text-ok' : 'bg-bad-soft text-bad')}>{r.text}</span>
            <span className="tabular w-10 shrink-0 text-right font-mono text-xs text-ink-3">{a.ms ? `${Math.round(a.ms / 1000)}s` : ''}</span>
          </div>
        );
      })}
      {st.n > 12 && <span className="pt-2 text-xs text-ink-3">只显示最近 12 次</span>}
    </div>
  );
};

let audio: HTMLAudioElement | null = null;
let stopAudio = () => {};

const PlaySeg = ({ e, segId }: { e: ListenEntry; segId: string }) => {
  const [on, setOn] = useState(false);
  useEffect(() => () => (on ? stopAudio() : undefined), [on]);
  if (!(segId in e.audio)) return null;
  const play = async () => {
    if (on) return stopAudio();
    stopAudio();
    const c = await bank.getPlayableClip(e.id, segId);
    if (!c) return toast('音频已清理', 'bad');
    audio ??= new Audio();
    const a = audio;
    const url = URL.createObjectURL(new Blob([c.data as BlobPart], { type: c.type }));
    a.src = url;
    const end = () => {
      setOn(false);
      URL.revokeObjectURL(url);
    };
    a.onended = end;
    stopAudio = () => {
      a.pause();
      end();
    };
    setOn(true);
    void a.play().catch(end);
  };
  return (
    <button type="button" aria-label={on ? '暂停' : '播放这段'} aria-pressed={on} onClick={() => void play()} className={cx('press grid size-9 shrink-0 cursor-pointer place-items-center rounded-full', on ? 'bg-accent text-accent-ink' : 'bg-accent-soft text-accent-strong hover:bg-accent hover:text-accent-ink')}>
      {on ? <IconPause size={15} /> : <IconPlay size={15} />}
    </button>
  );
};

const Choices = ({ choices, answer, alt }: { choices: string[]; answer: number; alt?: number }) => (
  <div className="flex flex-col gap-1.5">
    {choices.map((c, k) => {
      const ok = k === answer || k === alt;
      return (
        <div key={k} className={cx('flex min-h-10 items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-1.5', ok ? 'border-ok bg-ok-soft' : 'border-line')}>
          <span className={cx('font-mono text-[13px] font-semibold', ok ? 'text-ok' : 'text-ink-3')}>{'ABCDEFGHIJ'[k]}</span>
          <span lang="es" className="font-display text-[15px]">
            {c}
          </span>
          {ok && <span className="ml-auto text-xs font-bold text-ok">正确</span>}
        </div>
      );
    })}
  </div>
);

const Why = ({ text }: { text: string }) =>
  text ? (
    <div className="flex flex-col gap-1">
      <span className="text-[13px] font-bold">解析</span>
      <p className="text-sm leading-relaxed text-ink-2">{text}</p>
    </div>
  ) : null;

const Body = ({ e }: { e: BankEntry }) => {
  if (e.kind === 'grammar') {
    const it = e.item;
    return (
      <>
        <ItemWithAnswer item={it} />
        {it.format === 'choice' && it.gaps[0]?.options && <Choices choices={it.gaps[0].options} answer={it.gaps[0].options.indexOf(it.gaps[0].answer)} />}
        {it.trans && <p className="text-sm text-ink-3">{it.trans}</p>}
        <Why text={it.expl} />
      </>
    );
  }
  if (e.kind === 'passage') return <ItemWithAnswer item={{ ...e.passage, format: e.passage.format === 'fill' ? 'cloze' : 'choice' } as unknown as Item} />;
  if (e.kind === 'listen') {
    return (
      <>
        {e.content.segments.map((seg, k) => (
          <div key={seg.id} className="flex items-start gap-3">
            <PlaySeg e={e} segId={seg.id} />
            <div lang="es" className="flex min-w-0 flex-1 flex-col gap-1 font-display text-[15px] leading-relaxed text-ink-2">
              <span className="font-sans text-xs font-bold text-ink-3">第 {k + 1} 段</span>
              {seg.turns.map((t, j) => (
                <span key={j}>
                  {seg.speakers.length > 1 && <b className="mr-1.5 font-sans text-[13px] text-ink-3">{t.s}</b>}
                  {plainText(t.text)}
                </span>
              ))}
            </div>
          </div>
        ))}
        {e.content.qs.map((q, k) => (
          <div key={q.id || k} className="flex flex-col gap-2 border-t border-line pt-3">
            <p lang="es" className="font-display text-[15px] font-medium">
              {k + 1}. {q.stem}
            </p>
            <Choices choices={q.choices} answer={q.answer} alt={q.alt} />
            {q.why && <p className="text-[13px] leading-relaxed text-ink-3">{q.why}</p>}
          </div>
        ))}
      </>
    );
  }
  if (e.kind === 'read') {
    return (
      <>
        {e.content.texts.map((t) => (
          <div key={t.id} className="flex flex-col gap-2 rounded-xl bg-surface-2/60 px-4 py-3">
            {t.title && (
              <span lang="es" className="font-display text-base font-bold">
                {t.title}
              </span>
            )}
            {paragraphs(t.body).map((p, j) => (
              <Para key={j} text={p} />
            ))}
          </div>
        ))}
        {e.content.qs.map((q, k) => (
          <div key={q.id || k} className="flex flex-col gap-2 border-t border-line pt-3">
            <p lang="es" className="font-display text-[15px] font-medium">
              {k + 1}. {q.stem}
            </p>
            <Choices choices={q.choices} answer={q.answer} alt={q.alt} />
            {q.why && <p className="text-[13px] leading-relaxed text-ink-3">{q.why}</p>}
          </div>
        ))}
      </>
    );
  }
  if (e.kind === 'final' || e.kind === 'fgram' || e.kind === 'course') return null;
  const s = e.s;
  return (
    <>
      <p lang={s.dir === 'es-zh' ? 'es' : 'zh'} className="font-display text-lg leading-relaxed font-medium">
        {s.src}
      </p>
      <div className="flex flex-col gap-1 rounded-xl bg-ok-soft px-4 py-3">
        <span className="text-xs font-bold text-ok">参考译文</span>
        <p lang={s.dir === 'zh-es' ? 'es' : 'zh'} className="font-display text-[15px] leading-relaxed">
          {s.ref}
        </p>
        {s.alt && (
          <p lang={s.dir === 'zh-es' ? 'es' : 'zh'} className="font-display text-[14px] leading-relaxed text-ink-2">
            {s.alt}
          </p>
        )}
      </div>
      {s.points.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold">考点</span>
          {s.points.map((p, k) => (
            <p key={k} className="text-sm leading-relaxed text-ink-2">
              <b className="font-semibold text-ink">{p.k}</b> {p.hint}
            </p>
          ))}
        </div>
      )}
    </>
  );
};

const Preview = ({ e, onRemove }: { e: BankEntry; onRemove: () => void }) => {
  const reviewTag = e.review && e.review !== 'pass' ? (e.review === 'none' ? '未复核' : '有分歧') : '';
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-4 px-5 py-5">
        <div className="flex flex-wrap items-center gap-1.5">
          {tagsOf(e).map((t, k) => (
            <Chip key={t} tone={k === 0 ? 'accent' : 'plain'}>
              {t}
            </Chip>
          ))}
          <Chip tone="solid">{paperOf(e)}</Chip>
          <Chip>{SOURCE_LABEL[e.source]}</Chip>
          {reviewTag && <Chip tone={e.review === 'split' ? 'warn' : 'solid'}>{reviewTag}</Chip>}
          {e.flagged && <Chip tone="solid">已报告</Chip>}
        </div>
        <Body e={e} />
        <div className="tabular flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-ink-3">
          <span>{modelLabel(e.model)}</span>
          {e.verifier && <span>复核 {e.verifier}</span>}
          {e.kind === 'listen' && e.tts && <span>语音 {e.tts}</span>}
          <span>{ymd(e.t)}</span>
        </div>
      </div>
      <History e={e} />
      <div className="flex gap-1 border-t border-line bg-surface-2/40 px-3 py-2">
        <button
          type="button"
          onClick={() => (e.flagged ? bank.unflag(e.id) : bank.flag(e.id, '报告问题'))}
          className="press min-h-10 cursor-pointer rounded-[9px] px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          {e.flagged ? '取消报告' : '报告问题'}
        </button>
        <button type="button" onClick={onRemove} className="press ml-auto min-h-10 cursor-pointer rounded-[9px] px-3 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-bad">
          删除
        </button>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ 页面

/** 小题正确率（自己的作答） */
const pctOf = (list: BankEntry[]) => {
  let got = 0;
  let of = 0;
  for (const e of list) for (const a of e.attempts) {
    if (e.kind === 'trans') {
      got += (a.score ?? 0) >= 7 ? 1 : 0;
      of++;
    } else {
      got += a.right;
      of += a.total;
    }
  }
  return of ? Math.round((got / of) * 100) : null;
};

export const BankPage = () => {
  useBank();
  const [tab, setTab] = useState<Tab>('grammar');
  const [sub, setSub] = useState<'single' | 'passage'>('single');
  const [done, setDone] = useState<Done>('all');
  const [src, setSrc] = useState<'all' | BankSource>('all');
  const [model, setModel] = useState('all');
  const [time, setTime] = useState('all');
  const [paper, setPaper] = useState('all');
  const [reported, setReported] = useState(false);
  const [topic, setTopic] = useState('');
  const [more, setMore] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [cur, setCur] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    void bank.load();
  }, []);

  const kind = tab === 'grammar' ? (sub === 'single' ? 'grammar' : 'passage') : tab;
  const all = [...bank.entries.values()];
  const counts: Record<Tab, number> = {
    grammar: all.filter((e) => e.kind === 'grammar' || e.kind === 'passage').length,
    listen: all.filter((e) => e.kind === 'listen').length,
    read: all.filter((e) => e.kind === 'read').length,
    trans: all.filter((e) => e.kind === 'trans').length,
  };
  const ofKind = all.filter((e) => e.kind === kind);
  const now = Date.now();

  // 换类型时清掉筛选和勾选
  const switchTo = (t: Tab, s = sub) => {
    setTab(t);
    setSub(s);
    setSel(new Set());
    setCur(null);
    setSrc('all');
    setModel('all');
    setPaper('all');
    setTopic('');
    setLimit(PAGE);
  };

  const sources = [...new Set(ofKind.map((e) => e.source))];
  const models = [...new Set(ofKind.map((e) => e.model))].sort((a, b) => (a ? (b ? a.localeCompare(b) : -1) : 1));
  const papers = [...new Set(ofKind.map(paperOf))].sort();
  const needle = q.trim().toLowerCase();

  /** 除了考点以外的条件都算上：考点后面的数字就是点了能看到几题 */
  const pool = useMemo(
    () =>
      ofKind
        .filter((e) => {
          if (!reported && e.flagged) return false;
          if (done === 'none' && e.attempts.length) return false;
          if (done === 'wrong' && !everWrong(e)) return false;
          if (done === 'right' && !everRight(e)) return false;
          if (src !== 'all' && e.source !== src) return false;
          if (model !== 'all' && e.model !== (model === '-' ? '' : model)) return false;
          if (time !== 'all' && e.t < now - Number(time) * DAY) return false;
          if (paper !== 'all' && paperOf(e) !== paper) return false;
          if (needle && !textOf(e).toLowerCase().includes(needle)) return false;
          return true;
        })
        .sort((a, b) => b.t - a.t),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bank.version(), kind, reported, done, src, model, time, paper, needle],
  );
  const topics = useMemo(() => {
    const m = new Map<string, { id: string; label: string; order: number; n: number }>();
    for (const e of pool) {
      const t = topicOf(e);
      if (!t) continue;
      const x = m.get(t.id);
      if (x) x.n++;
      else m.set(t.id, { ...t, n: 1 });
    }
    return [...m.values()].sort((a, b) => a.order - b.order || b.n - a.n);
  }, [pool]);
  const topicOn = topics.some((t) => t.id === topic) ? topic : '';
  const shown = topicOn ? pool.filter((e) => topicOf(e)?.id === topicOn) : pool;
  /** “更多筛选”里动过几项 */
  const extra = [model !== 'all', time !== 'all', src !== 'all', reported].filter(Boolean).length;
  const visible = shown.slice(0, limit);
  const current = (cur && bank.get(cur)) || null;
  const selected = shown.filter((e) => sel.has(e.id));
  const allOn = shown.length > 0 && selected.length === shown.length;

  const byModel = models.map((m) => {
    const list = ofKind.filter((e) => e.model === m);
    return { m, n: list.length, pct: pctOf(list) };
  });

  /** 宽屏上详情在右边；窄屏从底部弹出，关掉还在原来的位置 */
  const wide = useMediaQuery('(min-width: 1024px)');
  const shownRef = useRef<BankEntry | null>(null);
  if (current) shownRef.current = current;

  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const remove = async (ids: string[]) => {
    if (!ids.length) return;
    if (!(await confirmDialog({ title: `删除 ${ids.length} 题？`, body: '错题本和成绩记录不受影响。', confirmText: '删除', danger: true }))) return;
    await bank.remove(ids);
    setSel(new Set());
    if (cur && ids.includes(cur)) setCur(null);
    toast('已删除', 'ok');
  };

  const start = async () => {
    const list = selected;
    if (!list.length) return;
    if (kind === 'grammar') {
      if (!(await mayReplace('grammar'))) return;
      startReplay(
        (list as GrammarEntry[]).map((e) => e.item),
        { title: '语法 · 题库练习', fromBank: true },
      );
      return navigate('/grammar/quiz');
    }
    if (kind === 'passage') {
      const ps = list as PassageEntry[];
      const p = ps[0].paper;
      const same = ps.filter((e) => e.paper === p);
      if (!(await mayReplace('exam'))) return;
      if (!startExamFromPassages(p, same.map((e) => ({ section: e.section, passage: e.passage })))) return toast('这几篇无法组卷', 'bad');
      if (same.length < ps.length) toast(`只练${p === 8 ? '专八' : '专四'}的 ${same.length} 篇`);
      return navigate('/grammar/exam');
    }
    if (kind === 'listen') {
      const ls = list as ListenEntry[];
      const level = ls[0].level;
      const seen = new Set<string>();
      const pick = ls.filter((e) => e.level === level && !seen.has(e.task) && !!seen.add(e.task));
      if (pick.some((e) => e.content.segments.some((g) => !(g.id in e.audio)))) {
        const err = listenConfigError();
        if (err) return toast(`部分录音需要重新合成：${err}`, 'bad');
      }
      if (!(await mayReplace('listen'))) return;
      startListen({ level, mode: 'practice', accent: 'mix', entries: pick });
      if (pick.length < ls.length) toast('同一部分只练第一套');
      return navigate('/listen/prep');
    }
    if (kind === 'read') {
      const rs = list as ReadEntry[];
      const p = rs[0].paper;
      const seen = new Set<string>();
      const pick = rs.filter((e) => e.paper === p && !seen.has(e.task) && !!seen.add(e.task));
      if (!(await mayReplace('read'))) return;
      startRead({ paper: p, mode: 'practice', entries: pick });
      if (pick.length < rs.length) toast('同一部分只练第一套');
      return navigate('/read/prep');
    }
    const ts = list as TransEntry[];
    const err = transConfigError();
    if (err) return toast(`AI 批改不可用：${err}`, 'bad');
    if (!(await mayReplace('trans'))) return;
    const dirs = new Set<TransDir>(ts.map((e) => e.s.dir));
    startTranslate({ dir: dirs.size === 1 ? [...dirs][0] : 'mix', level: ts[0].s.level, topics: [], count: ts.length }, ts.map((e) => e.s), { fromBank: true });
    navigate('/translate/quiz');
  };

  const total = all.length;
  const at = (t: Tab) => TABS.findIndex((x) => x.id === t);

  return (
    <div className="flex flex-col gap-5 pb-20">
      <PageHeader title="题库" aside={<span className="tabular font-mono text-sm font-semibold text-ink-3">{total.toLocaleString()} 题</span>} />

      <Segmented tabs fill label="题目类型" value={tab} onChange={(t) => withTransition(() => switchTo(t), 'tab', at(t) > at(tab) ? 1 : -1)} options={TABS.map((t) => ({ value: t.id, label: t.label, count: counts[t.id] }))} className="intro" />

      <div className="tab-pane flex flex-col gap-5">
      <div className="intro flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {tab === 'grammar' && (
            <Pills
              label="单题或短文"
              value={sub}
              onChange={(v) => switchTo('grammar', v)}
              options={[
                { value: 'single', label: '单题' },
                { value: 'passage', label: '短文' },
              ]}
            />
          )}
          <Pills
            label="作答"
            value={done}
            onChange={setDone}
            options={[
              { value: 'all', label: '全部' },
              { value: 'none', label: '没做过' },
              { value: 'wrong', label: '做错过' },
              { value: 'right', label: '做对过' },
            ]}
          />
          <span className="flex flex-wrap items-center gap-2">
            {topics.length > 1 && (
              <Select
                label={kind === 'grammar' || kind === 'trans' ? '考点' : '部分'}
                value={topicOn || 'all'}
                onChange={(v) => {
                  setTopic(v === 'all' ? '' : v);
                  setLimit(PAGE);
                }}
                options={[{ value: 'all', label: '全部' }, ...topics.map((t) => ({ value: t.id, label: `${t.label}（${t.n}）` }))]}
              />
            )}
            {papers.length > 1 && <Select label="卷别" value={paper} onChange={setPaper} options={[{ value: 'all', label: '全部' }, ...papers.map((p) => ({ value: p, label: p }))]} />}
          </span>
          <span className="flex min-w-0 flex-[1_1_260px] items-center gap-2 sm:justify-end">
            <label className="flex min-h-11 max-w-[300px] min-w-0 flex-1 items-center gap-2 rounded-[11px] border border-line bg-surface px-3">
              <IconSearch size={16} className="shrink-0 text-ink-3" />
              <input type="search" aria-label="搜索题干" placeholder="搜索题干" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 border-none bg-transparent text-sm text-ink outline-none placeholder:text-ink-3" />
            </label>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore((v) => !v)}
              className={cx('press flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-[11px] border px-3 text-[13px] font-semibold', extra ? 'border-accent text-accent-strong' : 'border-line bg-surface text-ink-2 hover:border-line-strong')}
            >
              更多筛选{extra > 0 && <span className="tabular font-mono">{extra}</span>}
              <IconChevronDown size={15} className="chev" />
            </button>
          </span>
        </div>
        <Reveal open={more} className="flex flex-wrap items-center gap-2.5">
          <Select
            label="模型"
            value={model}
            onChange={setModel}
            options={[{ value: 'all', label: '全部' }, ...byModel.map((x) => ({ value: x.m || '-', label: `${modelLabel(x.m)}（${x.n} 题${x.pct == null ? '' : `，对 ${x.pct}%`}）` }))]}
          />
          {sources.length > 1 && <Select label="来源" value={src} onChange={(v) => setSrc(v as typeof src)} options={[{ value: 'all', label: '全部' }, ...sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))]} />}
          <Select
            label="时间"
            value={time}
            onChange={setTime}
            options={[
              { value: 'all', label: '全部' },
              { value: '7', label: '近 7 天' },
              { value: '30', label: '近 30 天' },
            ]}
          />
          <button
            type="button"
            aria-pressed={reported}
            onClick={() => setReported((v) => !v)}
            className={cx('press flex min-h-11 cursor-pointer items-center gap-2 rounded-full border-[1.5px] pr-3.5 pl-3 text-[13px] font-semibold', reported ? 'border-ink bg-ink text-bg' : 'border-line-strong bg-surface text-ink')}
          >
            含已报告
          </button>
        </Reveal>
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_540px] flex-col gap-3">
          <Card as="section" aria-label="题目" className="intro overflow-hidden p-0">
            <div className="flex items-center gap-1 border-b border-line bg-surface-2/30 py-1.5 pr-4 pl-2">
              <button
                type="button"
                role="checkbox"
                aria-checked={allOn ? 'true' : selected.length ? 'mixed' : 'false'}
                aria-label="全选"
                onClick={() => setSel(allOn ? new Set() : new Set(shown.map((e) => e.id)))}
                className="press grid size-11 cursor-pointer place-items-center rounded-[10px]"
              >
                <Box state={allOn ? 'on' : selected.length ? 'some' : 'off'} />
              </button>
              <span className="text-[13px] text-ink-3">全选</span>
              <span className="tabular ml-auto font-mono text-xs text-ink-3">
                {shown.length} / {ofKind.length}
              </span>
            </div>
            {!shown.length && <p className="px-6 py-14 text-center text-[15px] text-ink-3">{ofKind.length ? '没有符合条件的题' : '还没有题'}</p>}
            {visible.map((e) => {
              const on = sel.has(e.id);
              const active = cur === e.id;
              const st = statsOf(e);
              const until = coolUntil(e);
              const cooling = until > now;
              const muted = !!e.flagged || cooling;
              return (
                <div key={e.id} data-testid="bank-row" className={cx('flex items-start gap-1 border-t border-line py-2 pr-4 pl-2 first-of-type:border-t-0', active && 'bg-accent-soft/50')}>
                  <button type="button" role="checkbox" aria-checked={on} aria-label="选择" onClick={() => toggle(e.id)} className="press grid size-11 shrink-0 cursor-pointer place-items-center rounded-[10px]">
                    <Box state={on ? 'on' : 'off'} />
                  </button>
                  <button type="button" aria-pressed={active} onClick={() => setCur(active ? null : e.id)} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-2 py-1.5 text-left">
                    <span lang={e.kind === 'trans' && e.s.dir === 'zh-es' ? 'zh' : 'es'} className={cx('block truncate font-display text-[16.5px] leading-snug', muted ? 'text-ink-3' : 'text-ink')}>
                      {stemOf(e)}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {tagsOf(e).map((t, k) => (
                        <Chip key={t} tone={k === 0 ? 'accent' : 'plain'}>
                          {t}
                        </Chip>
                      ))}
                      <Chip tone="solid">{paperOf(e)}</Chip>
                      {e.kind === 'listen' && <Chip>{Object.keys(e.audio).length ? dur(seconds(e)) : '无录音'}</Chip>}
                      {e.review === 'split' && <Chip tone="warn">有分歧</Chip>}
                      {e.flagged && <Chip tone="solid">已报告</Chip>}
                      {cooling && !e.flagged && <span className="text-xs text-ink-3">{md(until)} 后可再出</span>}
                      <span className="text-xs text-ink-3 sm:hidden">{accText(e)}</span>
                    </span>
                  </button>
                  <div className="flex w-[148px] shrink-0 flex-col items-end gap-2 pt-2.5 max-sm:hidden">
                    <span className={cx('flex items-center gap-1.5 text-[13px] whitespace-nowrap', st.n ? 'text-ink-2' : 'text-ink-3')}>
                      {st.n > 0 && <span role="img" aria-label={st.lastOk ? '上次做对' : '上次做错'} className={cx('size-2 rounded-full', st.lastOk ? 'bg-ok' : 'bg-bad')} />}
                      {accText(e)}
                    </span>
                    <span className="tabular font-mono text-xs text-ink-3">{ymd(e.t)}</span>
                  </div>
                </div>
              );
            })}
            {shown.length > limit && (
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="press min-h-12 w-full cursor-pointer border-t border-line text-sm font-semibold text-accent hover:bg-accent-soft/40">
                显示更多
              </button>
            )}
          </Card>
        </div>

        {wide && (
          <aside aria-label="题目详情" className="intro sticky top-8 max-h-[calc(100dvh-4rem)] min-w-0 flex-[1_1_340px] overflow-hidden overflow-y-auto rounded-[20px] border border-line bg-surface">
            {current ? <Preview key={current.id} e={current} onRemove={() => void remove([current.id])} /> : <p className="px-6 py-14 text-center text-[15px] text-ink-3">选一题查看</p>}
          </aside>
        )}
      </div>
      </div>

      {!wide && (
        <Sheet open={!!current} onClose={() => setCur(null)} title="题目详情">
          {shownRef.current && (
            <div className="-mx-5 -mb-5">
              <Preview key={shownRef.current.id} e={shownRef.current} onRemove={() => void remove([shownRef.current!.id])} />
            </div>
          )}
        </Sheet>
      )}

      {selected.length > 0 && (
        <div className="animate-rise fixed inset-x-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-[760px] items-center gap-2 rounded-2xl bg-hero py-2.5 pr-2.5 pl-5 text-hero-ink shadow-[0_10px_28px_rgb(21_23_28/0.18)] lg:bottom-6">
          <span className="text-[15px] font-bold">
            已选 <span className="tabular font-mono">{selected.length}</span> 题
          </span>
          <button type="button" onClick={() => setSel(new Set())} className="press min-h-10 cursor-pointer rounded-[9px] px-2.5 text-[13px] text-hero-ink-2 hover:text-hero-ink max-sm:hidden">
            取消选择
          </button>
          <span className="flex-1" />
          <Button variant="ghost" className="!text-hero-ink" aria-label="删除" onClick={() => void remove(selected.map((e) => e.id))}>
            <IconTrash size={15} />
            <span className="max-sm:hidden">删除</span>
          </Button>
          <button type="button" onClick={() => void start()} className="press flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-hero-ink px-4.5 text-sm font-bold text-hero hover:opacity-90">
            开始练习
          </button>
        </div>
      )}
    </div>
  );
};
