// 出题时接口出毛病：断流、截断、坏行、没写题号、复核模型不可用、中途停止。
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { GEN_SYSTEM, VERIFY_SYSTEM } from '../../src/lib/ai/prompt';
import { JsonObjectStream } from '../../src/lib/ai/questions';
import type { Plan } from '../../src/lib/ai/model';
import { cancelGrammarRun, clearGrammarRun, getGrammarRun, startGrammarRun } from '../../src/features/grammar/run';
import { store } from '../../src/lib/db/store';
import { bank } from '../../src/lib/bank/store';
import type { AiSettings } from '../../src/lib/db/types';
import { POOL, sse } from '../fixtures/prep-pool';

const settings: AiSettings = { baseUrl: 'https://mock.test/v1', protocol: 'openai', model: 'mock', apiKey: 'k', rememberKey: false, authHeader: 'x-api-key' };
const plan = (count: number): Plan => ({ kind: 'skills', level: 4, skills: ['prep'], formats: ['fill'], count });
const stream = (body: BodyInit) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
/** 吐完这些就断网 */
const cutOff = (text: string) =>
  stream(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(sse(text).replace('data: [DONE]\n\n', '')));
        setTimeout(() => c.error(new TypeError('network error')), 5);
      },
    }),
  );

const realFetch = globalThis.fetch;
let at = 0;
let calls = { gen: 0, verify: 0 };
/** gen：第几次出题请求、要出的各行 → 回复；verify：不给就全部通过 */
const serve = (gen: (n: number, lines: string[]) => Response, verify?: () => Response) => {
  const answers = new Map<string, string>();
  globalThis.fetch = (async (_u: unknown, init: RequestInit) => {
    const [sys, user] = JSON.parse(String(init.body)).messages.map((m: { content: string }) => m.content);
    if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (sys === VERIFY_SYSTEM) {
      calls.verify++;
      await new Promise((r) => setTimeout(r, 15));
      if (verify) return verify();
      const hit = [...answers.keys()].find((t) => user.includes(t));
      return stream(sse(JSON.stringify({ answers: [answers.get(hit!)], ambiguous: false, natural: 5, reason: '无' })));
    }
    assert.equal(sys, GEN_SYSTEM);
    calls.gen++;
    const n = (user.match(/^slot \d+：/gm) || []).length;
    const lines = Array.from({ length: n }, (_, i) => {
      const [text, answer] = POOL[at++ % POOL.length];
      answers.set(text, answer);
      return JSON.stringify({ slot: i + 1, text, gaps: [{ answer }], hint: 'h', expl: 'e', trans: 't' });
    });
    return gen(calls.gen, lines);
  }) as typeof fetch;
};
const start = (count: number, verify = true) => startGrammarRun(plan(count), settings, { verify, title: 't', subtitle: 's' });
const settle = async () => {
  for (let i = 0; i < 400; i++) {
    const r = getGrammarRun()!;
    if (r.status !== 'generating') return r;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error('出题没有结束');
};

beforeEach(() => {
  calls = { gen: 0, verify: 0 };
  clearGrammarRun();
  bank.reset();
  store.aiFlags.clear();
  store.aiSeen = [];
  store.logs = [];
  store.settings = { ...store.settings, grammar: { ...store.settings.grammar, verifyModel: '' } };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('断流：出好的留下，等复核完再补缺，不先报错', async () => {
  serve((n, lines) => (n === 1 ? cutOff(lines.slice(0, 3).join('\n') + '\n{"slot":4,"text":"Est') : stream(sse(lines.join('\n')))));
  start(5);
  const r = await settle();
  assert.equal(r.status, 'done');
  assert.equal(r.items.length, 5);
  assert.equal(r.note, '');
  assert.deepEqual(calls, { gen: 2, verify: 5 });
});

test('一直断流：最多三轮，能用的都留下并说明原因', async () => {
  serve((_n, lines) => cutOff(lines.slice(0, 2).join('\n')));
  start(9, false);
  const r = await settle();
  assert.equal(r.status, 'partial');
  assert.equal(r.items.length, 6);
  assert.match(r.note, /其余题目生成失败/);
  assert.equal(calls.gen, 3);
});

test('第一轮全部不合格、没写题号：都会再补一轮', async () => {
  serve((n, lines) => stream(sse(n === 1 ? lines.map((l) => l.replace('___', '')).join('\n') : lines.map((l) => l.replace(/"slot":\d+,/, '')).join('\n'))));
  start(3);
  const r = await settle();
  assert.equal(r.status, 'done');
  assert.deepEqual([r.items.length, calls.gen, r.rejected.invalid], [3, 2, 3]);
});

test('复核模型不可用：只试开头几题，其余直接标未复核，练习里说明原因', async () => {
  serve(
    (_n, lines) => stream(sse(lines.join('\n'))),
    () => new Response('{"error":{"message":"model not found"}}', { status: 404 }),
  );
  start(10);
  const r = await settle();
  assert.equal(r.items.length, 10);
  assert.ok(r.items.every((it) => it.verified === false));
  assert.match(r.note, /^未复核：.*404/);
  assert.ok(calls.verify <= 3, `发了 ${calls.verify} 次`);
});

test('复核模型一直回空内容、答非所问：几次之后就不再问，题标成未复核', async () => {
  const replies: [string, () => Response, RegExp][] = [
    ['只有思考', () => stream('data: {"choices":[{"delta":{"reasoning_content":"…"},"finish_reason":"stop"}]}\n\n'), /^未复核：接口返回了空内容/],
    ['不是 JSON', () => stream(sse('这道题没有问题。')), /^未复核：复核模型的回复无法识别/],
  ];
  for (const [name, reply, note] of replies) {
    calls = { gen: 0, verify: 0 };
    clearGrammarRun();
    bank.reset();
    serve((_n, lines) => stream(sse(lines.join('\n'))), reply);
    start(10);
    const r = await settle();
    assert.equal(r.items.length, 10, name);
    assert.match(r.note, note, name);
    assert.ok(calls.verify <= 10, `${name}：发了 ${calls.verify} 次`);
  }
});

test('题号从 0 数的模型：题不错位', async () => {
  serve((_n, lines) => stream(sse(lines.map((l) => l.replace(/"slot":(\d+)/, (_m, d) => `"slot":${Number(d) - 1}`)).join('\n'))));
  start(4, false);
  const r = await settle();
  assert.deepEqual([r.status, r.items.length, calls.gen], ['done', 4, 1]);
});

test('点停止之后不再发请求', async () => {
  serve((_n, lines) => stream(sse(lines.join('\n'))));
  start(10);
  while (calls.verify < 3) await new Promise((r) => setTimeout(r, 2));
  const before = { ...calls };
  cancelGrammarRun();
  const r = await settle();
  await new Promise((res) => setTimeout(res, 100));
  assert.deepEqual(calls, before);
  assert.equal(r.status, r.items.length ? 'partial' : 'error');
});

test('逐题解析：坏一行只丢那一行，思考里的草稿不算', () => {
  const line = (n: number) => `{"slot":${n},"text":"Frase ${n} {rara} \\"cita\\""}`;
  const feed = (text: string, size: number) => {
    const p = new JsonObjectStream('slot');
    const out: unknown[] = [];
    for (let i = 0; i < text.length; i += size) out.push(...p.push(text.slice(i, i + size)));
    return (out as { slot: number }[]).map((o) => o.slot);
  };
  const missingBrace = [line(1), line(2).slice(0, -1), line(3), line(4)].join('\n');
  const missingQuote = [line(1), '{"slot":2,"text":"se dice "hola" así}', line(3), line(4)].join('\n');
  const spaced = ['{ "slot": 1 }', '{ "slot": 2', '  { "slot": 3 }'].join('\r\n');
  const thought = `<think>先写一题：${line(9)}\n再想想</think>\n${line(1)}\n${line(2)}`;
  for (const size of [1, 3, 7, 1000]) {
    assert.deepEqual(feed(missingBrace, size), [1, 3, 4], `每段 ${size} 字`);
    assert.deepEqual(feed(missingQuote, size), [1, 3, 4]);
    assert.deepEqual(feed(spaced, size), [1, 3]);
    assert.deepEqual(feed(thought, size), [1, 2]);
  }
  // 包在一层对象里、写成多行的，照样认
  assert.deepEqual(feed(`{"items":[\n${line(1)},\n${line(2)}\n]}`, 5), [1, 2]);
  assert.deepEqual(feed('[\n  {\n    "slot": 1,\n    "text": "a"\n  }\n]', 5), [1]);
});
