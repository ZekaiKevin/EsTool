// 语法练习：两套互不相干的系统——模拟考试（整套卷子，只选专四 / 专八）和专项练习（自选考点）。
import { withTransition } from '../../app/router';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Segmented } from '../../components/ui';
import { PageHeader } from '../common';
import { ExamStart } from './ExamStart';
import { PracticeSetup, prefsOf } from './GrammarSetup';

const MODES = [
  { value: 'exam' as const, label: '模拟考试' },
  { value: 'practice' as const, label: '专项练习' },
];

export const GrammarPage = () => {
  const s = useSettings();
  const g = prefsOf(s.grammar);
  const setMode = (mode: 'exam' | 'practice') => {
    if (mode === g.mode) return;
    withTransition(() => store.updateSettings({ grammar: { ...g, mode } as never }), 'tab', mode === 'practice' ? 1 : -1);
  };
  return (
    <div className="flex flex-col gap-7">
      <PageHeader title="语法练习" aside={<Segmented label="练习方式" value={g.mode} onChange={setMode} options={MODES} />} />
      <div key={g.mode} className="tab-pane flex flex-col gap-7">
        {g.mode === 'exam' ? <ExamStart /> : <PracticeSetup />}
      </div>
    </div>
  );
};
