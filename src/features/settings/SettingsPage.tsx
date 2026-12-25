// 设置：按用途分四页（通用、AI 接口、听力语音、数据），每页一栏、一组一组往下。
// 分页写在地址里（/settings/ai、/settings/voice、/settings/data），别处的“去设置”能直接跳到要改的那一页。
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { navigate, useRoute } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { getSpanishVoices, speak, subscribeVoices, voiceCount } from '../../app/feedback';
import { voiceLabel } from '../../lib/spanish/speech';
import { store } from '../../lib/db/store';
import { brainstormStats } from '../../lib/db/stats';
import { usageStore, usageSummary } from '../../lib/ai/usage';
import { resetEverything } from '../../lib/db/reset';
import { backupFile } from '../../app/Guard';
import { Button, Card, InfoTip, Notice, Segmented, Stepper, Switch, confirmDialog, toast } from '../../components/ui';
import { IconDownload, IconUpload } from '../../components/icons';
import { PageHeader, SelectBox } from '../shared/common';
import { runImport } from '../library/importer';
import { AiSettingsForm } from './AiSettingsForm';
import { AutoArchive } from './AutoArchive';
import { TtsSettingsForm } from './TtsSettingsForm';

declare const __APP_VERSION__: string;

const TABS = [
  { value: '', label: '通用' },
  { value: 'ai', label: 'AI 接口' },
  { value: 'voice', label: '听力语音' },
  { value: 'data', label: '数据' },
] as const;
type Tab = (typeof TABS)[number]['value'];

/** 一组设置。rows：里面是一行一项，行与行之间有分隔线 */
const Group = ({ title, tip, rows, children }: { title: string; tip?: ReactNode; rows?: boolean; children: ReactNode }) => (
  <section className="intro flex flex-col gap-2.5" aria-label={title}>
    <div className="flex items-center gap-2 px-1">
      <h2 className="text-[15px] font-bold text-ink-2">{title}</h2>
      {tip && <InfoTip label={`${title}：说明`}>{tip}</InfoTip>}
    </div>
    <Card as="div" className={rows ? 'divide-y divide-surface-2 px-5 py-1 sm:px-6 [&>*]:min-h-15' : 'flex flex-col gap-5 p-5 sm:p-6'}>
      {children}
    </Card>
  </section>
);

const Row = ({ label, tip, htmlFor, children }: { label: string; tip?: ReactNode; htmlFor?: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
    <span className="flex items-center gap-1.5 text-[15px] font-medium">
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
      {tip && <InfoTip label={`${label}：说明`}>{tip}</InfoTip>}
    </span>
    {children}
  </div>
);

let voiceSnap = { spanish: [] as ReturnType<typeof getSpanishVoices>, total: 0 };
let voiceKey = '';
const getVoicesSnapshot = () => {
  const spanish = getSpanishVoices();
  const total = voiceCount();
  const key = `${total}|${spanish.map((v) => v.voiceURI).join('|')}`;
  if (key !== voiceKey) {
    voiceKey = key;
    voiceSnap = { spanish, total };
  }
  return voiceSnap;
};

const KEYS: [string, string][] = [
  ['Enter', '提交、下一题、开始'],
  ['Ctrl Enter', '算我对'],
  ['Delete', '移出错题本'],
  ["a'  n'", '输入 á、ñ'],
  ['1–4、A–D', '选择题作答'],
  ['H', '查看提示'],
];

const General = () => {
  const s = useSettings();
  const { spanish, total: voiceTotal } = useSyncExternalStore(subscribeVoices, getVoicesSnapshot);
  return (
    <>
      <Group title="练习" rows>
        <Row label="选择题判定">
          <Segmented
            label="选择题判定"
            value={s.choiceJudge}
            onChange={(choiceJudge) => store.updateSettings({ choiceJudge })}
            options={[
              { value: 'pick', label: '立即' },
              { value: 'confirm', label: '确认后' },
              { value: 'end', label: '做完后' },
            ]}
          />
        </Row>
        <Row label="每天新词">
          <Stepper label="每天新词" value={s.newPerDay} min={0} max={60} onChange={(newPerDay) => store.updateSettings({ newPerDay })} suffix=" 个" />
        </Row>
        <Switch checked={s.accentDoubleTap} onChange={(accentDoubleTap) => store.updateSettings({ accentDoubleTap })} label="双击字母输入重音" tip="aa 变成 á，nn 变成 ñ" />
      </Group>
      <Group title="外观与声音" rows>
        <Row label="主题">
          <Segmented
            label="主题"
            value={s.theme}
            onChange={(theme) => store.updateSettings({ theme })}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
            ]}
          />
        </Row>
        <Switch checked={s.sound} onChange={(sound) => store.updateSettings({ sound })} label="答题音效" />
        <Switch checked={s.autoSpeak} onChange={(autoSpeak) => store.updateSettings({ autoSpeak })} label="答完自动朗读" />
        {spanish.length ? (
          <Row label="朗读声音">
            <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
              <SelectBox
                label="朗读声音"
                value={spanish.some((v) => v.voiceURI === s.voice) ? s.voice : ''}
                onChange={(voice) => store.updateSettings({ voice })}
                options={[{ value: '', label: '自动' }, ...spanish.map((v) => ({ value: v.voiceURI, label: voiceLabel(v) }))]}
                className="min-w-0 max-w-64 flex-1"
              />
              <Button size="sm" variant="ghost" onClick={() => speak('Buenas tardes, ¿qué tal?', true)}>
                试听
              </Button>
            </div>
          </Row>
        ) : voiceTotal > 0 ? (
          <Row label="朗读声音">
            <span className="text-sm text-warn">此设备没有西语声音</span>
          </Row>
        ) : null}
      </Group>
      <div className="hidden lg:block">
        <Group title="快捷键">
          <dl className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
            {KEYS.map(([k, d]) => (
              <div key={k} className="flex items-baseline gap-4">
                <dt className="w-24 shrink-0 font-mono font-semibold text-ink">{k}</dt>
                <dd className="m-0 text-ink-2">{d}</dd>
              </div>
            ))}
          </dl>
        </Group>
      </div>
      <p className="px-1 text-xs text-ink-3">西语助手 v{__APP_VERSION__}</p>
    </>
  );
};

