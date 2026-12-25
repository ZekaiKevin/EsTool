// 从软件导出阅读各部分规格 → spec.json（build.py 自动调用）
// 用法：node export_spec.cjs <项目目录> <输出文件>
const fs = require('fs');
const [project, out] = process.argv.slice(2);
const load = require('../ts-load.cjs')(project);
const { PAPERS } = load('read/model');
fs.writeFileSync(out, JSON.stringify({ PAPERS }, null, 1));
