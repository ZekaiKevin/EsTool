import { Component, useSyncExternalStore, type ReactNode } from 'react';
import { useRoute, navigate } from './router';
import { useApplyTheme, useStoreVersion } from './hooks';
import { Shell } from './Shell';
import { store } from '../lib/db/store';
import { tabState } from './tab';
import { LoadFailed, StorageBanner, TabLeft, TabTaken } from './Guard';
import { DialogHost, Toaster, Button } from '../components/ui';
import { Home } from '../features/home/Home';
import { VocabSetup } from '../features/vocab/VocabSetup';
import { VocabQuiz } from '../features/vocab/VocabQuiz';
import { VerbPage } from '../features/verb/VerbPage';
import { VerbQuiz } from '../features/verb/VerbQuiz';
import { GrammarPage } from '../features/grammar/GrammarPage';
import { ExamPaper } from '../features/grammar/ExamPaper';
import { GrammarQuiz } from '../features/grammar/GrammarQuiz';
import { Result } from '../features/result/Result';
import { ListenPage } from '../features/listen/ListenPage';
import { FinalExam } from '../features/final/FinalExam';
import { ListenPrep } from '../features/listen/ListenPrep';
import { ListenExam } from '../features/listen/ListenExam';
import { ReadStart } from '../features/read/ReadStart';
import { ReadPrep } from '../features/read/ReadPrep';
import { ReadExam } from '../features/read/ReadExam';
import { TranslatePage } from '../features/translate/TranslatePage';
import { TranslateQuiz } from '../features/translate/TranslateQuiz';
import { MistakeBook } from '../features/mistakes/MistakeBook';
import { BankPage } from '../features/bank/BankPage';
import { RedoPage } from '../features/mistakes/RedoPage';
import { LibraryPage } from '../features/library/LibraryPage';
import { DropLayer } from '../features/library/importer';
import { SettingsPage } from '../features/settings/SettingsPage';
import { LookupLayer } from '../features/dict/LookupLayer';

const FOCUS = [/^\/vocab\/quiz/, /^\/verb\/quiz/, /^\/grammar\/(quiz|exam)/, /^\/listen\/(prep|exam|final\/exam)/, /^\/read\/(prep|exam)/, /^\/translate\/quiz/, /^\/result\//, /^\/mistakes\/redo/];

const Page = ({ route }: { route: string }) => {
  if (route === '/') return <Home />;
  if (route === '/vocab') return <VocabSetup />;
  if (route === '/vocab/quiz') return <VocabQuiz />;
  if (route === '/verb') return <VerbPage />;
  if (route === '/verb/quiz') return <VerbQuiz />;
  if (route === '/grammar') return <GrammarPage />;
  if (route === '/grammar/exam') return <ExamPaper />;
  if (route === '/grammar/quiz') return <GrammarQuiz />;
  if (route === '/listen') return <ListenPage />;
  if (route === '/listen/prep') return <ListenPrep />;
  if (route === '/listen/exam') return <ListenExam />;
  if (route === '/listen/final/exam') return <FinalExam />;
  if (route === '/read') return <ReadStart />;
  if (route === '/read/prep') return <ReadPrep />;
  if (route === '/read/exam') return <ReadExam />;
  if (route === '/translate') return <TranslatePage />;
  if (route === '/translate/quiz') return <TranslateQuiz />;
  if (route.startsWith('/result/')) return <Result id={route.slice('/result/'.length)} />;
  if (route === '/bank') return <BankPage />;
  if (route === '/mistakes') return <MistakeBook />;
  if (route === '/mistakes/redo') return <RedoPage />;
  if (route === '/library') return <LibraryPage />;
  if (route === '/settings' || route.startsWith('/settings/')) return <SettingsPage />;
  // 不认识的子路径：显示它所在的那一栏
  const top = `/${route.split('/')[1]}`;
  return top === route ? <Home /> : <Page route={top} />;
};

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-dvh place-items-center p-6">
        <div className="flex w-full max-w-md flex-col gap-4 rounded-[22px] border border-line bg-surface p-7">
          <h1 className="text-xl font-bold">页面出错</h1>
          <p className="text-sm leading-relaxed text-ink-2">学习记录不受影响。</p>
          <pre className="max-h-32 overflow-auto rounded-xl bg-surface-2 p-3 font-mono text-xs whitespace-pre-wrap text-ink-3">{String(this.state.error.message)}</pre>
          <Button
            variant="primary"
            onClick={() => {
              this.setState({ error: null });
              navigate('/', { replace: true });
            }}
          >
            返回首页
          </Button>
        </div>
      </div>
    );
  }
}

const Main = () => {
  useStoreVersion();
  useApplyTheme(store.settings.theme);
  const route = useRoute();
  const focus = FOCUS.some((re) => re.test(route));
  return (
    <>
      {focus ? <Page route={route} /> : <Shell route={route}><Page route={route} /></Shell>}
      <LookupLayer route={route} />
      <DropLayer enabled={!focus} />
      <StorageBanner />
    </>
  );
};

export const App = () => {
  useStoreVersion();
  const tab = useSyncExternalStore(tabState.subscribe, tabState.get);
  if (tab === 'taken') return <TabTaken />;
  if (tab === 'left')
    return (
      <>
        <TabLeft />
        <Toaster />
      </>
    );
  if (!store.ready && !store.loadError) return null;
  return (
    <ErrorBoundary>
      {store.loadError ? <LoadFailed /> : <Main />}
      <Toaster />
      <DialogHost />
    </ErrorBoundary>
  );
};
