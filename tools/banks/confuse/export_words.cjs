// 用软件自己的解析函数导出词表：builtin = 自带词库；否则是旧版 data.js 文件（只读取 VocabRawData 文本，不执行文件）
// 用法：node export_words.cjs <项目目录> <builtin | data.js 路径> <输出.json>
const fs = require('fs');
const [project, source, out] = process.argv.slice(2);
const load = require('../ts-load.cjs')(project);
let vocab;
if (source === 'builtin') {
  const { toVocab } = load('spanish/library');
  vocab = toVocab(JSON.parse(fs.readFileSync(require('path').join(project, 'src/data/textbook3.json'), 'utf8')));
} else {
  const text = fs.readFileSync(source, 'utf8');
  const m = /VocabRawData\s*=\s*`([\s\S]*?)`/.exec(text);
  if (!m) throw new Error('没找到 VocabRawData');
  const vm = /VerbRawData\s*=\s*`([\s\S]*?)`/.exec(text);
  const lib = load('spanish/library');
  // 和软件导入词库走同一条路：convertLegacy → toVocab
  vocab = lib.toVocab(lib.convertLegacy(m[1].replace(/\r\n/g, '\n'), vm ? vm[1].replace(/\r\n/g, '\n') : '', 'x').library);
}
const words = Object.values(vocab).flat().map((w) => ({ id: w.entryId, es: w.es, cn: w.cn, type: w.type, lesson: w.lesson }));
fs.writeFileSync(out, JSON.stringify(words));
console.log(source, words.length, 'words', new Set(words.map((w) => w.id)).size, 'ids');
