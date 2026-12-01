// 错题本里的阅读 / 听力 / 翻译题：从成绩记录里的一道题生成存档条目（题目、原文 / 录音稿、作答都存进去，原记录删了也能看、能重练）。
import type { Session, SavedListen, SavedRead, SavedTrans } from '../../lib/db/types';
import type { ReadQResult } from '../../lib/read/grade';
import type { ListenQResult } from '../../lib/listen/grade';
import { PAPERS } from '../../lib/read/model';
import { TASKS } from '../../lib/listen/model';
import { PASS, type TransItem } from '../../lib/translate/model';
import { store } from '../../lib/db/store';

export const readSavedId = (sessionId: string, key: string) => `read:${sessionId}:${key}`;
export const listenSavedId = (sessionId: string, key: string) => `listen:${sessionId}:${key}`;
export const transSavedId = (sentenceId: string) => `trans:${sentenceId}`;

const base = { wrong: 0, t: 0 };

export const makeSavedRead = (s: Session, q: ReadQResult): SavedRead => {
  const r = s.read!;
  const t = r.tasks.find((x) => x.id === q.taskId)!;
  const spec = PAPERS[r.paper].tasks.find((x) => x.id === q.taskId);
  return { ...base, id: readSavedId(s.id, q.key), kind: 'read', paper: r.paper, task: { id: t.id, no: t.no, name: spec?.name || t.name, kind: t.kind }, q, texts: t.texts };
};

export const makeSavedListen = (s: Session, q: ListenQResult): SavedListen => {
  const r = s.listen!;
  const t = r.tasks.find((x) => x.id === q.taskId)!;
  const spec = TASKS[r.level].find((x) => x.id === q.taskId);
  const out: SavedListen = { ...base, id: listenSavedId(s.id, q.key), kind: 'listen', level: r.level, task: { id: t.id, no: t.no, name: spec?.name || t.name, kind: t.kind }, q, segment: t.segments[q.seg], runId: s.id };
  if (t.pair) out.pair = t.pair;
  return out;
};

export const makeSavedTrans = (x: Pick<TransItem, 's' | 'answer' | 'grade'>): SavedTrans => ({ ...base, id: transSavedId(x.s.id), kind: 'trans', s: x.s, answer: x.answer, grade: x.grade });

/** 交卷后：答错（作答了但不对）的题进错题本 */
export const saveReadWrong = (s: Session) => store.addWrong(s.read!.qs.filter((q) => !q.right && q.user != null).map((q) => makeSavedRead(s, q)));
export const saveListenWrong = (s: Session) => store.addWrong(s.listen!.qs.filter((q) => !q.right && q.user != null).map((q) => makeSavedListen(s, q)));

/** 翻译结束后：没过关（< 7 分）的句子进错题本；已在错题本里的记下这次的分数 */
export const saveTransResults = (items: TransItem[], redo: boolean) => {
  const wrong: SavedTrans[] = [];
  for (const x of items) {
    if (!x.grade || x.flagged) continue;
    const id = transSavedId(x.s.id);
    const pass = x.grade.score >= PASS;
    if (redo && store.saved.has(id)) store.recordSaved(id, pass, { answer: x.answer, grade: x.grade, last: { t: Date.now(), right: pass, score: x.grade.score } } as Partial<SavedTrans>);
    else if (!pass) wrong.push(makeSavedTrans(x));
  }
  store.addWrong(wrong);
};

/** 错题本里的听力题要用到的音频（不随“只留最近 5 套”清理） */
export const savedClipKeys = () => [...store.saved.values()].flatMap((x) => (x.kind === 'listen' ? [`${x.runId}/${x.q.segId}`] : []));
