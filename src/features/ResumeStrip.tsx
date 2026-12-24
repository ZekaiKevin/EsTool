// 没做完的一组练习：接着做，或者放弃。首页和各自的开始页顶上显示；一题没答的不显示。
import { useSyncExternalStore } from 'react';
import { navigate } from '../app/router';
import { activeStore, getActiveSession, getProgress, setActiveSession } from '../app/session';
import { Button, confirmDialog } from '../components/ui';
import { IconPen } from '../components/icons';
import { clearGrammarRun, getGrammarRun, grammarProgress, useGrammarRun } from './grammar/run';

interface Left {
  title: string;
  done: number;
  total: number;
  go: () => void;
  drop: () => void;
}

const askDrop = (title: string) => confirmDialog({ title: `放弃未完成的「${title}」？`, body: '已答的题不受影响。', confirmText: '放弃' });
/** 开新的一组会顶掉没做完的那组：先问。语法自己占一个位置，单词和变位共用一个 */
export const mayReplace = async (kind: 'vocab' | 'verb' | 'grammar'): Promise<boolean> => {
  const left = kind === 'grammar' ? (grammarProgress()?.verdicts.length ? getGrammarRun() : null) : getProgress()?.verdicts.length ? getActiveSession() : null;
  return !left || askDrop(left.title);
};

export const ResumeStrip = ({ kind }: { kind?: 'vocab' | 'verb' | 'grammar' }) => {
  const s = useSyncExternalStore(activeStore.subscribe, activeStore.get);
  const run = useGrammarRun();
  const list: Left[] = [];
  const n = getProgress()?.verdicts.length ?? 0;
  if (s && n && (!kind || kind === s.kind)) list.push({ title: s.title, done: n, total: s.questions.length, go: () => navigate(`/${s.kind}/quiz`), drop: () => setActiveSession(null) });
  const g = run ? (grammarProgress()?.verdicts.length ?? 0) : 0;
  if (run && g && (!kind || kind === 'grammar')) list.push({ title: run.title, done: g, total: Math.max(run.total, run.items.length), go: () => navigate('/grammar/quiz'), drop: clearGrammarRun });
  return list.map((x) => (
    <div key={x.title} data-testid="resume" className="intro flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line bg-surface py-2.5 pr-3 pl-4">
      <IconPen size={17} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1 text-[15px]">
        <b className="font-semibold">{x.title}</b>
        <span className="tabular ml-2 whitespace-nowrap text-ink-3">
          未完成 · {x.done} / {x.total}
        </span>
      </span>
      <span className="flex gap-1.5">
        <Button size="sm" variant="ghost" onClick={async () => (await askDrop(x.title)) && x.drop()}>
          放弃
        </Button>
        <Button size="sm" variant="secondary" onClick={x.go}>
          继续
        </Button>
      </span>
    </div>
  ));
};
