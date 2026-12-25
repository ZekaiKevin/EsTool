import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { streamChat, chatEndpoint, explainAiError, AiError } from '../../src/lib/ai/client';
import { JsonObjectStream, normalizeAiQuestion, splitThinking, buildPrompt } from '../../src/lib/ai/questions';
import type { AiSettings } from '../../src/lib/db/types';

const base: AiSettings = { baseUrl: 'https://relay.example/v1', protocol: 'openai', model: 'm', apiKey: 'sk-1', rememberKey: false, authHeader: 'x-api-key' };
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const streamResponse = (chunks: string[], ctype = 'text/event-stream') =>
  new Response(
    new ReadableStream({
      start(c) {
        const enc = new TextEncoder();
        chunks.forEach((x) => c.enqueue(enc.encode(x)));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': ctype } },
  );

test('接口地址拼接：OpenAI 兼容与 Anthropic', () => {
  assert.equal(chatEndpoint(base), 'https://relay.example/v1/chat/completions');
  assert.equal(chatEndpoint({ ...base, baseUrl: 'https://relay.example/v1/chat/completions/' }), 'https://relay.example/v1/chat/completions');
  assert.equal(chatEndpoint({ ...base, protocol: 'anthropic', baseUrl: 'https://api.anthropic.com' }), 'https://api.anthropic.com/v1/messages');
  assert.equal(chatEndpoint({ ...base, protocol: 'anthropic', baseUrl: 'https://x.dev/v1' }), 'https://x.dev/v1/messages');
});

test('OpenAI 流：SSE 被切在任意位置也能正确拼接', async () => {
  let seenHeaders: Record<string, string> = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    seenHeaders = init.headers as Record<string, string>;
    const sse = ['你好', '，', 'mundo'].map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
    return streamResponse([sse.slice(0, 13), sse.slice(13, 50), sse.slice(50)]);
  }) as typeof fetch;
  const deltas: string[] = [];
  const out = await streamChat({ settings: base, system: 's', messages: [{ role: 'user', content: 'u' }], onText: (d) => deltas.push(d) });
  assert.equal(out, '你好，mundo');
  assert.equal(deltas.length, 3);
  assert.equal(seenHeaders.authorization, 'Bearer sk-1');
});

test('Anthropic 流：只发标准请求头，不冒充 Claude Code', async () => {
  let h: Record<string, string> = {};
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    h = init.headers as Record<string, string>;
    body = JSON.parse(String(init.body));
    return streamResponse([
      'event: message_start\ndata: {"type":"message_start"}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hola"}}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":" amigo"}}\n\ndata: {"type":"message_stop"}\n\n',
    ]);
  }) as typeof fetch;
  const out = await streamChat({ settings: { ...base, protocol: 'anthropic' }, system: 's', messages: [{ role: 'user', content: 'u' }] });
  assert.equal(out, 'Hola amigo');
  assert.equal(h['x-api-key'], 'sk-1');
  assert.equal(h.authorization, undefined, '不应同时发送两份 Key');
  assert.equal(h['x-app'], undefined);
  assert.ok(!JSON.stringify(h).includes('claude-code'));
  assert.equal(body.metadata, undefined, '不应伪造 device_id');
});

test('中转站不支持流式、直接返回 JSON 时也能读出内容', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  assert.equal(await streamChat({ settings: base, system: 's', messages: [{ role: 'user', content: 'u' }] }), 'OK');
});

test('429 自动重试；401 不重试并给出可读的说明', async () => {
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    if (n === 1) return new Response('{"error":{"message":"rate"}}', { status: 429 });
    return streamResponse([`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`]);
  }) as unknown as typeof fetch;
  const retries: number[] = [];
  const out = await streamChat({ settings: base, system: 's', messages: [{ role: 'user', content: 'u' }], onRetry: (a, w) => retries.push(w) });
  assert.equal(out, 'ok');
  assert.equal(n, 2);
  assert.equal(retries[0], 4000);

  n = 0;
  globalThis.fetch = (async () => {
    n++;
    return new Response('{"error":{"message":"invalid key"}}', { status: 401 });
  }) as unknown as typeof fetch;
  await assert.rejects(streamChat({ settings: base, system: 's', messages: [{ role: 'user', content: 'u' }] }), (e: unknown) => {
    assert.ok(e instanceof AiError && e.status === 401);
    assert.match(explainAiError(e), /API Key/);
    return true;
  });
  assert.equal(n, 1);
});

