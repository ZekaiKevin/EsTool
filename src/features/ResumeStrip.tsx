// 没做完的一组练习：接着做，或者放弃。首页列出所有练习和试卷，各自的开始页只列自己的；一题没答的不显示。
import { useEffect, useSyncExternalStore } from 'react';
import { navigate } from '../app/router';
import { activeStore, getActiveSession, getProgress, setActiveSession } from '../app/session';
import { Button, Card, confirmDialog } from '../components/ui';
import { IconPen, IconX } from '../components/icons';
import { clearGrammarRun, getGrammarRun, grammarProgress, useGrammarRun } from './grammar/run';
import { clearExam, useExam } from './grammar/exam';
import { answeredCount, discardListen, loadListen, useListen } from './listen/run';
import { answeredOf, discardFinal, loadFinal, useFinal } from './final/run';
import { discardRead, loadRead, readAnswered, useRead } from './read/run';
import { discardTrans, loadTrans, useTrans } from './translate/run';
import { PAPERS as READ_PAPERS } from '../lib/read/model';
import { setLabel } from '../lib/bank/model';

interface Left {
  title: string;
  /** “3 / 20” 或 “已答 6” */
  at: string;
  go: () => void;
  drop: () => void;
}

const askDrop = (title: string) => confirmDialog({ title: `放弃未完成的「${title}」？`, body: '已答的题不受影响。', confirmText: '放弃' });

/** 今日复习：没做完的词还在今天的队列里，换掉什么都不会丢 */
export const isReview = (x: { compareKey: string } | null | undefined) => !!x?.compareKey.startsWith('review');

/** 开新的一组会顶掉没做完的那组：先问。语法自己占一个位置，单词和变位共用一个 */
export const mayReplace = async (kind: 'vocab' | 'verb' | 'grammar'): Promise<boolean> => {
  const left = kind === 'grammar' ? (grammarProgress()?.verdicts.length ? getGrammarRun() : null) : getProgress()?.verdicts.length ? getActiveSession() : null;
  return !left || isReview(left) || askDrop(left.title);
};

/** 没做完的今日复习：做到第几个 */
export const useReviewLeft = () => {
  const s = useSyncExternalStore(activeStore.subscribe, activeStore.get);
  const n = getProgress()?.verdicts.length ?? 0;
  return s && n && isReview(s) ? { done: n, total: s.questions.length } : null;
};

const useLeft = (kind?: 'vocab' | 'verb' | 'grammar'): Left[] => {
  const s = useSyncExternalStore(activeStore.subscribe, activeStore.get);
  const run = useGrammarRun();
  const exam = useExam();
  const listen = useListen();
  const final = useFinal();
  const read = useRead();
  const trans = useTrans();
  const list: Left[] = [];
  const n = getProgress()?.verdicts.length ?? 0;
  if (s && n && (kind ? kind === s.kind : !isReview(s))) list.push({ title: s.title, at: `${n} / ${s.questions.length}`, go: () => navigate(`/${s.kind}/quiz`), drop: () => setActiveSession(null) });
  const g = run ? (grammarProgress()?.verdicts.length ?? 0) : 0;
  if (run && g && (!kind || kind === 'grammar')) list.push({ title: run.title, at: `${g} / ${Math.max(run.total, run.items.length)}`, go: () => navigate('/grammar/quiz'), drop: clearGrammarRun });
  if (kind) return list;
  const paper = (title: string, answered: number, to: string, drop: () => void) => answered && list.push({ title, at: `已答 ${answered}`, go: () => navigate(to), drop });
  if (exam) paper(exam.title, Object.values(exam.answers).filter((v) => v.trim()).length, '/grammar/exam', clearExam);
  if (listen) paper(`DELE ${listen.level} 听力`, answeredCount(listen), '/listen/exam', () => void discardListen());
  if (final) paper(`期末听力${setLabel(final.set)}`, answeredOf(final), '/listen/final/exam', () => void discardFinal());
  if (read) paper(`${READ_PAPERS[read.paper].name}阅读`, readAnswered(read), '/read/exam', discardRead);
  if (trans) {
    const done = trans.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length;
    if (done && done < trans.items.length) list.push({ title: trans.course ? '课内翻译' : '翻译', at: `${done} / ${trans.items.length}`, go: () => navigate('/translate/quiz'), drop: () => void discardTrans() });
  }
  return list;
};

export const ResumeStrip = ({ kind }: { kind?: 'vocab' | 'verb' | 'grammar' }) => {
  const list = useLeft(kind);
  useEffect(() => {
    if (!kind) void Promise.all([loadListen(), loadFinal(), loadRead(), loadTrans()]).catch(() => {});
  }, [kind]);
  if (!list.length) return null;
  return (
    <Card aria-label="没做完的练习" className="intro divide-y divide-surface-2">
      {list.map((x) => (
        <div key={x.title} data-testid="resume" className="flex items-center gap-3 py-2 pr-2.5 pl-4">
          <IconPen size={17} className="shrink-0 text-accent" />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5">
            <b className="truncate text-[15px] font-semibold">{x.title}</b>
            <span className="tabular text-[13px] whitespace-nowrap text-ink-3">未完成 · {x.at}</span>
          </span>
          <Button size="sm" variant="secondary" onClick={x.go}>
            继续
          </Button>
          <button type="button" aria-label={`放弃 ${x.title}`} title="放弃" onClick={async () => (await askDrop(x.title)) && x.drop()} className="press -ml-1.5 grid size-10 shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink">
            <IconX size={16} />
          </button>
        </div>
      ))}
    </Card>
  );
};
