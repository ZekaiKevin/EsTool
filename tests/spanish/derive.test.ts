// 推导出来的变位：抽查容易推错的动词；词库文件里写了副动词 / 过去分词的以文件为准
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALT_SEP, buildRegularForms, deriveFutureImperfect, deriveGerund, deriveParticiple, diagnoseVerbAnswer, findOrBuildVerbObject, parseVerbData, withDerivedTenses, type VerbObj } from '../../src/lib/spanish/verbs';
import { convertLegacy, readLibraryV2, toVerbs } from '../../src/lib/spanish/library';
import { exportLibraryFile } from '../../src/lib/spanish/libraryFile';
import { BUILTIN_LIBRARY } from '../../src/lib/db/store';
import { makeVerbQ } from '../../src/features/verb/build';
import { TENSES } from '../../src/lib/spanish/verbs';

const verbs = toVerbs(BUILTIN_LIBRARY.data);
const find = (v: string) => verbs.find((x) => x.verb === v)!;

test('副动词：跟着简单过去时第三人称变音', () => {
  // [原形, 简单过去时第三人称单数, 副动词]
  for (const [inf, third, want] of [
    ['convertir', 'convirtió', 'convirtiendo'], ['sugerir', 'sugirió', 'sugiriendo'], ['distinguir', 'distinguió', 'distinguiendo'], ['hervir', 'hirvió', 'hirviendo'],
    ['leer', 'leyó', 'leyendo'], ['construir', 'construyó', 'construyendo'], ['reñir', 'riñó', 'riñendo'], ['bullir', 'bulló', 'bullendo'],
    ['decir', 'dijo', 'diciendo'], ['venir', 'vino', 'viniendo'], ['poder', 'pudo', 'pudiendo'], ['traer', 'trajo', 'trayendo'], ['ir', 'fue', 'yendo'], ['ver', 'vio', 'viendo'],
    ['reír', 'rio', 'riendo'], ['hablar', 'habló', 'hablando'], ['divertirse', 'se divirtió', 'divirtiéndose'], ['caerse', 'se cayó', 'cayéndose'],
  ]) assert.deepEqual(deriveGerund(inf, ['', '', third, '', '', '']), [want], inf);
  assert.deepEqual(deriveGerund('llover', ['llovió']), ['lloviendo']);
  assert.deepEqual(deriveGerund('pedir'), ['pidiendo']);
  // 词库里没有简单过去时的，只看原形
  for (const [inf, want] of [
    ['distinguir', 'distinguiendo'], ['extinguir', 'extinguiendo'], ['delinquir', 'delinquiendo'], ['argüir', 'arguyendo'], ['huir', 'huyendo'], ['construir', 'construyendo'], ['caer', 'cayendo'],
    ['reñir', 'riñendo'], ['teñir', 'tiñendo'], ['gruñir', 'gruñendo'], ['bullir', 'bullendo'], ['tañer', 'tañendo'],
    ['convertir', 'convirtiendo'], ['sugerir', 'sugiriendo'], ['hervir', 'hirviendo'], ['arrepentirse', 'arrepintiéndose'], ['vestir', 'vistiendo'], ['seguir', 'siguiendo'], ['elegir', 'eligiendo'], ['concebir', 'concibiendo'],
    ['agredir', 'agrediendo'], ['sumergir', 'sumergiendo'], ['recibir', 'recibiendo'], ['admitir', 'admitiendo'], ['dormir', 'durmiendo'], ['leer', 'leyendo'], ['oír', 'oyendo'], ['sonreír', 'sonriendo'],
  ]) assert.deepEqual(deriveGerund(inf), [want], inf);
});

test('过去分词：复合动词跟着词根走，两种写法都对的都给', () => {
  for (const [inf, want] of [
    ['inscribir', 'inscrito'], ['suscribir', 'suscrito'], ['describir', 'descrito'], ['escribir', 'escrito'], ['satisfacer', 'satisfecho'], ['deshacer', 'deshecho'],
    ['devolver', 'devuelto'], ['resolver', 'resuelto'], ['componer', 'compuesto'], ['contradecir', 'contradicho'], ['bendecir', 'bendecido'], ['maldecir', 'maldecido'],
    ['corromper', 'corrompido'], ['romper', 'roto'], ['pudrir', 'podrido'], ['prever', 'previsto'], ['atrever', 'atrevido'], ['leer', 'leído'], ['construir', 'construido'],
    ['imprimir', 'impreso / imprimido'], ['proveer', 'provisto / proveído'],
  ]) assert.deepEqual(deriveParticiple(inf), [want], inf);
});

test('将来时：satisfacer 跟着 hacer', () => {
  assert.equal(deriveFutureImperfect('satisfacer', ['x', 'x', 'x', 'x', 'x', 'x'])[0], 'satisfaré');
});

