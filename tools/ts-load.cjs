// 工具脚本共用：把软件的 src/lib 转成 CommonJS 放到临时目录，按路径 require（拿软件自己的解析、校验函数）。
// 用法：const load = require('../ts-load.cjs')(项目目录); const { normalizeRead } = load('read/parse');
const fs = require('fs');
const os = require('os');
const path = require('path');

const findTs = (project) => {
  const tries = [project, process.cwd(), '/opt/node22/lib/node_modules', '/opt/npm-tools/node_modules', '/usr/local/lib/node_modules', '/usr/lib/node_modules'];
  for (const p of tries) {
    try {
      return require(require.resolve('typescript', { paths: [p] }));
    } catch {}
  }
  throw new Error('找不到 typescript：在项目里 npm install，或全局安装 typescript');
};

module.exports = (project) => {
  const ts = findTs(project);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'xiyu-cjs-'));
  const walk = (dir, to) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p, path.join(to, f.name));
      else if (/\.ts$/.test(f.name)) {
        fs.mkdirSync(to, { recursive: true });
        const js = ts.transpileModule(fs.readFileSync(p, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
        fs.writeFileSync(path.join(to, f.name.replace(/\.ts$/, '.js')), js);
      }
    }
  };
  walk(path.join(project, 'src/lib'), out);
  process.on('exit', () => fs.rmSync(out, { recursive: true, force: true }));
  return (mod) => require(path.join(out, mod));
};