test('逐题解析：对象被切成碎片、混着代码块和数组括号也能一题一题吐出来', () => {
  const objs = [
    { type: 'fill', topic: '介词冠词填空', text: 'Se casó ___ un ingeniero {raro}.', answer: 'con' },
    { type: 'choice', topic: '时态辨析', text: 'Es posible que ___ "mañana".', options: ['a', 'b', 'c', 'd'], answer: 'b' },
  ];
  const text = '```json\n[\n' + objs.map((o) => JSON.stringify(o)).join(',\n') + '\n]\n```';
  const p = new JsonObjectStream();
  const out: unknown[] = [];
  for (let i = 0; i < text.length; i += 7) out.push(...p.push(text.slice(i, i + 7)));
  assert.deepEqual(out, objs);
  assert.ok(normalizeAiQuestion(out[0], 'x'));
});

test('私教回复里的推理块被分开显示；提示词要求逐行 JSON 并带去重列表', () => {
  assert.deepEqual(splitThinking('<think>想一想</think>答案'), { thinking: '想一想', answer: '答案' });
  assert.deepEqual(splitThinking('<think>还在想'), { thinking: '还在想', answer: '' });
  const prompt = buildPrompt({ mode: 'exam', examLevel: 'EEE4', count: 5, type: 'mixed' }, 2, ['Ya ___ visto.']);
  assert.match(prompt, /JSON Lines/);
  assert.match(prompt, /正好输出 2 行/);
  assert.match(prompt, /Ya ___ visto/);
});

const sse = (...events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
const said = (content: unknown, extra: Record<string, unknown> = {}) => ({ choices: [{ delta: { content }, ...extra }] });
const ask = (o: Partial<Parameters<typeof streamChat>[0]> = {}, s: Partial<AiSettings> = {}) => streamChat({ settings: { ...base, ...s }, system: 's', messages: [{ role: 'user', content: 'u' }], ...o });
/** 假接口：按次数给回答，记下每次的请求体 */
const serve = (...replies: (() => Response)[]) => {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_u: string, i: RequestInit) => {
    bodies.push(JSON.parse(String(i.body)));
    return replies[Math.min(bodies.length, replies.length) - 1]();
  }) as typeof fetch;
  return bodies;
};
const DONE = 'data: [DONE]\n\n';
const ok = () => streamResponse([sse(said('ok')), DONE]);
const refuse = (msg: string, status = 400) => () => new Response(JSON.stringify({ error: { message: msg } }), { status });

test('温度：新的 Claude、GPT-5 起、o 系列和 Gemini 3 起不发，其他模型按调用方给的值', async () => {
  const { omitsTemperature } = await import('../../src/lib/ai/client');
  for (const m of ['claude-opus-4-7', 'claude-sonnet-5', 'anthropic/claude-haiku-5-5', 'claude-fable-5-2', 'claude-mythos-preview', 'gpt-5', 'openai/gpt-5-mini', 'gpt-6.1-sol', 'o3-mini', 'gemini-3.8-flash', 'google/gemini-3-pro-preview', 'Gemini 4 Ultra']) assert.ok(omitsTemperature(m), m);
  for (const m of ['claude-sonnet-4-6', 'claude-haiku-4-5-20251001', 'claude-3-7-sonnet-latest', 'claude-opus-4-20250514', 'gpt-4o', 'gpt-4.1-mini', 'gpt-5-chat-latest', 'gemini-2.5-flash', 'deepseek-v4-pro', 'qwen3-max', '']) assert.ok(!omitsTemperature(m), m);
  const bodies = serve(ok);
  await ask({ temperature: 0.1 }, { model: 'gemini-3.8-flash' });
  await ask({ temperature: 0.1 }, { model: 'deepseek-flash' });
  assert.deepEqual(bodies.map((b) => 'temperature' in b), [false, true]);
  assert.equal(bodies[1].temperature, 0.1);
});

test('接口不认某个参数：去掉再试，成了就记住；和参数无关的 400 照常报错', async () => {
  const model = 'relay-alias-1';
  let bodies = serve(refuse('Unsupported value: temperature does not support 0.1'), ok);
  assert.equal(await ask({ temperature: 0.1 }, { model }), 'ok');
  assert.deepEqual(bodies.map((b) => ['temperature' in b, 'stream_options' in b]), [[true, true], [false, true]]);
  bodies = serve(ok);
  await ask({ temperature: 0.1 }, { model });
  assert.deepEqual(bodies.map((b) => 'temperature' in b), [false], '下一次直接不带');

  bodies = serve(refuse('invalid request body', 422), ok);
  assert.equal(await ask({}, { model: 'relay-alias-2' }), 'ok');
  assert.deepEqual(Object.keys(bodies[1]).sort(), ['messages', 'model', 'stream'], '没点名就都去掉');

  bodies = serve(refuse('model not found'));
  await assert.rejects(ask({}, { model: 'relay-alias-3' }), /model not found/);
  assert.equal(bodies.length, 2);
  bodies = serve(ok);
  await ask({}, { model: 'relay-alias-3' });
  assert.ok('temperature' in bodies[0], '去掉也没用的不算数');
});

