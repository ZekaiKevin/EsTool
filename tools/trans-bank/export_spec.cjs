// 从软件导出翻译考点和长度要求 → spec.json（build.py 自动调用）
// 用法：node export_spec.cjs <项目目录> <输出文件>
const fs = require('fs');
const [project, out] = process.argv.slice(2);
const load = require('../ts-load.cjs')(project);
const { TOPICS } = load('translate/model');
const { buildGenPrompt } = load('translate/prompt');
// 长度从出题提示词里读（zhLen / esLen 没有导出）
const len = (dir, level) => {
  const m = /每句 (\d+)–(\d+) 个/.exec(buildGenPrompt({ dir, level, n: 1, topics: [] }));
  return [Number(m[1]), Number(m[2])];
};
const LEN = {};
for (const dir of ['zh-es', 'es-zh']) for (const level of [4, 8]) LEN[`${dir}:${level}`] = len(dir, level);
fs.writeFileSync(out, JSON.stringify({ TOPICS, LEN }, null, 1));
