// 真实页面：导入听力题库 → 刷新仍在 → 从题库开 B1 整套（不调出题，只调语音）
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const [html, bankFile, shotDir] = process.argv.slice(2);
const url = 'file://' + html + '?e2e';
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const wav = (sec) => {
  const n = Math.round(24000 * sec) * 2; const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n, 40); return b;
};
let gen = 0; const tts = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.route('https://mock.test/**', async (route) => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (req.url().includes(':generateContent')) {
    const body = JSON.parse(req.postData() || '{}');
    tts.push({ url: req.url(), text: JSON.stringify(body).slice(0, 200) });
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wav(0.5).toString('base64') } }] }, finishReason: 'STOP' }] }) });
  }
  gen++;
  return route.fulfill({ status: 500, headers: cors, body: 'no generation expected' });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url);
await page.waitForFunction(() => window.__xiyu?.bank);
await page.evaluate(() => window.__xiyu.store.updateSettings({
  ai: { baseUrl: 'https://mock.test/v1', protocol: 'openai', model: 'mock-model', apiKey: 'sk-test', rememberKey: false },
  tts: { via: 'own', apiKey: 'AIza-test', baseUrl: 'https://mock.test', model: 'gemini-3.8-flash-lite-tts', rememberKey: false, format: 'gemini', detected: 'gemini' },
}));
await page.goto(`${url}#/library`);
await page.waitForSelector('#bank-section');
await page.locator('[data-testid=import-file]').setInputFiles({ name: bankFile.split('/').pop(), mimeType: 'application/json', buffer: fs.readFileSync(bankFile) });
page.on('console', (m) => console.log('console:', m.type(), m.text().slice(0, 200)));
for (let i = 0; i < 8; i++) { await page.waitForTimeout(500); const t = await page.locator('[role=status], [role=alert], .toast').allInnerTexts().catch(() => []); if (t.length) { console.log('toast:', t); break; } }
console.log('bank text:', (await page.locator('#bank-section').innerText()).replace(/\s+/g,' ').slice(0,400));
console.log('size', await page.evaluate(() => window.__xiyu.bank.entries.size));
await page.screenshot({ path: `${shotDir}/import.png` });
assert((await page.evaluate(() => window.__xiyu.bank.entries.size)) === 270, 'size after import');
await page.reload();
await page.waitForFunction(() => window.__xiyu?.bank?.entries?.size === 270, null, { timeout: 15000 });
console.log('import + reload ok: 270');
for (const lv of ['A2', 'B1']) {
  await page.goto(`${url}#/listen`);
  await page.getByRole('radio', { name: new RegExp('^' + lv) }).click();
  await page.getByRole('radio', { name: '从题库挑' }).click();
  const line = await page.locator('[data-testid=source-line]').innerText();
  console.log(lv, 'source line:', line.replace(/\s+/g, ' '));
}
await page.screenshot({ path: `${shotDir}/listen-start.png` });
await page.getByRole('button', { name: /^开始/ }).first().click();
await page.waitForSelector('text=全部就绪', { timeout: 60000 });
console.log('ready; generation calls', gen, 'tts calls', tts.length, tts[0]?.url);
assert(gen === 0, 'should not call generation');
assert(tts.length > 0 && tts.every((t) => t.url.includes('gemini-3.8-flash-lite-tts')), 'tts via lite model');
await page.screenshot({ path: `${shotDir}/listen-ready.png` });
const withAudio = await page.evaluate(() => [...window.__xiyu.bank.entries.values()].filter((e) => e.kind === 'listen' && Object.keys(e.audio || {}).length).map((e) => e.id + ':' + Object.keys(e.audio).length));
console.log('entries now holding audio:', withAudio.join(' '));
assert(withAudio.length >= 1, 'synthesized audio should be saved back to bank');
console.log('page errors:', errors.length ? errors : 'none');
await browser.close();
