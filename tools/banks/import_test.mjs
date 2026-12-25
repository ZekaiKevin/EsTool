// 真实页面：导入阅读 / 翻译题库 → 刷新仍在 → 从题库开一套阅读、一组翻译（不应调用出题接口）
// 用法：node tools/banks/import_test.mjs <dist/index.html> <截图目录> <导入文件…>
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const pw = ['playwright', '/opt/node22/lib/node_modules/playwright', '/opt/npm-tools/node_modules/playwright'].map((p) => { try { return require(p); } catch { return null; } }).find(Boolean);
const { chromium } = pw;
const [html, shotDir, ...files] = process.argv.slice(2);
const url = 'file://' + path.resolve(html) + '?e2e';
fs.mkdirSync(shotDir, { recursive: true });
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
let calls = 0;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.route('https://mock.test/**', (route) => {
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  calls++;
  return route.fulfill({ status: 500, headers: cors, body: 'no generation expected' });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url);
await page.waitForFunction(() => window.__xiyu?.bank);
await page.evaluate(() => window.__xiyu.store.updateSettings({ ai: { baseUrl: 'https://mock.test/v1', protocol: 'openai', model: 'mock-model', apiKey: 'sk-test', rememberKey: false } }));

const want = {};
const snippets = { read: [], trans: [] }; // 用来确认页面上显示的是导入的内容
for (const f of files) {
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const e of data.entries) {
    want[e.kind] = (want[e.kind] || 0) + 1;
    if (e.kind === 'read' && e.paper === 'EEE4') snippets.read.push(e.content.texts[0].body.replace(/⟦[^⟧]*⟧/g, ' ').split(/\s+/).slice(0, 6).join(' '));
    if (e.kind === 'trans' && e.s.dir === 'zh-es' && e.s.level === 4) snippets.trans.push(e.s.src);
  }
  await page.goto(`${url}#/library`);
  await page.waitForSelector('#bank-section');
  await page.locator('[data-testid=import-file]').setInputFiles({ name: path.basename(f), mimeType: 'application/json', buffer: fs.readFileSync(f) });
  await page.waitForTimeout(800);
}
const count = () => page.evaluate(() => { const n = {}; for (const e of window.__xiyu.bank.entries.values()) n[e.kind] = (n[e.kind] || 0) + 1; return n; });
const got = await count();
console.log('imported', JSON.stringify(got), 'expected', JSON.stringify(want));
for (const k of Object.keys(want)) assert(got[k] === want[k], `count ${k}`);
await page.reload();
await page.waitForFunction((n) => window.__xiyu?.bank?.entries?.size === n, Object.values(want).reduce((a, b) => a + b, 0), { timeout: 15000 });
console.log('reload ok');

if (want.read) {
  await page.goto(`${url}#/read`);
  for (const name of [/^DELE A2/, /^DELE B1/, /^专四/, /^专八/]) {
    await page.getByRole('radio', { name }).first().click();
    await page.getByRole('radio', { name: '从题库挑' }).click();
    console.log('read', String(name), '→', (await page.locator('[data-testid=source-line]').innerText()).replace(/\s+/g, ' '));
  }
  await page.getByRole('radio', { name: /^专四/ }).first().click();
  await page.screenshot({ path: `${shotDir}/read-start.png` });
  await page.getByRole('button', { name: /^开始/ }).first().click();
  await page.waitForSelector('text=全部就绪', { timeout: 20000 });
  await page.getByRole('button', { name: '开始作答' }).first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shotDir}/read-exam.png`, fullPage: false });
  const body = await page.locator('main').innerText();
  const flat = body.replace(/\s+/g, ' ');
  assert(snippets.read.some((x) => flat.includes(x)), 'reading text should come from the imported bank');
  console.log('read exam ok; generation calls', calls);
  assert(calls === 0, 'reading should not call AI');
}
if (want.trans) {
  await page.goto(`${url}#/translate`);
  await page.getByRole('radio', { name: '中译西' }).click();
  await page.getByRole('radio', { name: '专四' }).click();
  await page.getByRole('radio', { name: '从题库挑' }).click();
  console.log('trans →', (await page.locator('[data-testid=source-line]').innerText()).replace(/\s+/g, ' '));
  await page.screenshot({ path: `${shotDir}/trans-start.png` });
  await page.getByRole('button', { name: /^开始/ }).first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shotDir}/trans-quiz.png` });
  const body = await page.locator('main').innerText();
  assert(snippets.trans.some((x) => body.includes(x)), 'translation sentence should come from the imported bank');
  console.log('trans quiz ok; generation calls', calls);
  assert(calls === 0, 'translation should not call AI');
}
console.log('page errors:', errors.length ? errors : 'none');
assert(!errors.length, 'page errors');
await browser.close();
