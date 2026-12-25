// 开始页的“出题方式”：AI 出题 / 从题库挑 / 混合；后两种再选范围（没做过 / 做错过 / 全部），旁边一行数量。
import { useSyncExternalStore } from 'react';
import { Card, cx } from '../../components/ui';
import { Reveal } from '../../components/motion';
import { Pills } from '../listen/ListenStart';
import { bank } from '../../lib/bank/store';
import type { SourceMode, SourcePref, SourceScope } from '../../lib/bank/model';

const MODES: { value: SourceMode; label: string }[] = [
  { value: 'ai', label: 'AI 出题' },
  { value: 'bank', label: '从题库挑' },
  { value: 'mix', label: '混合' },
];
const SCOPES: { value: SourceScope; label: string }[] = [
  { value: 'new', label: '没做过' },
  { value: 'wrong', label: '做错过' },
  { value: 'all', label: '全部' },
];

/** 题库变化时重新渲染 */
export const useBank = () => useSyncExternalStore(bank.subscribe, bank.version);

/**
 * 数量那一行。avail = 题库里能挑的；take = 这一组会从题库拿的（≤ need）；need = 这一组要的。
 * 从题库挑、不够时标红。
 */
export const sourceLine = (mode: SourceMode, avail: number, take: number, need: number, unit = '题'): { text: string; bad: boolean } => {
  if (mode === 'bank') return take >= need ? { text: `题库可用 ${avail} ${unit}`, bad: false } : { text: `题库只有 ${take} ${unit}`, bad: true };
  if (mode === 'mix') return take >= need ? { text: '全部来自题库', bad: false } : { text: `题库 ${take} ${unit} · AI 补 ${need - take} ${unit}`, bad: false };
  return { text: '', bad: false };
};

export const SourceCard = ({ value, onChange, line, className }: { value: SourcePref; onChange: (p: SourcePref) => void; line: { text: string; bad: boolean }; className?: string }) => (
  <Card as="section" aria-label="出题方式" className={cx('intro flex flex-col p-0', className)}>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 sm:px-6">
      <span className="w-16 shrink-0 text-[15px] font-bold">出题方式</span>
      <Pills label="出题方式" value={value.mode} options={MODES} onChange={(mode) => onChange({ ...value, mode })} />
    </div>
    <Reveal open={value.mode !== 'ai'}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line px-5 py-4.5 sm:px-6">
        <span className="w-16 shrink-0 text-[15px] font-bold">范围</span>
        <Pills label="范围" value={value.scope} options={SCOPES} onChange={(scope) => onChange({ ...value, scope })} />
        <span data-testid="source-line" className={cx('text-[13px]', line.bad ? 'font-semibold text-bad' : 'text-ink-3')}>
          {line.text}
        </span>
      </div>
    </Reveal>
  </Card>
);
