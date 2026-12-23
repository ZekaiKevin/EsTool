// 单词默写判分：在自带的整本词表上逐类检查，不靠旧版源码
import test from 'node:test';
import assert from 'node:assert/strict';
import TEXTBOOK3 from '../src/data/textbook3.json';
import { toVocab } from '../src/lib/spanish/library';
import { judgeMeaning, judgeSpanish, nearSynonym, splitSenses } from '../src/lib/spanish/judge';
import type { LibraryV2, WordV2 } from '../src/lib/spanish/libraryV2';
import type { Word } from '../src/lib/spanish/vocab';

const data = TEXTBOOK3 as unknown as LibraryV2;
const words = Object.values(toVocab(data)).flat();
const raw = new Map<string, WordV2>(data.lessons.flatMap((l) => l.words.map((w) => [w.id, w] as const)));
const find = (id: string) => words.find((w) => w.entryId === id)!;
/** 一类写法：每个词怎么写（不适用返回 null）→ 判对几个、共几个、没过的例子 */
const run = (make: (w: Word, r: WordV2) => string | null, judge: (u: string, w: Word) => { isCorrect: boolean }) => {
  let n = 0;
  const miss: string[] = [];
  for (const w of words) {
    const u = make(w, raw.get(w.entryId)!);
    if (!u) continue;
    n++;
    if (!judge(u, w).isCorrect) miss.push(`${w.es}「${w.cn}」← ${u}`);
  }
  return { n, ok: n - miss.length, miss };
};
const all = (r: ReturnType<typeof run>, min = r.n) => assert.ok(r.n > 0 && r.ok >= min, `${r.ok} / ${r.n}：${r.miss.slice(0, 8).join('；')}`);

test('西→中：照抄标准释义、写全、换顺序、只写一个，都算对', () => {
  all(run((w) => w.cn, judgeMeaning));
  const multi = (f: (p: string[]) => string) => run((w) => { const p = splitSenses(w.cn); return p.length > 1 ? f(p) : null; }, judgeMeaning);
  all(multi((p) => [...p].reverse().join('，')));
  all(multi((p) => p.join(' ')));
  all(multi((p) => p[0]));
});

test('西→中：漏“的”、不写括号里的、省略号写法不同，算对', () => {
  const first = (f: (s: string) => string | null) => run((w) => f(splitSenses(w.cn)[0]), judgeMeaning);
  all(first((s) => (/.的$/.test(s) ? s.slice(0, -1) : null)));
  all(first((s) => { const b = s.replace(/（[^）]*）|\([^)]*\)/g, '').trim(); return b && b !== s ? b : null; }));
  all(first((s) => (/…/.test(s) ? s.replace(/…+/g, '...') : null)));
});

test('西→中：括号里的半个词不算；括号里每种写法都算', () => {
  const j = (id: string, u: string) => judgeMeaning(u, find(id)).isCorrect;
  assert.equal(j('7-posarse', '鸟'), false);
  assert.equal(j('5-consultorio', '室'), false);
  assert.equal(j('5-consultorio', '诊室'), true);
  assert.equal(j('13-cometer', '罪'), false);
  assert.equal(j('13-cometer', '犯罪'), true);
  assert.equal(j('11-en-mi-vida', '没'), false);
});

test('西→中：写对一个再加一个错的，不算对；只有副词才放过“地”；记住的写法算对', () => {
  const r = judgeMeaning('想起，香蕉', { cn: '想起，使想起', type: 'tr.' });
  assert.deepEqual(r, { isCorrect: false, isFuzzy: true });
  assert.equal(judgeMeaning('草', { cn: '草地', type: 'm.' }).isCorrect, false);
  assert.equal(judgeMeaning('飞快', { cn: '飞快地', type: 'loc.adv.' }).isCorrect, true);
  assert.equal(judgeMeaning('目', { cn: '目的', type: 'm.' }).isCorrect, false);
  assert.equal(judgeMeaning('天空', { cn: '天', type: 'm.' }).isCorrect, false);
  assert.equal(judgeMeaning('天空', { cn: '天', type: 'm.' }, ['天空']).isCorrect, true);
});

