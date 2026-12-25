import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DC_FULL, chunkSpeech, clipsOf, finalTtsRequest, normalizeFinalContent, type FinalContent, clipTooShort } from '../src/lib/final/model';
import { gradeDictado, tokenize } from '../src/lib/final/dictado';
import { gradeFinal, tyPending, withTyScore } from '../src/lib/final/grade';
import { parseTy } from '../src/lib/final/prompt';

const file = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../data/期末听力-6套.json'), 'utf8'));
const set4 = file.entries.find((e: { set: number }) => e.set === 4);
const c4: FinalContent = normalizeFinalContent(set4.content);
const REF = c4.dc.text;

test('期末听力导入文件：6 套，内容都能通过校验', () => {
  assert.equal(file.format, 'xiyu-bank');
  assert.equal(file.kind, 'final');
  assert.deepEqual(
    file.entries.map((e: { id: string }) => e.id),
    [1, 2, 3, 4, 5, 6].map((n) => `f:es3-${n}`),
  );
  for (const e of file.entries) {
    const c = normalizeFinalContent(e.content);
    assert.equal(c.mc.segments.length, 2);
    assert.equal(c.mc.qs.length, 10);
    assert.deepEqual(
      c.ty.map((t) => t.n),
      [63, 64, 65],
    );
    assert.ok(c.dc.chunks.length >= 10);
    // 每段录音都能生成合成请求
    for (const part of ['mc', 'ty', 'dc'] as const) for (const id of clipsOf(c, part)) assert.ok(finalTtsRequest(c, id).turns.length > 0, id);
    assert.equal(e.spare === true, e.set <= 3);
  }
  assert.equal(file.entries[0].content.dc.deduct?.para, 0.5, '第 1 套未分段扣 0.5');
});

test('期末听力导入文件：第 7–12 套，内容都能通过校验', () => {
  const f2 = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../data/期末听力-第7-12套.json'), 'utf8'));
  assert.equal(f2.format, 'xiyu-bank');
  assert.equal(f2.kind, 'final');
  assert.deepEqual(
    f2.entries.map((e: { id: string }) => e.id),
    [7, 8, 9, 10, 11, 12].map((n) => `f:es3-${n}`),
  );
  for (const e of f2.entries) {
    const c = normalizeFinalContent(e.content);
    assert.equal(c.mc.segments.length, 2);
    assert.equal(c.mc.qs.length, 10);
    assert.deepEqual(
      c.ty.map((t) => t.n),
      [63, 64, 65],
    );
    assert.ok(c.dc.chunks.length >= 10);
    for (const part of ['mc', 'ty', 'dc'] as const) for (const id of clipsOf(c, part)) assert.ok(finalTtsRequest(c, id).turns.length > 0, id);
    assert.notEqual(e.spare, true);
    assert.equal(e.level, e.set % 2 ? 2 : 3);
  }
});

test('校验：坏内容报出哪里不对', () => {
  const bad = structuredClone(set4.content);
  bad.mc.qs[0].answer = 5;
  assert.throws(() => normalizeFinalContent(bad), /第 1 题答案不对/);
  const bad2 = structuredClone(set4.content);
  bad2.mc.segments[1].turns[0].s = 'Nadie';
  assert.throws(() => normalizeFinalContent(bad2), /说话人不在名单里/);
});

test('合成请求：听译用中文，听写逐段带标点名称，双人对话用 S1 / S2', () => {
  const ty = finalTtsRequest(c4, 'ty-63');
  assert.equal(typeof ty.voice, 'string');
  assert.match(ty.turns[0].text, /总督/);
  assert.match(ty.turns[0].style || '', /Mandarin/);
  const two = finalTtsRequest(c4, 'a2');
  assert.deepEqual(Object.keys(two.voice as Record<string, string>).sort(), ['S1', 'S2']);
  assert.ok(two.turns.every((t) => t.speaker === 'S1' || t.speaker === 'S2'));
  assert.match(finalTtsRequest(c4, 'dc-3').turns[0].text, /durante treinta años… punto y seguido\./);
  assert.equal(chunkSpeech({ words: '', punct: 'dos puntos + abrir interrogación' }), 'dos puntos, abrir interrogación.');
  assert.match(finalTtsRequest(c4, DC_FULL).turns[0].text, /^Don Aurelio[\s\S]*por igual\.$/);
  assert.throws(() => finalTtsRequest(c4, 'nope'));
});

