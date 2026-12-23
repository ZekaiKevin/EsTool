// 翻译出题：真实文章里的句子按原句对译文，断流后补缺。
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTranslate, transNow } from '../src/features/translate/run';
import { importCorpus } from '../src/lib/read/corpus';
import { bank } from '../src/lib/bank/store';
import { store } from '../src/lib/db/store';
import type { TransPrefs } from '../src/lib/db/types';
import { sse } from './fixtures/prep-pool';

const ZH: Record<string, string> = {
  'El ayuntamiento anunció ayer que cerrará el puente viejo durante todo el verano para repararlo.': '市政府昨天宣布整个夏天关闭老桥维修。',
  'Los vecinos del barrio protestaron porque la nueva línea de autobús no llega hasta el hospital.': '居民抗议新公交线不到医院。',
  'La investigadora explicó que las abejas reconocen los colores mucho mejor de lo que se pensaba.': '研究者解释说蜜蜂辨色能力比想象的强。',
  'Muchos jóvenes prefieren alquilar una habitación antes que pagar una hipoteca durante treinta años.': '很多年轻人宁愿租房间也不愿还三十年房贷。',
  'El museo abrirá sus puertas los domingos por la tarde gracias a una donación anónima.': '博物馆因匿名捐款将在周日下午开放。',
};
const realFetch = globalThis.fetch;
let calls = 0;
const serve = (reply: (n: number, lines: string[]) => BodyInit) => {
  calls = 0;
  globalThis.fetch = (async (_u: unknown, i: RequestInit) => {
    const user = JSON.parse(String(i.body)).messages.at(-1).content as string;
    const given = [...user.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]).filter((x) => x in ZH);
    const lines = given.map((src) => JSON.stringify({ src, ref: ZH[src], alt: '', points: [{ k: '要点', hint: '提示' }], topic: '长句拆分' }));
    return new Response(reply(++calls, lines), { headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
};
const run = async () => {
  startTranslate({ dir: 'es-zh', level: 4, topics: [], count: 5, src: { mode: 'ai', scope: 'new' } } as unknown as TransPrefs);
  for (let k = 0; k < 200 && transNow()!.gen === 'generating'; k++) await new Promise((r) => setTimeout(r, 10));
  return transNow()!;
};

beforeEach(async () => {
  bank.reset();
  store.settings = { ...store.settings, ai: { baseUrl: 'https://mock.test/v1', protocol: 'openai', model: 'm', apiKey: 'k', rememberKey: false, authHeader: 'x-api-key' } };
  await importCorpus(Object.keys(ZH).map((s, i) => new File([JSON.stringify({ articles: [{ id: `a${i}`, title: `T${i}`, url: `https://ex.org/${i}`, text: `${s} ${'La vida: seguía igual. '.repeat(45)}` }] })], `c${i}.json`)));
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('西译中：模型漏一句、坏一行、顺序打乱，译文都不会配错句子', async () => {
  const cases: [string, (l: string[]) => string[]][] = [
    ['漏了第 1 句', (l) => l.slice(1)],
    ['第 2 行坏了', (l) => l.map((x, i) => (i === 1 ? x.replace('要点', '说"要点"') : x))],
    ['顺序反了', (l) => [...l].reverse()],
    ['原句改了一个词', (l) => l.map((x) => x.replace('los', 'las'))],
  ];
  for (const [name, mangle] of cases) {
    bank.reset();
    serve((n, lines) => sse((n === 1 ? mangle(lines) : lines).join('\n')));
    const r = await run();
    assert.equal(r.gen, 'done', name);
    assert.equal(r.items.length, 5, name);
    for (const e of bank.list('trans')) assert.equal(e.s.ref, ZH[e.s.src], name);
  }
});

test('翻译出题断流：出过的留下，再补一轮', async () => {
  serve((n, lines) =>
    n > 1
      ? sse(lines.join('\n'))
      : new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(sse(lines.slice(0, 2).join('\n')).replace('data: [DONE]\n\n', '')));
            setTimeout(() => c.error(new TypeError('network error')), 5);
          },
        }),
  );
  const r = await run();
  assert.deepEqual([r.gen, r.items.length, calls, r.note], ['done', 5, 2, '']);
});