const tokens = (n: number) => (n < 10_000 ? n.toLocaleString('en-US') : `${(n / 10_000).toFixed(1)} 万`);

/** 两列数字的小表 */
const Table = ({ head, rows }: { head: [string, string, string]; rows: [string, ReactNode, ReactNode][] }) => (
  <dl className="grid grid-cols-[auto_1fr_1fr] gap-x-5 gap-y-1.5 text-[13px]">
    <dt className="text-ink-3">{head[0]}</dt>
    <dd className="m-0 text-ink-3">{head[1]}</dd>
    <dd className="m-0 text-ink-3">{head[2]}</dd>
    {rows.map(([k, a, b]) => (
      <div key={k} className="contents">
        <dt className="text-ink-3">{k}</dt>
        <dd className="tabular m-0 font-mono">{a}</dd>
        <dd className="tabular m-0 font-mono">{b}</dd>
      </div>
    ))}
  </dl>
);

const Ai = () => {
  const s = useSettings();
  const g = s.grammar;
  const bs = useDerived(() => brainstormStats(store.sessions));
  const sum = usageSummary(useSyncExternalStore(usageStore.subscribe, usageStore.get));
  return (
    <>
      <Group title="接口" tip="API Key 仅在浏览器与接口之间传输">
        <AiSettingsForm />
      </Group>
      <Group title="出题" rows>
        <Switch checked={g.verify} onChange={(verify) => store.updateSettings({ grammar: { verify } })} label="AI 复核" tip="提高题目准确性，消耗更多额度" />
        {g.verify && (
          <Row label="复核模型" htmlFor="verify-model">
            <input
              id="verify-model"
              className="min-h-10 w-full max-w-[280px] rounded-[10px] border border-line-strong bg-bg px-3 font-mono text-sm text-ink outline-none placeholder:font-sans focus:border-accent"
              list="ai-models"
              value={g.verifyModel || ''}
              onChange={(e) => store.updateSettings({ grammar: { verifyModel: e.target.value } })}
              onBlur={(e) => e.target.value !== e.target.value.trim() && store.updateSettings({ grammar: { verifyModel: e.target.value.trim() } })}
              placeholder="与出题模型相同"
              autoComplete="off"
              spellCheck={false}
            />
          </Row>
        )}
        <Switch checked={!!g.brainstorm} onChange={(brainstorm) => store.updateSettings({ grammar: { brainstorm } })} label="多样化出题（测试）" tip="减少雷同题目，出题稍慢" />
        {(bs.on.n > 0 || bs.off.n > 0) && (
          <div className="py-4">
            <Table
              head={['', '开', '关']}
              rows={[
                ['组数', bs.on.n, bs.off.n],
                ['句式重复度', bs.on.repeat == null ? '—' : `${bs.on.repeat}%`, bs.off.repeat == null ? '—' : `${bs.off.repeat}%`],
                ['每 10 题重新生成', bs.on.rejectPer10 ?? '—', bs.off.rejectPer10 ?? '—'],
              ]}
            />
          </div>
        )}
      </Group>
      {sum && (
        <Group title="用量">
          <Table
            head={['token', '输入', '输出']}
            rows={[
              ['今天', tokens(sum.today.input), tokens(sum.today.output)],
              ['本月', tokens(sum.month.input), tokens(sum.month.output)],
            ]}
          />
        </Group>
      )}
    </>
  );
};

