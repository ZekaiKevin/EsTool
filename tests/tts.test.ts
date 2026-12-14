import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTtsBody, decodeTtsResponse, pcmToWav, synthesize, ttsEndpoint, wavInfo, TtsError } from '../src/lib/tts/gemini';
import type { TtsSettings } from '../src/lib/db/types';

const S: TtsSettings = { apiKey: 'AIza-test', model: 'gemini-3.8-flash-tts', baseUrl: '', rememberKey: false };
const pcm = (seconds: number, rate = 24000) => new Uint8Array(Math.round(seconds * rate) * 2);
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const okJson = (data: Uint8Array, mimeType = 'audio/wav') => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType, data: b64(data) } }] }, finishReason: 'STOP' }] });

test('接口地址：默认 Google，自定义地址去掉多余的 /v1beta', () => {
  assert.equal(ttsEndpoint(S), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
  assert.equal(ttsEndpoint({ ...S, baseUrl: 'https://relay.example.com/v1beta/' }), 'https://relay.example.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
});

test('请求体：单人用 voiceConfig.voice，双人用 speakerVoiceConfigs + speech_metadata', () => {
  const one = buildTtsBody({ turns: [{ text: ' Hola ', style: 'slowly' }], voice: 'Kore' });
  assert.deepEqual(one.contents[0].parts, [{ text: 'Hola', speech_metadata: { style: 'slowly' } }]);
  assert.deepEqual(one.generationConfig.speechConfig, { voiceConfig: { voice: 'Kore' } });
  assert.deepEqual(buildTtsBody({ turns: [{ text: 'Hola' }], voice: 'Kore' }, 'alt').generationConfig.speechConfig, { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } });
  const two = buildTtsBody({ turns: [{ speaker: 'A', text: 'Oye' }, { speaker: 'B', text: 'Dime' }], voice: { A: 'Puck', B: 'Kore' } });
  assert.deepEqual(two.contents[0].parts[1], { text: 'Dime', speech_metadata: { speaker: 'B' } });
  assert.equal((two.generationConfig.speechConfig as { multiSpeakerVoiceConfig: { speakerVoiceConfigs: unknown[] } }).multiSpeakerVoiceConfig.speakerVoiceConfigs.length, 2);
  assert.throws(() => buildTtsBody({ turns: [{ speaker: 'A', text: 'x' }], voice: { A: 'Puck', B: 'Kore', C: 'Leda' } }), /最多两个/);
  assert.throws(() => buildTtsBody({ turns: [{ speaker: 'Z', text: 'x' }], voice: { A: 'Puck', B: 'Kore' } }), /说话人/);
});

test('音频：WAV 原样用，裸 PCM 自动补头，时长正确', () => {
  const wav = pcmToWav(pcm(1.5));
  const a = decodeTtsResponse(okJson(wav));
  assert.equal(a.wav.length, wav.length);
  assert.ok(Math.abs(a.seconds - 1.5) < 0.01);
  const raw = decodeTtsResponse(okJson(pcm(2, 16000), 'audio/L16;codec=pcm;rate=16000'));
  assert.equal(String.fromCharCode(...raw.wav.slice(0, 4)), 'RIFF');
  assert.equal(raw.sampleRate, 16000);
  assert.ok(Math.abs(raw.seconds - 2) < 0.01);
  assert.ok(Math.abs(wavInfo(pcmToWav(pcm(0.25))).seconds - 0.25) < 0.01);
});

test('模型回了文字而不是音频：可重试的错误', () => {
  assert.throws(
    () => decodeTtsResponse({ candidates: [{ content: { parts: [{ text: 'Lo siento' }] } }] }),
    (e: unknown) => e instanceof TtsError && e.retryable,
  );
});

test('合成：Key 放在 x-goog-api-key 头里；5xx 重试后成功', async () => {
  let calls = 0;
  const seen: { url: string; key: string | null }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls++;
    seen.push({ url, key: new Headers(init.headers).get('x-goog-api-key') });
    if (calls === 1) return new Response('{"error":{"message":"boom"}}', { status: 503 });
    return new Response(JSON.stringify(okJson(pcmToWav(pcm(0.5)))), { status: 200 });
  }) as unknown as typeof fetch;
  const retries: string[] = [];
  const t0 = Date.now();
  const a = await synthesize(S, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl, onRetry: (_n, why) => retries.push(why) });
  assert.ok(Math.abs(a.seconds - 0.5) < 0.01);
  assert.equal(calls, 2);
  assert.equal(seen[0].key, 'AIza-test');
  assert.ok(!seen[0].url.includes('key='), 'Key 不能放进 URL');
  assert.equal(retries.length, 1);
  assert.ok(Date.now() - t0 >= 1400);
});