test('输出被截断：说出来；整段读的把上限翻倍再试一次；会思考的 Claude 上限至少 8000', async () => {
  serve(() => streamResponse([sse(said('{"answers":["lle'), { choices: [{ delta: {}, finish_reason: 'length' }] })]));
  await assert.rejects(ask(), (e: unknown) => e instanceof AiError && e.truncated && explainAiError(e) === '输出被截断');
  const text = (t: string) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } });
  const stop = (stop_reason: string) => ({ type: 'message_delta', delta: { stop_reason } });
  const cut = () => streamResponse([sse(text('{"a'), stop('max_tokens'))]);
  const whole = () => streamResponse([sse(text('{"a":1}'), stop('end_turn'))]);
  const s = { protocol: 'anthropic' as const, model: 'claude-haiku-4-5' };
  let bodies = serve(cut, whole);
  assert.equal(await ask({ maxTokens: 2400 }, s), '{"a":1}');
  assert.deepEqual(bodies.map((b) => b.max_tokens), [2400, 4800]);
  bodies = serve(cut);
  await assert.rejects(ask({ maxTokens: 2400, onText: () => {} }, s), /截断/);
  assert.equal(bodies.length, 1, '边收边用的不能重来');
  bodies = serve(whole);
  await ask({ maxTokens: 1200 }, { ...s, model: 'claude-opus-5-6' });
  assert.equal(bodies[0].max_tokens, 8000);
  serve(() => streamResponse([sse(stop('refusal'))]));
  await assert.rejects(ask({}, s), /拦下/);
});

test('上限抬过头、接口说只能给多少：按它说的来，不会一直 400', async () => {
  const reply = (b: Record<string, unknown>, cap: number, say: (sent: unknown) => string, reason: string) =>
    Number(b.max_tokens) > cap ? new Response(JSON.stringify({ error: { message: say(b.max_tokens) } }), { status: 400 }) : streamResponse([sse({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } }, { type: 'message_delta', delta: { stop_reason: reason } })]);
  const says: [string, (sent: unknown) => string][] = [
    ['claude-3-5-sonnet-20241022', (n) => `max_tokens: ${n} > 8192, which is the maximum allowed number of output tokens for claude-3-5-sonnet-20241022`],
    ['claude-3-5-haiku-relay', () => 'Invalid max_tokens value, the valid range of max_tokens is [1, 8192]'],
  ];
  for (const [model, say] of says) {
    const s = { protocol: 'anthropic' as const, model };
    const sent: unknown[] = [];
    let reason = 'max_tokens';
    globalThis.fetch = (async (_u: string, i: RequestInit) => {
      const b = JSON.parse(String(i.body));
      sent.push(b.max_tokens);
      return reply(b, 8192, say, reason);
    }) as typeof fetch;
    await assert.rejects(ask({ maxTokens: 6000 }, s), /截断/);
    assert.deepEqual(sent, [6000, 12000, 8192], model);
    reason = 'end_turn';
    sent.length = 0;
    assert.equal(await ask({ maxTokens: 6000 }, s), 'x');
    assert.deepEqual(sent, [8192], '以后不再超');
  }
});

test('空内容、断在半路：先重来一次；平时不发结束标记的接口照用', async () => {
  const think = { choices: [{ delta: { reasoning_content: '…' }, finish_reason: 'stop' }] };
  let bodies = serve(() => streamResponse([sse(think)]), ok);
  assert.equal(await ask({}, { model: 'end-1' }), 'ok');
  assert.equal(bodies.length, 2);
  bodies = serve(() => streamResponse([sse(think)]));
  await assert.rejects(ask({}, { model: 'end-1' }), /空内容/);
  assert.equal(bodies.length, 2);
  // 从来没见过结束标记的接口：收到什么算什么
  const half = () => streamResponse([sse(said('{"ok":tr'))]);
  bodies = serve(half);
  assert.equal(await ask({}, { model: 'end-2' }), '{"ok":tr');
  assert.equal(bodies.length, 1);
  // 见过的：重来一次；还是没有就照用；边收边用的说明断了
  serve(ok);
  await ask({}, { model: 'end-2' });
  bodies = serve(half, () => streamResponse([sse(said('{"ok":true}')), DONE]));
  assert.equal(await ask({}, { model: 'end-2' }), '{"ok":true}');
  bodies = serve(half);
  assert.equal(await ask({}, { model: 'end-2' }), '{"ok":tr');
  assert.equal(bodies.length, 2);
  bodies = serve(half);
  await assert.rejects(ask({ onText: () => {} }, { model: 'end-2' }), /输出中断/);
  assert.equal(bodies.length, 1);
});