test('过去分词两种写法：复合时态写哪种都对', () => {
  const v = withDerivedTenses({ ...find('viajar'), verb: 'imprimir', indicative: ['imprimo', 'imprimes', 'imprime', 'imprimimos', 'imprimís', 'imprimen'], participle: deriveParticiple('imprimir'), perfect: undefined, subjPluperfect: undefined } as VerbObj);
  assert.equal(v.perfect![0], ['he impreso', 'he imprimido'].join(ALT_SEP));
  const q = { correct: v.perfect![0], typeId: 'perfect' as const, pIndex: 0, verbObj: v };
  for (const u of ['he impreso', 'he imprimido', 'he impreso / he imprimido']) assert.equal(diagnoseVerbAnswer(u, q).isCorrect, true, u);
  assert.equal(diagnoseVerbAnswer('he impreso, he impresado', q).isCorrect, false);
});

test('词库文件写了副动词、过去分词就用文件里的：旧格式第 9、10 列，新格式 gerund / participle', () => {
  const line = 'convertir | 使转变 | convierto, conviertes, convierte, convertimos, convertís, convierten | convierte, convierta, convirtamos, convertid, conviertan | convierta, conviertas, convierta, convirtamos, convirtáis, conviertan | convertí, convertiste, convirtió, convertimos, convertisteis, convirtieron | convertía, convertías, convertía, convertíamos, convertíais, convertían | convertiré, convertirás, convertirá, convertiremos, convertiréis, convertirán';
  assert.deepEqual(parseVerbData(line)[0].gerund, ['convirtiendo']);
  const lib = convertLegacy('', `${line} | (原表) | converso, convertido`, '旧').library;
  assert.equal(lib.verbs.convertir.participle, 'converso / convertido');
  assert.deepEqual(toVerbs(lib)[0].participle, ['converso / convertido']);
  // 导出再读回来还在
  const again = readLibraryV2(JSON.parse(exportLibraryFile({ name: '旧', data: { ...lib, verbs: { convertir: { ...lib.verbs.convertir, gerund: 'convirtiendo' } } } }))).data;
  assert.equal(again.verbs.convertir.gerund, 'convirtiendo');
  assert.equal(again.verbs.convertir.participle, 'converso / convertido');
});

test('单词页的变位：先找自己那条，没有的只给现在时', () => {
  assert.equal(findOrBuildVerbObject('fijarse', '注视', '', [verbs])!.indicative[0], 'me fijo');
  assert.equal(findOrBuildVerbObject('abrazar(se)', '拥抱', '', [verbs])!.verb, 'abrazar');
  assert.equal(findOrBuildVerbObject('contar', '数', '', [verbs])!.subjunctive[0], 'cuente');
  const noted = findOrBuildVerbObject('acostarse', '躺下', 'me acuesto, te acuestas, se acuesta, nos acostamos, os acostáis, se acuestan', [verbs])!;
  assert.deepEqual([noted.derived, noted.indicative[0], noted.subjunctive.length], ['note', 'me acuesto', 0]);
  assert.equal(findOrBuildVerbObject('zurcir', '缝补', '', [verbs])!.derived, 'rule');
});

test('诊断：写成别的形式、按规则变错、漏代词、少重音，都说得出来', () => {
  const d = (verb: string, typeId: keyof VerbObj & (typeof TENSES)[number]['id'], pIndex: number, user: string) => {
    const v = find(verb);
    return diagnoseVerbAnswer(user, { correct: (v[typeId] as string[])[pIndex], typeId, pIndex, verbObj: v });
  };
  assert.deepEqual(d('viajar', 'preterite', 2, 'viajo'), { isCorrect: false, isFuzzy: true, kind: 'accent', msg: '写成了陈述式现在时 Yo 的形式' });
  assert.equal(d('hacer', 'preterite', 0, 'hací').kind, 'regular');
  assert.equal(d('hacer', 'participle', 0, 'hacido').kind, 'regular');
  assert.equal(d('hacer', 'perfect', 0, 'he hacido').kind, 'regular');
  assert.equal(d('despertarse', 'indicative', 0, 'despierto').msg, '漏了代词 me');
  assert.equal(d('acudir', 'preterite', 0, 'acude').kind, 'tense');
  assert.equal(d('viajar', 'subjImperfect', 0, 'viajara / viajase').isCorrect, true);
  assert.equal(d('viajar', 'subjImperfect', 0, 'viajara, viajaste').isCorrect, false);
});

test('ocurrirse 的否定命令式：人称和答案对得上', () => {
  const t = TENSES.find((x) => x.id === 'imperativeNeg')!;
  const q = makeVerbQ(find('ocurrirse'), 'default', t, 0);
  assert.equal(q.pronoun, 'A ti');
  assert.equal(q.correct, 'no se te ocurra');
});

test('规则变位表本身没有动', () => {
  assert.deepEqual(buildRegularForms('comer', 'preterite'), ['comí', 'comiste', 'comió', 'comimos', 'comisteis', 'comieron']);
});