test('听写：和原文一样满分，空白 0 分', () => {
  assert.equal(gradeDictado(REF, REF).score, 10);
  assert.equal(gradeDictado(REF, '').score, 0);
  // 段落之间只换一行也算分段
  assert.equal(gradeDictado(REF, REF.replace(/\n\n/, '\n')).score, 10);
});

test('听写：拼写、重音、标点分开扣，汇总对得上', () => {
  const user = REF.replace('treinta', 'trenta')
    .replace('abría', 'abria')
    .replace('por el contrario,', 'por el contrario')
    .replace('Una tarde,', 'Una tarde')
    .replace('sencilla', 'sensilla')
    .replace('preguntó', 'pregunto')
    .replace('cómo', 'como');
  const r = gradeDictado(REF, user);
  const lost = Object.fromEntries(r.lost.map((x) => [x.kind, x]));
  assert.deepEqual(lost.spell, { kind: 'spell', n: 2, v: 1 });
  assert.deepEqual(lost.accent, { kind: 'accent', n: 3, v: 0.75 });
  assert.deepEqual(lost.punct, { kind: 'punct', n: 2, v: 0.5 });
  assert.equal(r.score, 7.75);
  const w = r.marks.find((m) => m.ref === 'treinta');
  assert.equal(w?.t, 'word');
  assert.equal(w?.user, 'trenta');
});

test('听写：漏词、多词、数字、大小写、分段', () => {
  const lose = (user: string, deduct = {}) => 10 - gradeDictado(REF, user, deduct).score;
  assert.equal(lose(REF.replace('fue portero de un', 'fue de un')), 0.5, '漏一个词');
  assert.equal(lose(REF.replace('fue portero', 'fue el portero')), 0.5, '多一个词');
  assert.equal(lose(REF.replace('treinta', '30')), 0.5, '数字写成阿拉伯数字');
  assert.equal(lose(REF.replace('Cuando llegaba', 'cuando llegaba')), 0.25, '句首小写');
  assert.equal(lose(REF.replace(/\n\n/, ' ')), 0.25, '没分段');
  assert.equal(lose(REF.replace(/\n\n/, ' '), { para: 0.5 }), 0.5, '本卷细则：没分段扣 0.5');
  assert.equal(lose(REF.replace('por el contrario,', 'por el contrario.')), 0.25, '标点写错一处只扣一次');
});

test('听写：数字整个算一处；写错的数按写错词扣；细则里的例外照办', () => {
  const score = (ref: string, user: string, rule = '') => 10 - gradeDictado(ref, user, {}, rule).score;
  assert.equal(score('Tenía cincuenta y seis años.', 'Tenía 56 años.'), 0.5);
  assert.equal(score('Había doscientas cincuenta personas.', 'Había 250 personas.'), 0.5);
  assert.equal(score('Doce amigos y una amiga.', '12 amigos y 1 amiga.'), 1, '两处');
  assert.equal(score('Llegó a las doce y cuarto.', 'Llegó a las 12:15.'), 0.5);
  assert.equal(score('Eran las cuatro y diez.', 'Eran las 4:10.'), 0.5);
  assert.equal(score('Tenía treinta años.', 'Tenía 13 años.'), 0.5, '数不对：只按写错一个词扣');
  assert.equal(score('Pagó ocho mil euros.', 'Pagó 8000 euros.', '写阿拉伯数字每处扣 0.25。'), 0.25);
  assert.equal(score('Pagó ocho mil euros.', 'Pagó 8000 euros.', '写成阿拉伯数字每处按拼写扣 0.5。'), 0.5);
  assert.equal(score('El rey se rio mucho.', 'El rey se rió mucho.'), 0.25);
  assert.equal(score('El rey se rio mucho.', 'El rey se rió mucho.', 'se rio 按现行正字法不加重音，写成 rió 不扣分。'), 0);
  const m = gradeDictado('Tenía cincuenta y seis años.', 'Tenía 56 años.').marks.find((x) => x.user === '56');
  assert.deepEqual([m?.t, m?.ref], ['word', 'cincuenta y seis']);
});