test('测试连接：限流、出错马上报，不等不重试', async () => {
  const bodies = serve(() => new Response('{"error":{"message":"slow down"}}', { status: 429 }));
  const t = Date.now();
  await assert.rejects(ask({ once: true }), (e: unknown) => e instanceof AiError && e.status === 429);
  assert.ok(bodies.length === 1 && Date.now() - t < 500);
});

test('200 里包着错误、返回一张网页，都不算成功', async () => {
  const json = (body: string, type = 'application/json') => () => new Response(body, { status: 200, headers: { 'content-type': type } });
  serve(json('{"error":{"message":"额度已用完","code":"insufficient_quota"}}'));
  await assert.rejects(ask(), /额度已用完/);
  serve(json('<!doctype html><title>Relay</title>', 'text/html'));
  await assert.rejects(ask(), /不是对话结果/);
  serve(json('{"object":"list","data":[]}'));
  await assert.rejects(ask(), /不是对话结果/);
  serve(json('{"code":401,"message":"无效的令牌"}'));
  await assert.rejects(ask(), (e: unknown) => e instanceof AiError && e.status === 401 && e.message === '无效的令牌');
  serve(json('{"error":{"message":"额度已用完","code":"insufficient_quota"}}', 'text/event-stream'));
  await assert.rejects(ask(), /额度已用完/, '标成事件流的 JSON 错误');
  serve(() => streamResponse(['data: null\n\n', sse(said('ok')), DONE]));
  assert.equal(await ask(), 'ok');
  const n = serve(() => streamResponse([sse({ error: { message: 'busy', type: 'overloaded_error' } })]), ok);
  assert.equal(await ask(), 'ok', '过载再试一次');
  assert.equal(n.length, 2);
});

