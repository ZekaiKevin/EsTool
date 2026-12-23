import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { BankSettings as QuestionBankSettings } from '../bank/BankSettings';
import { bank } from '../../lib/bank/store';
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
import { PageHeader, SelectBox } from '../common';
import { AiSettingsForm } from './AiSettingsForm';
import { DictSettings } from '../dict/DictSettings';
import { CorpusSettings } from '../read/CorpusSettings';
import { BankSettings } from '../translate/BankSettings';
import { AutoArchive } from './AutoArchive';
import { TtsSettingsForm } from './TtsSettingsForm';

declare const __APP_VERSION__: string;

const Section = ({ title, tip, children, delay = 0, id }: { title: string; tip?: ReactNode; children: ReactNode; delay?: number; id?: string }) => (
  <Card id={id} className="intro flex flex-col gap-4 p-6 sm:p-7" style={{ animationDelay: `${delay}ms` }}>
    <div className="flex items-center gap-2">
      <h2 className="text-[17px] font-bold">{title}</h2>
      {tip && <InfoTip label={`${title}：说明`}>{tip}</InfoTip>}
    </div>
    {children}
  </Card>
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

const tokens = (n: number) => (n < 10_000 ? n.toLocaleString('en-US') : `${(n / 10_000).toFixed(1)} 万`);

const AiUsage = () => {
  const sum = usageSummary(useSyncExternalStore(usageStore.subscribe, usageStore.get));
  if (!sum) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr_1fr] gap-x-5 gap-y-1.5 border-t border-surface-2 pt-4 text-[13px]">
      <dt className="text-ink-3">用量（token）</dt>
      <dd className="m-0 text-ink-3">输入</dd>
      <dd className="m-0 text-ink-3">输出</dd>
      <dt className="text-ink-3">今天</dt>
      <dd className="tabular m-0 font-mono">{tokens(sum.today.input)}</dd>
      <dd className="tabular m-0 font-mono">{tokens(sum.today.output)}</dd>
      <dt className="text-ink-3">本月</dt>
      <dd className="tabular m-0 font-mono">{tokens(sum.month.input)}</dd>
      <dd className="tabular m-0 font-mono">{tokens(sum.month.output)}</dd>
    </dl>
  );
};

