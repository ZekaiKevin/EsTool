import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { store } from './lib/db/store';
import { getActiveSession } from './app/session';
import { initArchive } from './lib/db/archive';
import { bank } from './lib/bank/store';
import { getExam } from './features/grammar/exam';

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
void store.init().then(() => {
  void bank.load();
  void initArchive();
  // 首次打开时各区块依次浮现；之后切页不再重复入场动画
  setTimeout(() => (document.documentElement.dataset.introDone = '1'), 1200);
});

// 自动化测试用的只读入口（地址里带 ?e2e 时才挂出来）
if (new URLSearchParams(location.search).has('e2e')) {
  (window as unknown as Record<string, unknown>).__xiyu = { store, getActiveSession, bank, getExam };
}
