// 出题流水线：模拟 AI 接口，检查“流式出题 → 程序过滤 → 审题 → 作废补题 → 题库”的整条路。
// 模拟的出题接口每次都给不同情节的新句子（介词填空），避免被防抄袭过滤误伤。
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { VERIFY_SYSTEM } from '../src/lib/ai/prompt';
import { skillById } from '../src/lib/ai/skills';
import { planSlots } from '../src/lib/ai/scheduler';
import type { Plan } from '../src/lib/ai/model';
import { startGrammarRun, startReplay, getGrammarRun, clearGrammarRun, GEN_TEMPERATURE, VERIFY_TEMPERATURE } from '../src/features/grammar/run';
import { store } from '../src/lib/db/store';
import { bank } from '../src/lib/bank/store';
import { bankId } from '../src/lib/bank/model';
import type { AiSettings } from '../src/lib/db/types';

const settings: AiSettings = { baseUrl: 'https://mock.test/v1', protocol: 'openai', model: 'mock', apiKey: 'k', rememberKey: false, authHeader: 'x-api-key' };

const plan: Plan = { kind: 'skills', level: 4, skills: ['prep'], formats: ['fill'], count: 3 };
const ready = !!skillById('prep')?.formats.includes('fill') && planSlots(plan).length === 3;
const skip = ready ? false : 'skills.ts / planSlots 还没实现';

/** 不同情节的介词填空 */
const POOL: [string, string][] = [
  ['Mañana salimos ___ Valencia en el tren de las siete.', 'para'],
  ['El regalo es ___ mi abuela, que cumple ochenta años.', 'para'],
  ['Paseamos ___ el parque hasta que se hizo de noche.', 'por'],
  ['Mi hermano trabaja ___ camarero en un hotel de la costa.', 'de'],
  ['La reunión empieza ___ las diez en la sala grande.', 'a'],
  ['Gracias ___ tu ayuda con la mudanza del piso.', 'por'],
  ['Vamos ___ pie porque la estación está muy cerca.', 'a'],
  ['Esta mesa es ___ madera de roble y pesa muchísimo.', 'de'],
  ['Pienso ___ mis amigos del colegio cada verano.', 'en'],
  ['El autobús ___ Toledo llega con veinte minutos de retraso.', 'de'],
  ['Compré un cuaderno ___ apuntar las palabras nuevas.', 'para'],
  ['Los niños juegan ___ la arena de la playa toda la tarde.', 'en'],
  ['Nos vemos ___ la puerta del cine media hora antes.', 'en'],
  ['Mi prima se casó ___ un arquitecto chileno en primavera.', 'con'],
  ['Este jarabe es bueno ___ la tos y el dolor de garganta.', 'para'],
  ['Cambié mi bicicleta vieja ___ una guitarra eléctrica.', 'por'],
  ['La biblioteca abre ___ nueve de la mañana los sábados.', 'a las'],
  ['Mi vecino siempre sueña ___ viajar a Islandia.', 'con'],
];

const sse = (text: string) => {
  let out = '';
  for (let i = 0; i < text.length; i += 40) out += `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 40) } }] })}\n\n`;
  return `${out}data: [DONE]\n\n`;
};

