// 从旧格式的内置词库（src/data/textbook3.ts）生成 v2 JSON 和旧编号对照表。只在内置词库要重做时跑一次：
//   node --import tsx tools/library/build-builtin-library.ts
import { writeFileSync } from 'node:fs';
import { TEXTBOOK3_VERBS, TEXTBOOK3_VOCAB } from '../../src/data/textbook3';
import { fromLegacy } from '../../src/lib/spanish/libraryV2';

const r = fromLegacy(TEXTBOOK3_VOCAB, TEXTBOOK3_VERBS, { name: '默认词库（第二册）' });
writeFileSync(new URL('../../src/data/textbook3.json', import.meta.url), JSON.stringify(r.library));
writeFileSync(new URL('../../src/data/textbook3.legacy.json', import.meta.url), JSON.stringify(r.legacyIds));
console.log(r.library.lessons.reduce((n, l) => n + l.words.length, 0), '词', Object.keys(r.library.verbs).length, '动词', Object.keys(r.legacyIds).length, '旧编号');
console.log(r.issues.filter((i) => !i.level).map((i) => `${i.kind} L${i.lesson} ${i.raw.slice(0, 50)} → ${i.note}`).join('\n'));
