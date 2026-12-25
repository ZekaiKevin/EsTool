// 语法练习：模拟考试（整套卷子，只选专四 / 专八）、专项练习（自选考点）、期末模拟（导入的课程期末单选）。
import { withTransition } from '../../app/router';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Segmented } from '../../components/ui';
import { PageHeader } from '../shared/common';
import { ResumeStrip } from '../shared/ResumeStrip';
import { ExamStart } from './ExamStart';
import { PracticeSetup, prefsOf } from './GrammarSetup';
import { FinalGrammarStart } from './FinalGrammarStart';

const MODES = [
  { value: 'exam' as const, label: '模拟考试' },
  { value: 'practice' as const, label: '专项练习' },
  { value: 'final' as const, label: '期末模拟' },
];
type Mode = (typeof MODES)[number]['value'];
const order = (m: Mode) => MODES.findIndex((x) => x.value === m);

export const GrammarPage = () => {
  const s = useSettings();
  const g = prefsOf(s.grammar);
  const setMode = (mode: Mode) => {
    if (mode === g.mode) return;
    withTransition(() => store.updateSettings({ grammar: { ...g, mode } as never }), 'tab', order(mode) > order(g.mode) ? 1 : -1);
  };
  return (
    <div className="flex flex-col gap-7">
      <PageHeader title="语法练习" aside={<Segmented label="练习方式" value={g.mode} onChange={setMode} options={MODES} />} />
      <div key={g.mode} className="tab-pane flex flex-col gap-7">
        {g.mode === 'practice' && <ResumeStrip kind="grammar" />}
        {g.mode === 'exam' ? <ExamStart /> : g.mode === 'final' ? <FinalGrammarStart /> : <PracticeSetup />}
      </div>
    </div>
  );
};
