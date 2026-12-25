// 把旧词库（window.VocabRawData / VerbRawData 的 .js）转成新格式 JSON，并列出需要确认的地方。
//   node --import tsx tools/library/convert-library.ts 输入.js 输出目录 名称
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { parseLibraryFile } from '../../src/lib/spanish/libraryFile';

const [input, outDir, name] = process.argv.slice(2);
const r = parseLibraryFile(readFileSync(input, 'utf8'), path.basename(input));
r.data.name = name || r.name;
const base = path.join(outDir, r.data.name);
mkdirSync(outDir, { recursive: true });
writeFileSync(`${base}.json`, JSON.stringify(r.data, null, 1));
writeFileSync(`${base}.issues.json`, JSON.stringify(r.issues, null, 1));
const by: Record<string, number> = {};
for (const i of r.issues) by[`${i.kind}${i.level ? '·info' : ''}`] = (by[`${i.kind}${i.level ? '·info' : ''}`] || 0) + 1;
console.log(JSON.stringify({ name: r.data.name, words: r.data.lessons.reduce((n, l) => n + l.words.length, 0), verbs: Object.keys(r.data.verbs).length, issues: by }));
