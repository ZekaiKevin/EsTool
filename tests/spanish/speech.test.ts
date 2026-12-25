import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSpanishVoice, rankSpanishVoices, speechText, type VoiceLike } from '../../src/lib/spanish/speech';

test('speechText 去掉词条注释', () => {
  const cases: [string, string][] = [
    ['producir(se)', 'producir'],
    ['ocurrírsele (a uno una cosa)', 'ocurrírsele'],
    ['consistir (en)', 'consistir en'],
    ['Ilíada (La)', 'La Ilíada'],
    ['tratar de + inf.', 'tratar de'],
    ['etcétera (etc.)', 'etcétera'],
    ['ONU (Organización de las Naciones Unidas)', 'ONU'],
    ['en lugar de (en vez de)', 'en lugar de'],
    ['jefe, jefa', 'jefe, jefa'],
    ['ida / vuelta', 'ida, vuelta'],
    ['¿Qué tal?', '¿Qué tal?'],
    ['de prisa', 'de prisa'],
  ];
  for (const [raw, want] of cases) assert.equal(speechText(raw), want, raw);
});

const v = (name: string, lang: string, localService = true): VoiceLike => ({ name, lang, voiceURI: name, localService });

test('西语声音：本地优先、西班牙优先，英语声音永远不选', () => {
  const list = [v('Samantha', 'en-US'), v('Google español', 'es-ES', false), v('Paulina', 'es-MX'), v('Mónica', 'es-ES'), v('Juan', 'es_MX')];
  assert.deepEqual(
    rankSpanishVoices(list).map((x) => x.name),
    ['Mónica', 'Juan', 'Paulina', 'Google español'],
  );
  assert.equal(pickSpanishVoice(list)?.name, 'Mónica');
  assert.equal(pickSpanishVoice(list, 'Google español')?.name, 'Google español');
  assert.equal(pickSpanishVoice(list, 'Samantha')?.name, 'Mónica');
  assert.equal(pickSpanishVoice([v('Samantha', 'en-US'), v('Daniel', 'en-GB')]), null);
});
