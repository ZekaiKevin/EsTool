// 同时只让一个标签页工作。每个标签页各有一份内存数据，两边都写的话后写的会盖掉先写的。
// 用浏览器的锁（Web Locks）：谁拿到谁启动；没拿到的显示“已在另一个标签页打开”，排队等着，
// 前一个关掉就自动接上，也可以点按钮要过来（对方先把没写完的写完，再让出来）。
// 让出来的那一页从此停写：它内存里的数据已经旧了，再写会盖掉新的。
import { stopWriting } from '../lib/db/health';

const NAME = 'xiyu-assistant';
/** 刷新时旧页面的锁要过一小会儿才释放：等这么久还没拿到才算被占用 */
const GRACE_MS = 600;
/** 对方卡住没反应时，等这么久就直接接管 */
const TAKE_MS = 3000;

/** left：让出来了，但还有记录没写进去，停在这里等用户导出 */
export type TabState = 'checking' | 'active' | 'taken' | 'left';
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
let unsaved: () => boolean = () => false;

/** 停写并挡住这一页。都写进去了就重新打开，排到后面等 */
const leave = () => {
  stopWriting();
  if (unsaved()) set('left');
  else location.reload();
};

/** 拿到锁就启动，一直占着，直到让出来 */
const hold = () =>
  new Promise<void>((done) => {
    release = done;
    set('active');
    start();
  });

/** 锁被别的标签页接管就让开。别的错误说明这种打开方式用不了锁，照常启动 */
const onLost = (e: unknown) => {
  if ((e as Error)?.name === 'AbortError') leave();
  else if (state === 'checking' || state === 'taken') void hold();
};

const waitInLine = () => void navigator.locks.request(NAME, hold).catch(onLost);

/**
 * 启动入口：拿到锁才调用 boot。beforeLeave：把锁让给别的标签页之前，先把没写完的写完；hasUnsaved：还有没写进去的。
 * 浏览器不支持锁时照常启动。
 */
export const claimTab = (boot: () => void, beforeLeave: () => Promise<unknown>, hasUnsaved: () => boolean) => {
  start = boot;
  unsaved = hasUnsaved;
  if (typeof navigator === 'undefined' || !navigator.locks) {
    set('active');
    boot();
    return;
  }
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(NAME);
    channel.onmessage = async (e: MessageEvent<{ handover?: number } | null>) => {
      if (!e.data?.handover || !release) return;
      const done = release;
      release = null;
      // 这一页被浏览器冻住过、消息收得太晚：对方已经直接接管，不能再写
      if (Date.now() - e.data.handover < TAKE_MS - 1000) await Promise.race([beforeLeave().catch(() => {}), new Promise((r) => setTimeout(r, TAKE_MS - 1000))]);
      leave();
      done();
    };
  }
  waitInLine();
  setTimeout(() => state === 'checking' && set('taken'), GRACE_MS);
};

/** “在此打开”：请另一个标签页让出来，它没反应就直接接管 */
export const takeOver = () => {
  channel?.postMessage({ handover: Date.now() });
  setTimeout(() => {
    if (state === 'active') return;
    navigator.locks.request(NAME, { steal: true }, hold).catch(onLost);
  }, TAKE_MS);
};