test('西→中：拿别的词的释义乱答，不会比逐字比较放过更多', () => {
  let seed = 3;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let hit = 0;
  for (let i = 0; i < 50_000; i++) {
    const w = words[Math.floor(rand() * words.length)];
    const v = words[Math.floor(rand() * words.length)];
    if (w !== v && judgeMeaning(splitSenses(v.cn)[0], w).isCorrect) hit++;
  }
  assert.ok(hit < 40, `误判为对 ${hit} 次`);
});

const article = (r: WordV2, right: boolean): string | null => {
  if (/\s/.test(r.es)) return null;
  const m = r.pos.includes('m') || r.pos.includes('m.pl');
  const f = r.pos.includes('f') || r.pos.includes('f.pl');
  if (m === f || r.pos.some((p) => p === 'adj' || p === 'pp')) return null;
  const pl = r.pos.includes('m.pl') || r.pos.includes('f.pl');
  const fem = f === right;
  if (['ala', 'área', 'aula', 'arma', 'hambre', 'alma'].includes(r.es)) return right ? `el ${r.es}` : `los ${r.es}`;
  return `${pl ? (fem ? 'las' : 'los') : fem ? 'la' : 'el'} ${r.es}`;
};

test('中→西：照抄显示的写法、名词带对的冠词、形容词写阴性、分解写法的重音，算对', () => {
  all(run((w) => w.es, judgeSpanish));
  all(run((_w, r) => article(r, true), judgeSpanish));
  all(run((_w, r) => (r.pos.some((p) => p === 'adj' || p === 'pp') && /o$/.test(r.es) && !/\s/.test(r.es) ? `${r.es.slice(0, -1)}a` : null), judgeSpanish));
  all(run((w) => (w.acceptedEs[0].normalize('NFD') !== w.acceptedEs[0] ? w.acceptedEs[0].normalize('NFD') : null), judgeSpanish));
  all(run((w) => `${w.acceptedEs[0].toUpperCase()}. ,`, judgeSpanish));
});

test('中→西：冠词写错判错并给出对的；漏重音、ñ 写成 n 照旧判错', () => {
  const wrong = run((_w, r) => article(r, false), judgeSpanish);
  assert.equal(wrong.ok, 0, `放过了：${words.filter((w) => { const u = article(raw.get(w.entryId)!, false); return u && judgeSpanish(u, w).isCorrect; }).map((w) => w.es).join('、')}`);
  assert.deepEqual(judgeSpanish('el mano', { es: 'mano', type: 'f.', acceptedEs: ['mano'] }), { isCorrect: false, msg: '阴性：la mano' });
  assert.deepEqual(judgeSpanish('la aula', { es: 'aula', type: 'f.', acceptedEs: ['aula'] }), { isCorrect: false, msg: '阴性：el aula' });
  assert.equal(judgeSpanish('las gafas', { es: 'gafas', type: 'f.pl.', acceptedEs: ['gafas'] }).isCorrect, true);
  assert.equal(judgeSpanish('la gafas', { es: 'gafas', type: 'f.pl.', acceptedEs: ['gafas'] }).isCorrect, false);
  const strip = run((w) => { const a = w.acceptedEs[0]; const b = a.replace(/[áéíóú]/g, (c) => ({ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' })[c]!); return a === b ? null : b; }, judgeSpanish);
  assert.ok(strip.ok <= 2, `漏重音放过 ${strip.ok} 个`);
  assert.equal(judgeSpanish('nino', { es: 'niño', type: 'm.', acceptedEs: ['niño'] }).isCorrect, false);
});

test('中→西：写了别的词，题面的义项它都有，就提示近义词', () => {
  const near = (id: string, u: string) => nearSynonym(u, find(id), words)?.es ?? null;
  assert.equal(near('5-aguantar', 'soportar'), 'soportar');
  assert.equal(nearSynonym('mesa', { es: 'aguantar', cn: '忍受' }, words), null);
  assert.equal(nearSynonym('aguantar', { es: 'aguantar', cn: '忍受' }, words), null);
});
