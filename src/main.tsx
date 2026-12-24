import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { store } from './lib/db/store';
import { getActiveSession, loadActiveSession } from './app/session';
import { claimTab, tabState } from './app/tab';
import { storageProblem } from './lib/db/health';
import { initArchive } from './lib/db/archive';
import { bank } from './lib/bank/store';
import { flushRuns } from './lib/listen/storage';
import { getExam, loadExam } from './features/grammar/exam';
import { loadGrammarRun } from './features/grammar/run';

/** 把排队的写入都提交掉。now：页面要关了，等不了上一次写完 */
const flushAll = (now = false) => Promise.all([store.flush(now), bank.flush(now), flushRuns()]);

let started = false;
const begin = () => {
  if (started || !store.ready) return;
  started = true;
  void bank.load();
  if (!store.temporary) void initArchive();
  // 首次打开时各区块依次浮现；之后切页不再重复入场动画
  setTimeout(() => (document.documentElement.dataset.introDone = '1'), 1200);
};
store.subscribe(begin);

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
claimTab(
  // 没做完的练习先读回来：停在答题页刷新时，第一眼就是原来那题
  () => void Promise.all([loadActiveSession(), loadGrammarRun(), loadExam()]).catch(() => {}).then(() => store.init()),
  () => flushAll(true),
  () => store.unsaved || bank.unsaved || !!storageProblem.get(),
);

window.addEventListener('pagehide', () => void flushAll(true));
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flushAll(true));
// 还有没写进去的记录时，关页面前让浏览器问一句
window.addEventListener('beforeunload', (e) => {
  if (store.failing || bank.failing || tabState.get() === 'left') e.preventDefault();
});

// 自动化测试用的只读入口（地址里带 ?e2e 时才挂出来）
if (new URLSearchParams(location.search).has('e2e')) {
  (window as unknown as Record<string, unknown>).__xiyu = { store, getActiveSession, bank, getExam };
}
