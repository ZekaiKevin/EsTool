// 翻译：专四 / 专八（方向、难度、考点，AI 出题或题库）和课内（课本课后的中译西）两个分页。
import { withTransition } from '../../app/router';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Segmented } from '../../components/ui';
import { PageHeader } from '../shared/common';
import { TranslateStart } from './TranslateStart';
import { CourseStart } from './CourseStart';

const TABS = [
  { value: 'exam' as const, label: '专四 / 专八' },
  { value: 'course' as const, label: '课内' },
];

export const TranslatePage = () => {
  const t = useSettings().translate;
  const tab = t.tab === 'course' ? 'course' : 'exam';
  const setTab = (v: 'exam' | 'course') => {
    if (v === tab) return;
    withTransition(() => store.updateSettings({ translate: { tab: v } }), 'tab', v === 'course' ? 1 : -1);
  };
  return (
    <div className="flex flex-col gap-7">
      <PageHeader title="翻译" aside={<Segmented label="翻译" value={tab} onChange={setTab} options={TABS} />} />
      <div key={tab} className="tab-pane flex flex-col gap-7">
        {tab === 'course' ? <CourseStart /> : <TranslateStart />}
      </div>
    </div>
  );
};
