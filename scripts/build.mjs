// 构建：esbuild 打包 TS/React → Tailwind v4 生成 CSS → 全部内联成一个可离线双击打开的 HTML。
//   node scripts/build.mjs           生产构建 → dist/index.html
//   node scripts/build.mjs --watch   改动源码自动重建（开发用，浏览器里刷新即可）
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { compile } from 'tailwindcss';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const watch = process.argv.includes('--watch');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));

/** 从源码里的字符串字面量中收集类名候选（足够覆盖 className="..." 与模板字符串）。 */
const collectCandidates = () => {
  const set = new Set();
  for (const file of walk(path.join(root, 'src'))) {
    if (!/\.(tsx?|html)$/.test(file) || file.includes(`${path.sep}data${path.sep}`)) continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
      for (const token of (m[1] ?? m[2] ?? m[3] ?? '').split(/[\s]+/)) {
        const t = token.replace(/^\$\{.*\}$/, '');
        if (t && t.length < 120) set.add(t);
      }
    }
  }
  return [...set];
};

const buildCss = async () => {
  const entry = path.join(root, 'src/styles/app.css');
  const input = fs.readFileSync(entry, 'utf8');
  const compiler = await compile(input, {
    base: path.dirname(entry),
    async loadStylesheet(id, base) {
      let file;
      if (id === 'tailwindcss') file = require.resolve('tailwindcss/index.css');
      else if (id.startsWith('tailwindcss/')) file = require.resolve(id.endsWith('.css') ? id : `${id}.css`);
      else file = path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: fs.readFileSync(file, 'utf8') };
    },
  });
  const css = compiler.build(collectCandidates());
  const min = await esbuild.transform(css, { loader: 'css', minify: !watch });
  return min.code;
};

const buildJs = async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/main.tsx')],
    bundle: true,
    write: false,
    format: 'iife',
    target: ['chrome100', 'safari15.4', 'firefox100'],
    jsx: 'automatic',
    minify: !watch,
    sourcemap: watch ? 'inline' : false,
    legalComments: 'none',
    define: {
      'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production'),
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    logLevel: 'warning',
  });
  return result.outputFiles[0].text;
};

const html = (css, js) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>西语助手</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#2A44C9"/><text x="32" y="45" font-family="Helvetica,Arial,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="#fff">ñ</text></svg>')}">
<script>
// 首屏主题预置，避免闪白
(function(){try{var t=localStorage.getItem('xiyu_theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';}catch(e){}})();
</script>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<noscript>请在浏览器中启用 JavaScript。</noscript>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>
`;

const run = async () => {
  const t0 = performance.now();
  const [css, js] = await Promise.all([buildCss(), buildJs()]);
  fs.mkdirSync(dist, { recursive: true });
  // 只输出 index.html（中文文件名在有的解压工具里会变乱码）；先清掉旧的 .html
  for (const f of fs.readdirSync(dist)) if (f.endsWith('.html')) fs.rmSync(path.join(dist, f));
  const out = html(css, js);
  fs.writeFileSync(path.join(dist, 'index.html'), out);
  const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
  console.log(`✓ 构建完成 ${(performance.now() - t0).toFixed(0)}ms · JS ${kb(js.length)} · CSS ${kb(css.length)} · 合计 ${kb(Buffer.byteLength(out))}`);
};

await run();

if (watch) {
  console.log('监听 src/ 的改动…');
  let timer = null;
  fs.watch(path.join(root, 'src'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => run().catch((e) => console.error(e.message)), 120);
  });
}
