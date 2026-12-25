// 放录音：只有一个播放元素，正放着时重听、换段，旧的那次不能把新的停掉。
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeAudio {
  static last: FakeAudio;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = '';
  playbackRate = 1;
  paused = true;
  constructor() {
    FakeAudio.last = this;
  }
  play() {
    this.paused = false;
    return this.src === 'blocked' ? Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) : Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}
(globalThis as { Audio?: unknown }).Audio = FakeAudio;
const { playOne } = await import('../../src/features/listen/player');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('正放着时重听：新的一遍照常放完', async () => {
  let token = 1;
  const old = playOne('a', () => 1, () => token === 1);
  await wait(60);
  token = 2;
  let over = false;
  const now = playOne('b', () => 1, () => token === 2).then((why) => ((over = true), why));
  assert.equal(await old, null);
  await wait(200);
  const a = FakeAudio.last;
  assert.equal(a.paused, false);
  assert.equal(over, false);
  a.onended!();
  assert.equal(await now, null);
});

test('跳过、离开：没有下一段接着放时要停住', async () => {
  let on = true;
  const p = playOne('c', () => 1, () => on);
  on = false;
  assert.equal(await p, null);
  assert.equal(FakeAudio.last.paused, true);
});

test('放不出来要说原因，不能当成放完了', async () => {
  assert.equal(await playOne('blocked', () => 1, () => true), 'blocked');
  const p = playOne('d', () => 1, () => true);
  FakeAudio.last.onerror!();
  assert.equal(await p, 'broken');
});
