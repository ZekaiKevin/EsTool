// 听力：DELE 和期末模拟两套卷子，标题右边的滑块切换（和语法练习的“模拟考试 / 专项练习”一样，页内分页）。
import { navigate, withTransition, type NavKind } from '../../app/router';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Segmented } from '../../components/ui';
import { PageHeader } from '../shared/common';
import { ListenStart } from './ListenStart';
import { FinalStart } from '../final/FinalStart';

export type ListenView = 'dele' | 'final';

const VIEWS = [
  { value: 'dele' as const, label: 'DELE' },
  { value: 'final' as const, label: '期末' },
];

/** 回到听力页（可指定显示哪一套） */
export const goListen = (view?: ListenView, opts: { replace?: boolean; kind?: NavKind } = {}) => {
  if (view && store.settings.listen.view !== view) store.updateSettings({ listen: { view } });
  navigate('/listen', opts);
};

export const ListenPage = () => {
  const s = useSettings();
  const view: ListenView = s.listen.view === 'final' ? 'final' : 'dele';
  const setView = (v: ListenView) => {
    if (v === view) return;
    withTransition(() => store.updateSettings({ listen: { view: v } }), 'tab', v === 'final' ? 1 : -1);
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="听力" aside={<Segmented label="卷种" value={view} onChange={setView} options={VIEWS} />} />
      <div key={view} className="tab-pane flex flex-col gap-6">
        {view === 'final' ? <FinalStart /> : <ListenStart />}
      </div>
    </div>
  );
};