test('合成：单人新写法被拒（400 voice）时换老写法', async () => {
  const bodies: unknown[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    if (body.generationConfig.speechConfig.voiceConfig.voice) return new Response('{"error":{"message":"Invalid JSON payload received. Unknown name \\"voice\\""}}', { status: 400 });
    return new Response(JSON.stringify(okJson(pcmToWav(pcm(0.2)))), { status: 200 });
  }) as unknown as typeof fetch;
  await synthesize(S, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl });
  assert.equal(bodies.length, 2);
});

test('合成：401 不重试，给出中文说明', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return new Response('{"error":{"message":"denied"}}', { status: 403 });
  }) as unknown as typeof fetch;
  await assert.rejects(synthesize(S, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl }), /没有权限/);
  assert.equal(calls, 1);
  await assert.rejects(synthesize({ ...S, via: 'own', apiKey: ' ' }, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl }), /语音接口的 Key/);
});

// ------------------------------------------------------------------ 中转站：三种接口格式、自动识别、双人拼接
import { effectiveTts, joinWavs, decodeOpenAiAudio } from '../src/lib/tts/gemini';

const R: TtsSettings = { apiKey: 'sk-relay', model: 'gemini-3.8-flash-tts', baseUrl: 'https://relay.example.com/v1', rememberKey: false, via: 'ai', format: 'auto', detected: '' };
const wavOf = (sec: number) => pcmToWav(pcm(sec));
const chatJson = (w: Uint8Array) => ({ choices: [{ message: { role: 'assistant', content: null, audio: { data: b64(w) } } }] });

test('中转站：地址拼法、用 AI 接口的地址和 Key', () => {
  assert.equal(ttsEndpoint(R), 'https://relay.example.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
  assert.equal(ttsEndpoint(R, 'openai-chat'), 'https://relay.example.com/v1/chat/completions');
  assert.equal(ttsEndpoint({ ...R, baseUrl: 'https://relay.example.com' }, 'openai-speech'), 'https://relay.example.com/v1/audio/speech');
  const e = effectiveTts({ ...R, baseUrl: '', apiKey: '' }, { baseUrl: 'https://ai.example.com/v1', apiKey: 'sk-ai' });
  assert.equal(e.baseUrl + e.apiKey, 'https://ai.example.com/v1sk-ai');
  assert.equal(effectiveTts({ ...R, via: 'own' }, { baseUrl: 'x', apiKey: 'y' }).apiKey, 'sk-relay');
});

test('中转站：自动识别——原生 404 → OpenAI chat 成功，用 Bearer，记住格式', async () => {
  const calls: { url: string; auth?: string; goog?: string; body: any }[] = [];
  let detected = '';
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>;
    calls.push({ url, auth: h.authorization, goog: h['x-goog-api-key'], body: JSON.parse(String(init.body)) });
    if (url.includes(':generateContent')) return new Response('{"error":{"message":"Invalid URL"}}', { status: 404 });
    return new Response(JSON.stringify(chatJson(wavOf(1))), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const a = await synthesize(R, { turns: [{ text: 'Hola', style: 'slowly' }], voice: 'Kore' }, { fetchImpl, onFormat: (f) => (detected = f) });
  assert.equal(a.format, 'openai-chat');
  assert.equal(detected, 'openai-chat');
  assert.equal(Math.round(a.seconds * 10) / 10, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].goog, 'sk-relay');
  assert.equal(calls[0].auth, 'Bearer sk-relay');
  assert.equal(calls[1].auth, 'Bearer sk-relay');
  assert.deepEqual(calls[1].body.modalities, ['text', 'audio']);
  assert.equal(calls[1].body.audio.voice, 'Kore');
  assert.match(calls[1].body.messages[0].content, /^Say the following \(slowly\): Hola$/);
  // 记住格式后直接用 chat，不再先试原生
  calls.length = 0;
  await synthesize({ ...R, detected: 'openai-chat' }, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl });
  assert.equal(calls.length, 1);
});

