import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { streamChat, chatEndpoint, explainAiError, AiError } from '../src/lib/ai/client';
import { JsonObjectStream, normalizeAiQuestion, splitThinking, buildPrompt } from '../src/lib/ai/questions';
import type { AiSettings } from '../src/lib/db/types';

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
    return streamResponse([`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\n`]);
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

test('温度：Gemini 3 及以后一律 1.0，其他模型按调用方给的值', async () => {
  const { temperatureFor, isGemini3Plus } = await import('../src/lib/ai/client');
  for (const m of ['gemini-3.8-flash', 'google/gemini-3-pro-preview', 'models/gemini-3.1-flash-lite', 'Gemini 3 Flash']) assert.equal(temperatureFor(m, 0.1), 1, m);
  for (const m of ['gemini-2.5-flash', 'deepseek-chat', 'claude-sonnet-4-5', 'gpt-4o']) assert.equal(temperatureFor(m, 0.1), 0.1, m);
  assert.ok(isGemini3Plus('gemini-4-ultra'));
  let sent: { temperature?: number } = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return streamResponse([`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`]);
  }) as typeof fetch;
  await streamChat({ settings: { ...base, model: 'gemini-3.8-flash' }, system: 's', messages: [{ role: 'user', content: 'u' }], temperature: 0.1 });
  assert.equal(sent.temperature, 1);
  await streamChat({ settings: { ...base, model: 'deepseek-chat' }, system: 's', messages: [{ role: 'user', content: 'u' }], temperature: 0.1 });
  assert.equal(sent.temperature, 0.1);
});

test('模型陷入重复循环时主动中止，不会一直等下去', async () => {
  const { looksLooping } = await import('../src/lib/ai/client');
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
  const { explainAiError, AiError, closeModels } = await import('../src/lib/ai/client');
  assert.match(explainAiError(new AiError('HTTP 404：model not found', 404)), /^模型或接口地址不存在（404：model not found）$/);
  assert.match(explainAiError(new AiError('HTTP 404', 404)), /^模型或接口地址不存在（404）$/);
  const list = ['gemini-3.8-flash-preview', 'gemini-3.8-pro', 'models/gemini-3.8-flash-lite', 'gpt-5', 'claude-x'];
  assert.deepEqual(closeModels('gemini-3.8-flash', list).slice(0, 2), ['gemini-3.8-flash-preview', 'models/gemini-3.8-flash-lite']);
  assert.ok(!closeModels('gemini-3.8-flash', list).includes('gpt-5'));
  assert.deepEqual(closeModels('mock-modle', ['mock-model', 'mock-large']), ['mock-model', 'mock-large']);
});