type Mode = { ambiguousFirst?: boolean; verifyHttpError?: 'once' | 'always'; cloneFirst?: string; brokenFirst?: boolean; unnaturalFirst?: boolean };
let calls = { gen: 0, verify: 0 };
let bodies: { gen: { temperature?: number; model?: string }[]; verify: { temperature?: number; model?: string }[] } = { gen: [], verify: [] };
let poolAt = 0;
let brokenText: string | undefined;
const realFetch = globalThis.fetch;
const mockFetch = (mode: Mode) => {
  const answers = new Map<string, string>();
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body || '{}'));
    const system = body.messages?.[0]?.content || '';
    const user = body.messages?.[body.messages.length - 1]?.content || '';
    if (system === VERIFY_SYSTEM) {
      calls.verify++;
      bodies.verify.push(body);
      const hit = [...answers.keys()].find((t) => user.includes(t));
      // 审题请求出错：第 2 次请求的那道题出错；verifyHttpError = 'always' 时它的重试也出错
      if (mode.verifyHttpError && (calls.verify === 2 || (mode.verifyHttpError === 'always' && hit && hit === brokenText))) {
        if (calls.verify === 2) brokenText = hit;
        return new Response('{"error":{"message":"bad request"}}', { status: 400 });
      }
      const ambiguous = !!mode.ambiguousFirst && calls.verify === 1;
      const natural = mode.unnaturalFirst && calls.verify === 1 ? 2 : 5;
      return new Response(sse(JSON.stringify({ answers: hit ? [answers.get(hit)] : [], ambiguous, natural, reason: ambiguous ? '两个介词都说得通' : '无' })), { headers: { 'content-type': 'text/event-stream' } });
    }
    calls.gen++;
    bodies.gen.push(body);
    const n = (user.match(/^slot \d+：/gm) || []).length;
    const lines = Array.from({ length: n }, (_, i) => {
      let [text, answer] = POOL[poolAt++ % POOL.length];
      if (calls.gen === 1 && i === 0 && mode.cloneFirst) text = mode.cloneFirst;
      if (calls.gen === 1 && i === 1 && mode.brokenFirst) text = text.replace('___', '');
      answers.set(text, answer);
      return JSON.stringify({ slot: i + 1, text, gaps: [{ answer }], hint: 'h', expl: 'e', trans: 't' });
    });
    return new Response(sse(lines.join('\n')), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
};

const settle = async () => {
  for (let i = 0; i < 300; i++) {
    const r = getGrammarRun();
    if (r && r.status !== 'generating') return r;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error('出题没有结束');
};

beforeEach(() => {
  calls = { gen: 0, verify: 0 };
  bodies = { gen: [], verify: [] };
  // 先结束上一组，再清空题库，保证每个用例从零开始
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

test('审题开启：有歧义的题作废、补出新题；作废原因计数；温度 0.8 / 0.1', { skip }, async () => {
  mockFetch({ ambiguousFirst: true });
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.status, 'done');
  assert.equal(r.items.length, 3);
  assert.equal(r.total, 3);
  assert.equal(r.pending, 0);
  assert.ok(r.items.every((it) => it.verified === true && it.skill === 'prep'));
  assert.equal(calls.gen, 2, '作废一题后补出一次');
  assert.ok(calls.verify >= 4);
  assert.equal(new Set(r.items.map((it) => it.id)).size, 3);
  assert.deepEqual(r.rejected, { ambiguous: 1 });
  assert.equal(r.compareKey, 'ai:skills:4:prep:fill');
  assert.ok(bodies.gen.every((b) => b.temperature === GEN_TEMPERATURE) && GEN_TEMPERATURE === 0.8);
  assert.ok(bodies.verify.every((b) => b.temperature === VERIFY_TEMPERATURE) && VERIFY_TEMPERATURE === 0.1);
  assert.ok(bodies.verify.every((b) => b.model === 'mock'), '没设审题模型时用出题模型');
  // 题目带上出题位的触发结构 / 配方
  const slotTriggers = (skillById('prep')!.triggers ?? []).map((t) => t.id);
  if (slotTriggers.length) assert.ok(r.items.every((it) => it.trigger && slotTriggers.includes(it.trigger)));
});

test('审题模型：设置里单独指定时审题请求用它', { skip }, async () => {
  store.settings = { ...store.settings, grammar: { ...store.settings.grammar, verifyModel: 'judge-model' } };
  mockFetch({});
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's' });
  await settle();
  assert.ok(bodies.verify.length >= 3 && bodies.verify.every((b) => b.model === 'judge-model'));
  assert.ok(bodies.gen.every((b) => b.model === 'mock'));
});

test('程序过滤：格式不合格、与做过的题雷同 → 作废并补题，不送审', { skip }, async () => {
  store.aiSeen = ['Mañana Lucía sale ___ Valencia en el tren de las siete.'];
  mockFetch({ cloneFirst: 'Mañana Jorge sale ___ Valencia en el tren de las siete.', brokenFirst: true });
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.rejected, { clone: 1, invalid: 1 });
  assert.equal(calls.gen, 2);
  assert.equal(calls.verify, 3, '被程序过滤掉的题不送审');
  assert.ok(!r.items.some((it) => it.text.includes('Jorge')));
});

test('审题：不地道的题作废', { skip }, async () => {
  mockFetch({ unnaturalFirst: true });
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.rejected, { unnatural: 1 });
});

