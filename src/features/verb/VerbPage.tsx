// 变位：特训（选时态、选动词，写形式）和时间轴（按时间找时态），标题右边切换。
import { withTransition } from '../../app/router';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Segmented } from '../../components/ui';
import { PageHeader } from '../shared/common';
import { ResumeStrip } from '../shared/ResumeStrip';
import { AxisSetup } from './AxisSetup';
import { VerbSetup } from './VerbSetup';

const VIEWS = [
  { value: 'drill' as const, label: '特训' },
  { value: 'axis' as const, label: '时间轴' },
];

export const VerbPage = () => {
  const view = useSettings().verb.view === 'axis' ? 'axis' : 'drill';
  const setView = (v: 'drill' | 'axis') => {
    if (v === view) return;
    withTransition(() => store.updateSettings({ verb: { view: v } }), 'tab', v === 'axis' ? 1 : -1);
  };
  return (
    <div className="flex flex-col gap-7">
      <PageHeader title={view === 'axis' ? '时态时间轴' : '变位特训'} aside={<Segmented label="练习方式" value={view} onChange={setView} options={VIEWS} />} />
      <ResumeStrip kind="verb" />
      <div key={view} className="tab-pane">
        {view === 'axis' ? <AxisSetup /> : <VerbSetup />}
      </div>
    </div>
  );
};
