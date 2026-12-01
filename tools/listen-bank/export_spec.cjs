const ts = require('/opt/node22/lib/node_modules/typescript');
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const m = { exports: {} };
new Function('module', 'exports', 'require', js)(m, m.exports, require);
const { TASKS, VARIETY_HINT, VARIETY_LABEL } = m.exports;
fs.writeFileSync(process.argv[3], JSON.stringify({ TASKS, VARIETY_HINT, VARIETY_LABEL }, null, 1));