test('审题请求出错一次：重试一次就审过了', { skip }, async () => {
  brokenText = undefined;
  mockFetch({ verifyHttpError: 'once' });
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.items.length, 3);
  assert.equal(r.items.filter((it) => it.verified === false).length, 0);
  assert.equal(calls.verify, 4);
});

test('审题请求重试后仍出错：题不丢，标记为未审', { skip }, async () => {
  brokenText = undefined;
  mockFetch({ verifyHttpError: 'always' });
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.items.length, 3);
  assert.equal(r.items.filter((it) => it.verified === false).length, 1);
});

test('出好的题都进题库（记模型和复核状态）；混合先用题库、不够 AI 补；从题库挑不调 AI；报告了问题、刚做对的不再出', { skip }, async () => {
  mockFetch({});
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's', source: { mode: 'ai', scope: 'new' } });
  const first = await settle();
  const ids = first.items.map((it) => bankId.grammar(it.id));
  assert.ok(ids.every((id) => bank.get(id)?.model === 'mock' && bank.get(id)?.review === 'pass'), '出题模型、复核通过');
  // 做了第一题（做对），第二题报告问题
  store.recordAi(first.items[0], 'right', 'x', false);
  bank.record(ids[0], { t: Date.now(), right: 1, total: 1 });
  assert.equal(store.aiSeen.at(-1), first.items[0].text, '做过的题干留作防抄袭语料');
  store.flagAi(first.items[1], '有歧义');
  bank.flag(ids[1], '有歧义');
  clearGrammarRun();

  const genBefore = calls.gen;
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's', source: { mode: 'mix', scope: 'new' } });
  const r0 = getGrammarRun()!;
  assert.deepEqual(
    r0.items.map((it) => it.id),
    [first.items[2].id],
    '题库里没做过的马上可做',
  );
  const r = await settle();
  assert.equal(r.items.length, 3);
  assert.equal(calls.gen, genBefore + 1, '不够的 AI 补');
  clearGrammarRun();

  const g2 = calls.gen;
  startGrammarRun(plan, settings, { verify: true, title: 't', subtitle: 's', source: { mode: 'bank', scope: 'all' } });
  const r2 = await settle();
  assert.equal(calls.gen, g2, '从题库挑不调 AI');
  const got = r2.items.map((it) => it.id);
  assert.ok(got.length > 0 && !got.includes(first.items[0].id) && !got.includes(first.items[1].id), '刚做对的、报告了问题的不出');
  clearGrammarRun();
});

test('调度用作答日志里的指纹：最近考过的触发结构排在后面', { skip }, async () => {
  const ts = skillById('prep')!.triggers ?? [];
  if (ts.length < 2) return;
  mockFetch({});
  // 除了最后一个，其余触发结构都刚考过
  const now = Date.now();
  store.logs = ts.slice(0, -1).map((t, i) => ({ t: now - i, k: 'ai' as const, id: `x${i}`, v: 'right' as const, g: 'prep', fp: `prep|${t.id}` }));
  startGrammarRun({ ...plan, count: 1 }, settings, { verify: false, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.items[0].trigger, ts[ts.length - 1].id);
});

test('不审题：生成的题直接进组', { skip }, async () => {
  mockFetch({});
  startGrammarRun(plan, settings, { verify: false, title: 't', subtitle: 's' });
  const r = await settle();
  assert.equal(r.items.length, 3);
  assert.equal(calls.verify, 0);
  clearGrammarRun();
  assert.ok(
    r.items.every((it) => bank.get(bankId.grammar(it.id))?.review === 'none'),
    '没审过的题也进题库，标“未复核”',
  );
});

test('错题原题重练：不调用 AI，选项重新打乱', () => {
  globalThis.fetch = (() => {
    throw new Error('不该请求');
  }) as typeof fetch;
  const it = {
    id: 'choice::x ___ y',
    skill: 'prep',
    level: 4 as const,
    format: 'choice' as const,
    text: 'x ___ y',
    gaps: [{ answer: 'con', alts: [], options: ['con', 'a', 'de', 'en'] }],
    hint: '',
    expl: '',
    trans: '',
  };
  const r = startReplay([it]);
  assert.equal(r.status, 'done');
  assert.equal(r.fromMistakes, true);
  assert.deepEqual([...r.items[0].gaps[0].options!].sort(), ['a', 'con', 'de', 'en']);
  clearGrammarRun();
  assert.equal(getGrammarRun(), null);
});