test('中转站：双人对话在 OpenAI 格式下逐句合成再拼接（句间停顿）', async () => {
  const voices: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    voices.push(JSON.parse(String(init.body)).voice);
    return new Response(new Blob([wavOf(0.5) as BlobPart]), { status: 200, headers: { 'content-type': 'audio/wav' } });
  }) as unknown as typeof fetch;
  const a = await synthesize({ ...R, format: 'openai-speech' }, { turns: [{ speaker: 'A', text: 'Oye' }, { speaker: 'B', text: 'Dime' }, { speaker: 'A', text: 'Nada' }], voice: { A: 'Puck', B: 'Kore' } }, { fetchImpl });
  assert.deepEqual(voices, ['Puck', 'Kore', 'Puck']);
  assert.equal(Math.round(a.seconds * 100) / 100, 2.4);
  assert.equal(a.format, 'openai-speech');
  assert.equal(joinWavs([wavOf(1), wavOf(1)], 0).seconds, 2);
});

test('中转站：Key 不对不换格式；三种都不通时把原因都列出来；各种 base64 位置都认', async () => {
  const deny = (async () => new Response('{"error":{"message":"invalid token"}}', { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(synthesize(R, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl: deny }), /没有权限/);
  const nf = (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch;
  await assert.rejects(synthesize(R, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl: nf }), /三种接口格式都没成功.*Gemini 原生.*OpenAI 兼容.*OpenAI 语音/);
  assert.equal(Math.round(decodeOpenAiAudio({ data: [{ b64_json: b64(wavOf(0.5)) }] }).seconds * 10) / 10, 0.5);
  assert.equal(Math.round(decodeOpenAiAudio({ choices: [{ message: { content: [{ type: 'output_audio', audio: { data: b64(pcm(1)) } }] } }] }).seconds), 1);
  assert.throws(() => decodeOpenAiAudio({ choices: [{ message: { content: '好的，我来读：Hola' } }] }), /返回了文字/);
  await assert.rejects(synthesize({ ...R, apiKey: '' }, { turns: [{ text: 'x' }], voice: 'Kore' }), /AI 接口/);
});

test('地址填成完整接口路径：去掉路径再拼，并先试路径指明的格式', async () => {
  const S2 = { ...S, baseUrl: 'http://localhost:7860/v1/chat/completions' };
  assert.equal(ttsEndpoint(S2, 'openai-chat'), 'http://localhost:7860/v1/chat/completions');
  assert.equal(ttsEndpoint(S2, 'openai-speech'), 'http://localhost:7860/v1/audio/speech');
  assert.ok(ttsEndpoint(S2, 'gemini').startsWith('http://localhost:7860/v1beta/models/'));
  assert.equal(ttsEndpoint({ ...S, baseUrl: 'http://x.test/v1beta/models/gemini-3.8-flash-tts:generateContent' }, 'gemini'), 'http://x.test/v1beta/models/gemini-3.8-flash-tts:generateContent');
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ choices: [{ message: { audio: { data: Buffer.from(pcmToWav(pcm(0.8))).toString('base64') } } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const a = await synthesize({ ...S2, format: 'auto', detected: '' } as typeof S, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl });
  assert.equal(urls[0], 'http://localhost:7860/v1/chat/completions');
  assert.equal(a.format, 'openai-chat');
  assert.ok(a.seconds > 0.7);
});

test('合成：返回空录音算失败，不当成合成好了', async () => {
  const fetchImpl = (async () => new Response(JSON.stringify(okJson(pcmToWav(pcm(0)))), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(synthesize({ ...S, format: 'gemini' } as typeof S, { turns: [{ text: 'Hola' }], voice: 'Kore' }, { fetchImpl }), /空的/);
});