test('流的细节：最后一行没有换行、正文分段、只有思考时不算断', async () => {
  serve(() => streamResponse([sse(said('ho')), `data: ${JSON.stringify(said('la'))}`]));
  assert.equal(await ask(), 'hola');
  serve(() => streamResponse([sse(said([{ type: 'text', text: 'bue' }, { type: 'text', text: 'no' }]))]));
  assert.equal(await ask(), 'bueno');
  // 首字上限 300 毫秒、间隔 40 毫秒：响应头先到，思考 120 毫秒后才出字
  const slow = (first: number, gap: number) => () =>
    new Response(
      new ReadableStream({
        async start(c) {
          const e = new TextEncoder();
          await new Promise((r) => setTimeout(r, first));
          c.enqueue(e.encode(sse(said('a'))));
          await new Promise((r) => setTimeout(r, gap));
          try {
            c.enqueue(e.encode(sse(said('b'))));
            c.close();
          } catch {
            /* 已经被掐断 */
          }
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  serve(slow(120, 10));
  assert.equal(await ask({ firstByteTimeoutMs: 300, idleTimeoutMs: 60 }), 'ab');
});

test('取消：已经取消的不发请求，等重试时取消也马上停', async () => {
  const c = new AbortController();
  c.abort();
  let bodies = serve(ok);
  await assert.rejects(ask({ signal: c.signal }), { name: 'AbortError' });
  assert.equal(bodies.length, 0);
  const d = new AbortController();
  bodies = serve(refuse('busy', 503));
  const t0 = Date.now();
  await assert.rejects(ask({ signal: d.signal, onRetry: () => setTimeout(() => d.abort(), 10) }), { name: 'AbortError' });
  assert.equal(bodies.length, 1);
  assert.ok(Date.now() - t0 < 500);
});

test('限流：按接口说的时间等，同一个接口的其他请求一起等；欠费不再重试', async () => {
  const s = { baseUrl: 'https://limited.example/v1' };
  const waits: number[] = [];
  let n = 0;
  const at: number[] = [];
  const t0 = Date.now();
  globalThis.fetch = (async () => {
    at.push(Date.now() - t0);
    return n++ === 0 ? new Response('{"error":{"message":"slow down"}}', { status: 429, headers: { 'retry-after': '5' } }) : ok();
  }) as typeof fetch;
  const first = ask({ onRetry: (_a, w) => waits.push(w) }, s);
  await new Promise((r) => setTimeout(r, 30));
  await Promise.all([first, ask({}, s)]);
  assert.deepEqual(waits, [5000]);
  assert.ok(at[1] >= 4900 && at[2] >= 4900, at.join());

  const bodies = serve(refuse('You exceeded your quota (insufficient_quota)', 429));
  await assert.rejects(ask({}, { baseUrl: 'https://broke.example/v1' }), (e: unknown) => /额度/.test(explainAiError(e)));
  assert.equal(bodies.length, 1);
});

test('外网的 http 地址要提醒，https、本机和局域网不用', async () => {
  const { isPlainHttp } = await import('../../src/lib/ai/client');
  for (const u of ['https://api.example.com/v1', 'http://localhost:11434/v1', 'http://127.0.0.1:8080', 'http://[::1]:3000', 'http://192.168.1.8:3000/v1', 'http://10.0.0.2', 'http://172.20.1.1', 'http://nas.local:9000', 'api.example.com', '']) assert.ok(!isPlainHttp(u), u);
  for (const u of ['http://api.example.com/v1', 'http://172.40.1.1', 'http://10.evil.com', 'http://localhost.evil.com', 'http://8.8.8.8:3000/v1']) assert.ok(isPlainHttp(u), u);
});

test('用量：两种协议都记，按天累计', async () => {
  const { usageStore, usageSummary } = await import('../../src/lib/ai/usage');
  const sum = () => usageSummary(usageStore.get())?.month || { requests: 0, input: 0, output: 0 };
  const before = sum();
  serve(() => streamResponse([sse(said('ok'), { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30 } }), DONE]));
  await ask();
  serve(() => streamResponse([sse({ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ok' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 25 } })]));
  await ask({}, { protocol: 'anthropic' });
  const after = sum();
  assert.deepEqual([after.requests - before.requests, after.input - before.input, after.output - before.output], [2, 220, 55]);
});

test('模型陷入重复循环时主动中止，不会一直等下去', async () => {
  const { looksLooping } = await import('../../src/lib/ai/client');
  const unit = '{"answer":"venga","reason":"es posible que exige subjuntivo, por eso venga es la única opción"} ';
  assert.ok(looksLooping('开头'.repeat(10) + unit.repeat(8)));
  assert.ok(!looksLooping(Array.from({ length: 80 }, (_, i) => `{"slot":${i},"text":"Frase número ${i} distinta"}`).join('\n')));
  globalThis.fetch = (async () => {
    const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: unit } }] })}\n\n`;
    return streamResponse(Array.from({ length: 400 }, () => chunk));
  }) as typeof fetch;
  await assert.rejects(streamChat({ settings: base, system: 's', messages: [{ role: 'user', content: 'u' }] }), /重复/);
  globalThis.fetch = (async () => {
    const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: 'x'.repeat(1000) + Math.random() } }] })}\n\n`;
    return streamResponse(Array.from({ length: 60 }, () => chunk));
  }) as typeof fetch;
  await assert.rejects(streamChat({ settings: base, system: 's', messages: [{ role: 'user', content: 'u' }], maxChars: 20000 }), /过长|重复/);
});

test('404：带上中转站原话；模型名不在列表里时给相近的', async () => {
  const { explainAiError, AiError, closeModels } = await import('../../src/lib/ai/client');
  assert.match(explainAiError(new AiError('HTTP 404：model not found', 404)), /^模型或接口地址不存在（404：model not found）$/);
  assert.match(explainAiError(new AiError('HTTP 404', 404)), /^模型或接口地址不存在（404）$/);
  const list = ['gemini-3.8-flash-preview', 'gemini-3.8-pro', 'models/gemini-3.8-flash-lite', 'gpt-5', 'claude-x'];
  assert.deepEqual(closeModels('gemini-3.8-flash', list).slice(0, 2), ['gemini-3.8-flash-preview', 'models/gemini-3.8-flash-lite']);
  assert.ok(!closeModels('gemini-3.8-flash', list).includes('gpt-5'));
  assert.deepEqual(closeModels('mock-modle', ['mock-model', 'mock-large']), ['mock-model', 'mock-large']);
});
