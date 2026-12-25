import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacy } from '../../src/lib/db/migrate';
import { TEXTBOOK3_VOCAB } from '../../tools/library/textbook3';
import { BUILTIN_LIBRARY } from '../../src/lib/db/store';
import { parseVocabData } from '../../src/lib/spanish/vocab';
import type { Library, VocabCardMeta, VerbCardMeta } from '../../src/lib/db/types';

const builtin: Library = BUILTIN_LIBRARY;
const words = Object.values(parseVocabData(TEXTBOOK3_VOCAB)).flat();
const despertarse = words.find((w) => w.es === 'despertarse')!;

const legacy = {
  // v3 结构：{ version, items }，key = 词库::entryId
  vocab_mistakes_v3: {
    version: 3,
    updatedAt: 1,
    items: { [`default::${despertarse.entryId}`]: { count: 3, lastWrong: 1700000000000, es: 'despertarse' } },
  },
  // 更早的按词库分 key、按西语词头记录的格式
  vocab_mistakes_default: { vestirse: 2, examen: { count: 1, lastWrong: 1690000000000 } },
  verb_mistakes_v3: { 'default::advertir::subjunctive::3': { count: 2, lastWrong: 1700000001000 } },
  verb_mistakes_default: { pensar_indicative: 1 },
  'ai_mistakes_介词辨析': [
    { id: 'fill::Se casó ___ un ingeniero.', q: { type: 'fill', topic: '介词辨析', text: 'Se casó ___ un ingeniero.', answer: 'con', hint: '', expl: '', trans: '' }, count: 2, lastWrong: 5, lastInput: 'en' },
  ],
  'ai_mistakes_时态辨析': [
    { q: { type: 'choice', topic: '时态辨析', text: 'Es posible que ___ a nevar.', options: ['empieza', 'empiece', 'empezará', 'empezaría'], answer: 'empiece' }, count: 1, lastWrong: 6 },
    { q: { type: 'fill', text: '坏数据，没有空格', answer: 'x' } },
  ],
  libraries_v3: [{ id: 'lib_1', name: '我的词库', vocab: 'LECCIÓN 1\nhola,你好,interj.,', verb: '', createdAt: 5 }, { id: 'default', name: 'x', vocab: '', verb: '' }],
  current_library_id_v3: 'lib_1',
  app_theme: 'light',
  app_sound: false,
  app_auto_speak: 'true',
  ai_model: 'custom',
  ai_custom_model_name: 'deepseek-chat',
  ai_persist_api_key: 'false',
  ai_api_configs: { custom: { apiKey: 'sk-test', baseUrl: 'https://relay.example/v1', protocol: 'messages_fast', customModelName: 'deepseek-chat' } },
  ai_topic_configs: { 介词辨析: { enabled: true, count: 4, type: 'fill' }, 时态辨析: { enabled: false, count: 2, type: 'mixed' } },
};

test('旧版单词错题（v3 与更早格式）都能对回具体词条', () => {
  const r = migrateLegacy(legacy, builtin, [], 1800000000000);
  const vocab = r.cards.filter((c) => c.kind === 'vocab');
  const es = vocab.map((c) => (c.meta as VocabCardMeta).es).sort();
  assert.deepEqual(es, ['despertarse', 'examen', 'vestirse']);
  const d = vocab.find((c) => (c.meta as VocabCardMeta).es === 'despertarse')!;
  assert.equal(d.wrong, 3);
  assert.equal(d.id, 'v::default::1-despertarse', '旧编号对到内置词库的新 id');
  assert.equal(d.srs.due, 1800000000000, '旧错题今天就要复习');
});

test('旧版变位错题（精确 key 与 动词_时态 旧 key）都能迁移', () => {
  const r = migrateLegacy(legacy, builtin, [], 1);
  const verbs = r.cards.filter((c) => c.kind === 'verb').map((c) => c.meta as VerbCardMeta);
  assert.deepEqual(verbs.map((m) => `${m.verb}/${m.typeId}/${m.pIndex}`).sort(), ['advertir/subjunctive/3', 'pensar/indicative/0']);
});

test('AI 错题：旧考点名归并、坏数据丢弃', () => {
  const r = migrateLegacy(legacy, builtin, [], 1);
  assert.equal(r.aiMistakes.length, 2);
  const prep = r.aiMistakes.find((m) => m.q.answer === 'con')!;
  assert.equal(prep.topic, '介词冠词填空');
  assert.equal(prep.count, 2);
  const choice = r.aiMistakes.find((m) => m.q.type === 'choice')!;
  assert.equal(choice.q.answer, 'empiece');
  assert.equal(choice.q.options!.length, 4);
});

test('词库、当前词库、界面设置与 AI 配置', () => {
  const r = migrateLegacy(legacy, builtin, [], 1);
  assert.deepEqual(r.libraries.map((l) => l.id), ['lib_1']);
  assert.equal(r.settings.currentLibraryId, 'lib_1');
  assert.equal(r.settings.theme, 'light');
  assert.equal(r.settings.sound, false);
  assert.equal(r.settings.autoSpeak, true);
  assert.equal(r.settings.ai!.protocol, 'anthropic');
  assert.equal(r.settings.ai!.model, 'deepseek-chat');
  assert.equal(r.settings.ai!.apiKey, '', '没勾选“记住 Key”时不写入长期存储');
  assert.equal(r.sessionApiKey, 'sk-test');
  assert.equal(r.settings.grammar!.topicConfigs!['介词冠词填空'].count, 4);
  assert.equal(r.settings.grammar!.topicConfigs!['时态辨析'].enabled, false);
});

test('旧版错题存档 JSON（mistakeStorage）同样可迁移', () => {
  const r = migrateLegacy({ vocab_mistakes_v3: legacy.vocab_mistakes_v3 }, builtin, [], 1);
  assert.equal(r.stats.vocabMistakes, 1);
});
