// 没做完的一组练习：接着做，或者放弃。首页列出所有练习和试卷，各自的开始页只列自己的；一题没答的不显示。
import { useEffect, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { activeStore, getActiveSession, getProgress, setActiveSession } from '../../app/session';
import { Button, Card, confirmDialog } from '../../components/ui';
import { IconPen, IconX } from '../../components/icons';
import { clearGrammarRun, getGrammarRun, grammarProgress, useGrammarRun } from '../grammar/run';
import { clearExam, getExam, useExam } from '../grammar/exam';
import { answeredCount, discardListen, getListen, loadListen, useListen } from '../listen/run';
import { answeredOf, discardFinal, getFinal, loadFinal, useFinal } from '../final/run';
import { discardRead, getRead, loadRead, readAnswered, useRead } from '../read/run';
import { discardTrans, loadTrans, transNow, useTrans } from '../translate/run';
import { PAPERS as READ_PAPERS } from '../../lib/read/model';
import { setLabel } from '../../lib/bank/model';

type Slot = 'vocab' | 'verb' | 'grammar' | 'exam' | 'listen' | 'final' | 'read' | 'trans';

interface Left {
  slot: Slot;
  title: string;
  /** “3 / 20” 或 “已答 6” */
  at: string;
  /** 放弃的后果：单题练习做一题记一题，整卷和翻译要做完才存 */
  cost: string;
  go: () => void;
  drop: () => void;
}

const askDrop = (x: Left) => confirmDialog({ title: `放弃未完成的「${x.title}」？`, body: x.cost, confirmText: '放弃' });

/** 今日复习：没做完的词还在今天的队列里，换掉什么都不会丢 */
export const isReview = (x: { compareKey: string } | null | undefined) => !!x?.compareKey.startsWith('review');

/** 所有没做完的，一题没答的不算 */
const collect = (): Left[] => {
  const list: Left[] = [];
  const kept = '已答的题不受影响。';
  const s = getActiveSession();
  const n = getProgress()?.verdicts.length ?? 0;
  if (s && n) list.push({ slot: s.kind, title: s.title, at: `${n} / ${s.questions.length}`, cost: kept, go: () => navigate(`/${s.kind}/quiz`), drop: () => setActiveSession(null) });
  const run = getGrammarRun();
  const g = grammarProgress()?.verdicts.length ?? 0;
  if (run && g) list.push({ slot: 'grammar', title: run.title, at: `${g} / ${Math.max(run.total, run.items.length)}`, cost: kept, go: () => navigate('/grammar/quiz'), drop: clearGrammarRun });
  const paper = (slot: Slot, title: string, answered: number, to: string, drop: () => void) =>
    answered && list.push({ slot, title, at: `已答 ${answered}`, cost: `已答的 ${answered} 题不会保存。`, go: () => navigate(to), drop });
  const exam = getExam();
  const listen = getListen();
  const final = getFinal();
  const read = getRead();
  const trans = transNow();
  if (exam) paper('exam', exam.title, Object.values(exam.answers).filter((v) => v.trim()).length, '/grammar/exam', clearExam);
  if (listen) paper('listen', `DELE ${listen.level} 听力`, answeredCount(listen), '/listen/exam', () => void discardListen());
  if (final) paper('final', `期末听力${setLabel(final.set)}`, answeredOf(final), '/listen/final/exam', () => void discardFinal());
  if (read) paper('read', `${READ_PAPERS[read.paper].name}阅读`, readAnswered(read), '/read/exam', discardRead);
  const done = trans?.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length ?? 0;
  if (trans && done) list.push({ slot: 'trans', title: trans.course ? '课内翻译' : '翻译', at: `${done} / ${trans.items.length}`, cost: `已做的 ${done} 题不会保存。`, go: () => navigate('/translate/quiz'), drop: () => void discardTrans() });
  return list;
};

// 刷新后这几种要先从存储里读回来，才知道有没有没做完的
const LOAD: Partial<Record<Slot, () => Promise<unknown>>> = { listen: loadListen, final: loadFinal, read: loadRead, trans: loadTrans };
const isWord = (x: Slot) => x === 'vocab' || x === 'verb';

/** 开新的一组会顶掉没做完的那组：先问。单词和变位共用一个位置，其余各占一个 */
export const mayReplace = async (slot: Slot): Promise<boolean> => {
  await LOAD[slot]?.().catch(() => {});
  const left = collect().find((x) => x.slot === slot || (isWord(x.slot) && isWord(slot)));
  return !left || (isWord(slot) && isReview(getActiveSession())) || askDrop(left);
};

/** 没做完的今日复习：做到第几个 */
export const useReviewLeft = () => {
  const s = useSyncExternalStore(activeStore.subscribe, activeStore.get);
  const n = getProgress()?.verdicts.length ?? 0;
  return s && n && isReview(s) ? { done: n, total: s.questions.length } : null;
};

/** 首页列所有的（今日复习在主按钮上），各自的开始页只列自己的 */
const useLeft = (kind?: 'vocab' | 'verb' | 'grammar'): Left[] => {
  useSyncExternalStore(activeStore.subscribe, activeStore.get);
  useGrammarRun();
  useExam();
  useListen();
  useFinal();
  useRead();
  useTrans();
  return collect().filter((x) => (kind ? x.slot === kind : !(isWord(x.slot) && isReview(getActiveSession()))));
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
          <button type="button" aria-label={`放弃 ${x.title}`} title="放弃" onClick={async () => (await askDrop(x)) && x.drop()} className="press -ml-1.5 grid size-10 shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink">
            <IconX size={16} />
          </button>
        </div>
      ))}
    </Card>
  );
};