test('听写：同一个词的同一种错误只扣一次', () => {
  const ref = 'Él había llegado. Ella había salido. Nadie había visto nada.';
  const user = 'Él habia llegado. Ella habia salido. Nadie habia visto nada.';
  assert.equal(gradeDictado(ref, user).score, 9.75);
  const spell = gradeDictado('Pocos minutos después, pocos minutos antes.', 'Pocos minuttos después, pocos minuttos antes.');
  assert.equal(spell.score, 9.5);
  assert.equal(spell.marks.filter((m) => m.t === 'word').length, 2, '两处都标出来');
});

test('听写：引号、省略号的写法不算错', () => {
  assert.equal(gradeDictado('Dijo: «Vuelvo pronto»… y se fue.', 'Dijo: "Vuelvo pronto"... y se fue.').score, 10);
  assert.deepEqual(
    tokenize('¿Qué?\n\nNo.').map((t) => t.s),
    ['¿', 'Qué', '?', '¶', 'No', '.'],
  );
});

test('判分：各部分合计；听译空着 0 分，写了的等批改', () => {
  const answers = { mc: Object.fromEntries(c4.mc.qs.map((q, i) => [i, i === 7 ? (q.answer + 1) % 3 : q.answer])), ty: { 63: 'En cuanto el gobernador supo…', 64: 'Noé soltó otra paloma' }, dc: REF };
  const r = gradeFinal({ entryId: 'f:es3-4', set: 4, mode: 'exam', parts: ['mc', 'ty', 'dc'], content: c4, answers });
  assert.equal(r.max, 26);
  assert.equal(r.mc?.right, 9);
  assert.equal(r.dc?.res.score, 10);
  assert.equal(tyPending(r.ty), 2);
  assert.equal(r.ty?.find((t) => t.n === 65)?.score, 0);
  assert.equal(r.score, 19);
  const r2 = withTyScore(withTyScore(r, 63, 2, 'ai', '两个要点都对'), 64, 1, 'self');
  assert.equal(r2.score, 22);
  assert.equal(tyPending(r2.ty), 0);
  const only = gradeFinal({ entryId: 'f:es3-4', set: 4, mode: 'practice', parts: ['dc'], content: c4, answers });
  assert.equal(only.max, 10);
  assert.equal(only.mc, undefined);
});

test('听译批改结果：分数限制在 0–2，按 0.25 取整', () => {
  assert.deepEqual(parseTy({ score: 2, comment: ' 好 ' }), { score: 2, comment: '好' });
  assert.deepEqual(parseTy({ score: '1/2' }), { score: 1, comment: '' });
  assert.equal(parseTy({ score: 60 }), null, '用了百分制：重新批，不能当满分');
  assert.deepEqual(parseTy({ score: 1.3 }), { score: 1.25, comment: '' });
  assert.equal(parseTy({ comment: 'x' }), null);
});

test('录音过短算失败：按字数估下限', () => {
  const req = { voice: 'Kore', turns: [{ text: Array(60).fill('palabra').join(' ') }] };
  assert.equal(clipTooShort(req, 3), true);
  assert.equal(clipTooShort(req, 10), false);
  assert.equal(clipTooShort({ voice: 'Kore', turns: [{ text: 'Hola' }] }, 0.3), true);
  assert.equal(clipTooShort({ voice: 'Kore', turns: [{ text: 'Hola' }] }, 0.8), false);
});