export const SettingsPage = () => {
  const s = useSettings();
  const { spanish, total: voiceTotal } = useSyncExternalStore(subscribeVoices, getVoicesSnapshot);
  const bs = useDerived(() => brainstormStats(store.sessions));
  const fileRef = useRef<HTMLInputElement>(null);
  const stats = useDerived(() => ({ cards: store.cards.size, logs: store.logs.length, ai: store.aiMistakes.size, sessions: store.sessions.length }));

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const msg = store.importData(JSON.parse(await f.text()));
      toast(msg, 'ok', 5000);
      // 备份里的旧成绩：能补进题库的补进去
      void bank.load().then(() => bank.backfill());
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, 'bad', 5000);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="设置" />
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-6">
          <Section title="外观与声音">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[15px] font-medium">主题</span>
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
            </div>
            <div className="flex flex-col divide-y divide-surface-2">
              <Switch checked={s.sound} onChange={(sound) => store.updateSettings({ sound })} label="答题音效" />
              <Switch checked={s.autoSpeak} onChange={(autoSpeak) => store.updateSettings({ autoSpeak })} label="答完自动朗读" />
            </div>
            {spanish.length ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[15px] font-medium">朗读声音</span>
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
              </div>
            ) : voiceTotal > 0 ? (
              <Notice tone="warn">此设备没有西语朗读声音</Notice>
            ) : null}
          </Section>

          <Section title="答题">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[15px] font-medium">选择题判定</span>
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
            </div>
          </Section>

          <Section title="输入">
            <Switch checked={s.accentDoubleTap} onChange={(accentDoubleTap) => store.updateSettings({ accentDoubleTap })} label="快速双击转重音" />
          </Section>

          <Section id="dict-section" title="词典" tip="双击西语单词查词">
            <DictSettings />
          </Section>

          <Section id="corpus-section" title="阅读语料库">
            <CorpusSettings />
          </Section>

          <Section id="bank-section" title="题库" tip="不进每天的备份">
            <QuestionBankSettings />
          </Section>

          <Section id="trans-bank-section" title="翻译题库">
            <BankSettings />
          </Section>

          <Section title="每日复习">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[15px] font-medium">每天新词</span>
              <Stepper label="每天新词" value={s.newPerDay} min={0} max={60} onChange={(newPerDay) => store.updateSettings({ newPerDay })} suffix=" 个" />
            </div>
          </Section>
        </div>

        <div className="flex flex-col gap-6">
          <Section title="AI 接口" tip="API Key 仅在浏览器与接口之间传输" delay={60}>
            <AiSettingsForm />
            <div className="border-t border-surface-2 pt-2">
              <Switch checked={s.grammar.verify} onChange={(verify) => store.updateSettings({ grammar: { verify } })} label="AI 复核" tip="提高题目准确性，消耗更多额度" />
              {s.grammar.verify && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
                  <span className="flex items-center gap-1.5 text-[15px] font-medium">
                    <label htmlFor="verify-model">复核模型</label>
                  </span>
                  <input
                    id="verify-model"
                    className="min-h-10 w-full max-w-[260px] rounded-[10px] border border-line-strong bg-bg px-3 font-mono text-sm text-ink outline-none placeholder:font-sans focus:border-accent"
                    list="ai-models"
                    value={s.grammar.verifyModel || ''}
                    onChange={(e) => store.updateSettings({ grammar: { verifyModel: e.target.value } })}
                    onBlur={(e) => e.target.value !== e.target.value.trim() && store.updateSettings({ grammar: { verifyModel: e.target.value.trim() } })}
                    placeholder="与出题模型相同"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              )}
              <Switch checked={!!s.grammar.brainstorm} onChange={(brainstorm) => store.updateSettings({ grammar: { brainstorm } })} label="多样化出题（测试）" tip="减少雷同题目，出题稍慢" />
              {(bs.on.n > 0 || bs.off.n > 0) && (
                <dl className="grid grid-cols-[auto_1fr_1fr] gap-x-5 gap-y-1.5 pb-2 text-[13px]">
                  <dt />
                  <dd className="m-0 text-ink-3">开</dd>
                  <dd className="m-0 text-ink-3">关</dd>
                  <dt className="text-ink-3">组数</dt>
                  <dd className="tabular m-0 font-mono">{bs.on.n}</dd>
                  <dd className="tabular m-0 font-mono">{bs.off.n}</dd>
                  <dt className="text-ink-3">句式重复度</dt>
                  <dd className="tabular m-0 font-mono">{bs.on.repeat == null ? '—' : `${bs.on.repeat}%`}</dd>
                  <dd className="tabular m-0 font-mono">{bs.off.repeat == null ? '—' : `${bs.off.repeat}%`}</dd>
                  <dt className="text-ink-3">每 10 题重新生成</dt>
                  <dd className="tabular m-0 font-mono">{bs.on.rejectPer10 ?? '—'}</dd>
                  <dd className="tabular m-0 font-mono">{bs.off.rejectPer10 ?? '—'}</dd>
                </dl>
              )}
            </div>
            <AiUsage />
          </Section>

          <Section title="听力语音" delay={90}>
            <TtsSettingsForm />
          </Section>

          <Section title="数据与备份" tip="数据仅保存在此浏览器" delay={120}>
            {!store.persistent && <Notice tone="warn">此浏览器无法保存数据，关闭页面后进度将丢失</Notice>}
            <AutoArchive />
            <p className="tabular text-sm text-ink-2">
              复习卡片 {stats.cards} 张、作答记录 {stats.logs} 条、语法错题 {stats.ai} 题、练习记录 {stats.sessions} 组
            </p>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
            <div className="flex flex-wrap gap-2.5">
              <Button variant="secondary" onClick={backupFile}>
                <IconDownload size={16} /> 导出备份
              </Button>
              <Button variant="secondary" onClick={() => fileRef.current?.click()}>
                <IconUpload size={16} /> 导入备份
              </Button>
            </div>
            <div className="border-t border-surface-2 pt-4">
              <Button
                variant="danger"
                size="sm"
                onClick={async () => {
                  if (!(await confirmDialog({ title: '清空所有数据？', body: '复习进度、错题、练习记录、题库、录音、词典、语料库、导入的词库和设置将被删除，此操作无法撤销。存档文件夹里的文件会保留。', confirmText: '清空', danger: true }))) return;
                  await resetEverything();
                  location.reload();
                }}
              >
                清空所有数据
              </Button>
            </div>
          </Section>

          <Section title="快捷键" delay={180}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2.5 text-sm">
              {[
                ['Enter', '提交 / 下一题 / 开始'],
                ['Ctrl Enter', '算我对'],
                ['Delete', '移出错题本'],
                ["a'  n'", '输入 á / ñ'],
                ['1–4 / A–D', '选择题作答'],
                ['H', '查看提示'],
              ].map(([k, d]) => (
                <div key={k} className="contents">
                  <dt className="font-mono font-semibold text-ink">{k}</dt>
                  <dd className="text-ink-2">{d}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-ink-3">西语助手 v{__APP_VERSION__}</p>
          </Section>
        </div>
      </div>
    </div>
  );
};