const Data = () => {
  const fileRef = useRef<HTMLInputElement>(null);
  const stats = useDerived(() => ({ cards: store.cards.size, logs: store.logs.length, ai: store.aiMistakes.size, sessions: store.sessions.length }));
  const restore = async (el: HTMLInputElement) => {
    const files = [...(el.files || [])];
    el.value = '';
    for (const r of await runImport(files)) toast(r.state === 'bad' ? `导入失败：${r.text}` : r.text, r.state === 'bad' ? 'bad' : 'ok', 5000);
  };
  return (
    <>
      {!store.persistent && <Notice tone="warn">此浏览器无法保存数据，关闭页面后进度将丢失</Notice>}
      <Group title="自动存档">
        <AutoArchive />
      </Group>
      <Group title="备份" tip="数据仅保存在此浏览器">
        <dl className="tabular grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          {(
            [
              ['复习卡片', stats.cards, '张'],
              ['作答记录', stats.logs, '条'],
              ['语法错题', stats.ai, '题'],
              ['练习记录', stats.sessions, '组'],
            ] as const
          ).map(([k, n, u]) => (
            <div key={k} className="flex flex-col gap-0.5">
              <dt className="text-[13px] text-ink-3">{k}</dt>
              <dd className="m-0 text-[15px] font-semibold">
                {n.toLocaleString()} {u}
              </dd>
            </div>
          ))}
        </dl>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void restore(e.target)} data-testid="backup-file" />
        <div className="flex flex-wrap gap-2.5">
          <Button variant="secondary" onClick={backupFile}>
            <IconDownload size={16} /> 导出备份
          </Button>
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>
            <IconUpload size={16} /> 导入备份
          </Button>
        </div>
      </Group>
      <Group title="清空" rows>
        <Row label="所有数据和设置">
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              if (!(await confirmDialog({ title: '清空所有数据？', body: '复习进度、错题、练习记录、题库、录音、词典、文章、导入的词库和设置将被删除，此操作无法撤销。存档文件夹里的文件会保留。', confirmText: '清空', danger: true }))) return;
              await resetEverything();
              location.reload();
            }}
          >
            清空所有数据
          </Button>
        </Row>
      </Group>
    </>
  );
};

export const SettingsPage = () => {
  const route = useRoute();
  const tab = (TABS.find((t) => t.value && route === `/settings/${t.value}`)?.value ?? '') as Tab;
  const at = (t: Tab) => TABS.findIndex((x) => x.value === t);
  // 换分页不进历史：后退回到来的地方，不在四页之间倒着走
  const go = (t: Tab) => t !== tab && navigate(t ? `/settings/${t}` : '/settings', { replace: true, kind: 'tab', dir: at(t) > at(tab) ? 1 : -1, keepScroll: true });
  return (
    <div className="flex w-full max-w-[760px] flex-col gap-6">
      <PageHeader title="设置" />
      <Segmented tabs fill label="设置分类" value={tab} onChange={go} options={TABS.map((t) => ({ ...t }))} />
      <div key={tab} className="tab-pane flex flex-col gap-7">
        {tab === 'ai' ? (
          <Ai />
        ) : tab === 'voice' ? (
          <Group title="语音接口">
            <TtsSettingsForm />
          </Group>
        ) : tab === 'data' ? (
          <Data />
        ) : (
          <General />
        )}
      </div>
    </div>
  );
};
