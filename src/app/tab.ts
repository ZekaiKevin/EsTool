// 同时只让一个标签页工作。每个标签页各有一份内存数据，两边都写的话后写的会盖掉先写的。
// 用浏览器的锁（Web Locks）：谁拿到谁启动；没拿到的显示“已在另一个标签页打开”，排队等着，
// 前一个关掉就自动接上，也可以点按钮要过来（对方先把没写完的写完，再让出来）。
const NAME = 'xiyu-assistant';
/** 刷新时旧页面的锁要过一小会儿才释放：等这么久还没拿到才算被占用 */
const GRACE_MS = 600;
/** 对方卡住没反应时，等这么久就直接接管 */
const TAKE_MS = 3000;

export type TabState = 'checking' | 'active' | 'taken';
let state: TabState = 'checking';
const subs = new Set<() => void>();
const set = (s: TabState) => {
  if (s === state) return;
  state = s;
  subs.forEach((f) => f());
};
export const tabState = { subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f)), get: () => state };

let channel: BroadcastChannel | null = null;
let release: (() => void) | null = null;
let start: () => void = () => {};

/** 拿到锁就启动，一直占着，直到让出来 */
const hold = () =>
  new Promise<void>((done) => {
    release = done;
    set('active');
    start();
  });

/** 锁被别的标签页接管：重新打开，排到后面等。别的错误说明这种打开方式用不了锁，照常启动 */
const onLost = (e: unknown) => {
  if ((e as Error)?.name === 'AbortError') location.reload();
  else if (state !== 'active') void hold();
};

const waitInLine = () => void navigator.locks.request(NAME, hold).catch(onLost);

/**
 * 启动入口：拿到锁才调用 boot。beforeLeave：把锁让给别的标签页之前，先把没写完的写完。
 * 浏览器不支持锁时照常启动。
 */
export const claimTab = (boot: () => void, beforeLeave: () => Promise<unknown>) => {
  start = boot;
  if (typeof navigator === 'undefined' || !navigator.locks) {
    set('active');
    boot();
    return;
  }
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(NAME);
    channel.onmessage = async (e) => {
      if (e.data !== 'handover' || !release) return;
      const done = release;
      release = null;
      await Promise.race([beforeLeave().catch(() => {}), new Promise((r) => setTimeout(r, TAKE_MS - 1000))]);
      done();
      // 内存里的数据从这一刻起就旧了：重新打开，排到后面等
      location.reload();
    };
  }
  waitInLine();
  setTimeout(() => state === 'checking' && set('taken'), GRACE_MS);
};

/** “在此打开”：请另一个标签页让出来，它没反应就直接接管 */
export const takeOver = () => {
  channel?.postMessage('handover');
  setTimeout(() => {
    if (state === 'active') return;
    navigator.locks.request(NAME, { steal: true }, hold).catch(onLost);
  }, TAKE_MS);
};
