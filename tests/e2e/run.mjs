// 端到端测试：在真实浏览器（Chromium）里打开构建好的单文件，走一遍主要流程。
//   node tests/e2e/run.mjs [截图目录]
// AI 接口用本地模拟（拦截 https://mock.test），不需要真实 Key。
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { mockListenTask, mockListenVerify } from './listen-mock.mjs';
import { mockReadBlind, mockReadTask, mockReadVerify } from './read-mock.mjs';
import { mockTransGen, mockTransGrade } from './translate-mock.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const url = `${pathToFileURL(path.join(root, 'dist/index.html')).href}?e2e`;
const shots = process.argv[2] || path.join(root, 'e2e-shots');
fs.mkdirSync(shots, { recursive: true });

const errors = [];
let step = '';
const log = (s) => {
  step = s;
  console.log(`· ${s}`);
};
const assert = (cond, msg) => {
  if (!cond) throw new Error(`断言失败（${step}）：${msg}`);
};

// ---------------------------------------------------------------- 模拟 AI 接口
// 出题请求（提示词含【出题位】）：按提示词里列出的出题位逐行返回题目。每题换人名，并从三组短语里组合出不同的情节
//   （任意两题最多共用一组短语），否则会被防抄袭过滤当成“只换了人名”的雷同题。
// 审题请求（含【审题】）：按题干找到这道题，返回正确答案 + 反方辩护 + 地道分；第 3 次审题故意说“有歧义”，测试作废重出。
const NAMES = ['Marta', 'Lucía', 'Pablo', 'Elena', 'Jorge', 'Sofía', 'Carmen', 'Raúl', 'Inés', 'Tomás', 'Clara', 'Hugo', 'Nuria', 'Óscar', 'Paula', 'Iván', 'Rosa', 'Álvaro', 'Julia', 'Mateo', 'Irene', 'Bruno', 'Alba', 'Marcos', 'Celia', 'Gonzalo', 'Noelia', 'Rubén', 'Silvia', 'Víctor', 'Lorena', 'Samuel', 'Ana', 'Fermín', 'Olga', 'Ramón', 'Teresa', 'Emilio', 'Gloria', 'Nicolás'];
const FORMAT_OF = { 单选: 'choice', 填空: 'fill', 改错: 'fix', 篇章: 'cloze', choice: 'choice', fill: 'fill', fix: 'fix', cloze: 'cloze' };
const PHRASES = {
  choice: [
    ['a la boda de su prima', 'al concierto del parque', 'a la exposición de fotografía', 'a la clase de cerámica', 'al mercado de las flores', 'a la reunión de vecinos', 'al estreno de la película', 'a la feria del libro', 'al taller de cocina', 'a la playa del pueblo'],
    ['con su perro', 'en bicicleta', 'con los sobrinos', 'con sus compañeros de piso', 'en el coche nuevo', 'con una tarta de queso', 'con el uniforme del equipo', 'en el autobús nocturno', 'con su guitarra', 'con un ramo de girasoles'],
    ['para despedirse del director', 'si consigue aparcar', 'después de la entrevista', 'antes del ensayo general', 'para conocer al nuevo profesor', 'si le dan permiso en la oficina', 'tras la consulta del dentista', 'para celebrar el aniversario', 'si encuentra las llaves', 'para ver los fuegos artificiales'],
  ],
  fill: [
    ['un ingeniero mexicano', 'un pintor gallego', 'un médico argentino', 'un profesor de química', 'un arquitecto chileno', 'un músico cubano', 'un abogado francés', 'un cocinero vasco', 'un periodista italiano', 'un piloto canario'],
    ['en una ermita del Pirineo', 'en el ayuntamiento del barrio', 'en una playa de Cádiz', 'en un viñedo de la Rioja', 'en la catedral de León', 'en un castillo medieval', 'en el jardín botánico', 'en un barco por el Mediterráneo', 'en la iglesia de su pueblo', 'en un hotel junto al lago'],
    ['después de diez años de noviazgo', 'sin decírselo a sus padres', 'delante de doscientos invitados', 'con un vestido prestado', 'bajo una lluvia torrencial', 'tras una pedida sorpresa', 'con música de mariachis', 'en pleno agosto', 'con sus mejores amigas como testigos', 'después de conocerse en un tren'],
  ],
  fix: [
    ['su familia', 'sus amigos', 'el viaje a Japón', 'la entrevista', 'su abuela enferma', 'el examen práctico', 'la casa vieja', 'sus vacaciones', 'la final del torneo', 'la carta perdida'],
    ['mientras regaba las plantas', 'durante el trayecto en tren', 'en la oficina', 'en el gimnasio', 'en clase', 'en el metro', 'mientras cocinaba', 'en la ducha', 'en la biblioteca', 'en el hospital'],
    ['sin poder concentrarse', 'con cierta nostalgia', 'con mucha ilusión', 'con una sonrisa', 'casi sin darse cuenta', 'con preocupación', 'con los ojos cerrados', 'con un nudo en la garganta', 'con alegría', 'en silencio'],
  ],
  cloze: [
    ['a casa', 'a la oficina', 'al gimnasio', 'a la estación', 'al hospital', 'al restaurante', 'a la biblioteca', 'al aeropuerto', 'a la academia', 'al estadio'],
    ['la cena', 'una paella', 'un pastel de manzana', 'las maletas', 'unas croquetas', 'el informe anual', 'la mudanza', 'un gazpacho', 'la fiesta sorpresa', 'unas empanadas'],
    ['para el examen de física', 'en su cuarto', 'con los auriculares puestos', 'para la oposición', 'junto a la ventana', 'con una lámpara vieja', 'para el carné de conducir', 'en el sofá del salón', 'con un compañero de clase', 'para la prueba de inglés'],
  ],
};
/** 第 i 题的三组短语：任意两题最多共用一组（i < 100） */
const phrasesFor = (format, i) => {
  const [A, B, C] = PHRASES[format];
  const a = i % 10;
  const b = Math.floor(i / 10) % 10;
  return format === 'cloze' ? [A[a], B[a], C[a]] : [A[a], B[b], C[(a + b) % 10]];
};
const mockItems = []; // { name, format, text, answers, options }
const formatSeq = { choice: 0, fill: 0, fix: 0, cloze: 0 };
let nameSeq = 0;
const makeItem = (format, slot) => {
  const n = NAMES[nameSeq++ % NAMES.length] + (nameSeq > NAMES.length ? ` ${Math.ceil(nameSeq / NAMES.length)}` : '');
  const [p1, p2, p3] = phrasesFor(format, formatSeq[format]++);
  let raw;
  let answers;
  if (format === 'choice') {
    raw = {
      slot,
      text: `Es posible que ${n} ___ ${p1} ${p2} ${p3}.`,
      gaps: [{ answer: 'venga', options: ['venga', 'viene', 'vendrá', 'vendría'] }],
      hint: '“es posible que” 后面要用什么语式？',
      expl: 'es posible que 表示不确定，从句用虚拟式；虚拟式现在时本身就能表示将来，所以是 venga。',
      trans: `${n} 有可能会来。`,
      distractors: { viene: '陈述式表示确定的事实，es posible que 后面要用虚拟式。', vendrá: '将来时不能放在 es posible que 后面，虚拟式现在时已经能表示将来。', vendría: '条件式用于假设或过去将来，这里不是。' },
    };
    answers = ['venga'];
  } else if (format === 'fill') {
    raw = { slot, text: `${n} se casó ___ ${p1} ${p2} ${p3}.`, gaps: [{ answer: 'con' }], hint: 'casarse 搭配哪个介词？', expl: 'casarse con alguien：和某人结婚，固定用 con；不是 a，a 表示方向。', trans: `${n} 结婚了。` };
    answers = ['con'];
  } else if (format === 'fix') {
    raw = { slot, text: `${n} pensaba de ${p1} ${p2}, ${p3}.`, gaps: [{ wrong: 'de', answer: 'en' }], hint: 'pensar 后面接哪个介词表示“想念”？', expl: 'pensar en alguien：想着某人；pensar de 表示“对……有什么看法”，用在疑问句里。', trans: `${n} 在想着……` };
    answers = ['de', 'en'];
  } else {
    raw = {
      slot,
      text: `Ayer, cuando ${n} ___ (llegar) ${p1}, su madre ___ (preparar) ${p2} y su hermano seguía ___ (estudiar) ${p3}.`,
      gaps: [
        { answer: 'llegó', base: 'llegar', why: '到达是推动叙事的新动作，用简单过去时。' },
        { answer: 'preparaba', base: 'preparar', why: '到达时正在做的背景动作，用过去未完成时。' },
        { answer: 'estudiando', base: 'estudiar', why: 'seguir + 副动词表示动作仍在继续。' },
      ],
      hint: '先分清哪个是推进的事件、哪个是背景。',
      expl: '简单过去时推进叙事，过去未完成时描写背景，seguir 后接副动词。',
      trans: `昨天 ${n} 到的时候，妈妈在忙，弟弟还在学习。`,
    };
    answers = ['llegó', 'preparaba', 'estudiando'];
  }
  mockItems.push({ name: n, format, text: raw.text, answers, options: raw.gaps[0].options || [] });
  return raw;
};
/** 从出题提示词里读出出题位：每行里的编号 + 题型 */
const parseSlots = (prompt) => {
  // 标记在第一句里也出现一次，出题位清单在最后一个标记之后：每行 “slot N：考点「…」 · 题型「单选」”
  const part = prompt.slice(prompt.lastIndexOf('【出题位】') + '【出题位】'.length);
  const out = [];
  for (const line of part.split('\n')) {
    const m = line.match(/^slot\s*(\d+)\s*[:：].*题型「(单选|填空|改错|篇章)」/);
    if (m) out.push({ slot: Number(m[1]), format: FORMAT_OF[m[2]] });
    else if (out.length && /^\s*【/.test(line)) break;
  }
  return out;
};
// 篇章请求（含【篇章出题】）：按【空位指派】的条数写一篇“一句一个空”的短文；审篇请求（含【审篇】）按人名找到短文返回答案，
//   第 1 次审篇故意说第 1 空有歧义，测试只返修那一句（【返修】请求原样交回短文）再审。
const mockPassages = []; // { first, format, answers }
let passageVerifyCalls = 0;
let passageRepairCalls = 0;
const FILL_WORDS = 'puerto mercado jardín tren museo puente barco torre camino río bosque libro teatro molino faro granja taller cine estadio hotel plaza iglesia escuela fábrica muelle huerto castillo mirador lago valle'.split(' ');
let fillSeq = 0;
const makePassage = (prompt) => {
  const part = prompt.slice(prompt.indexOf('【空位指派】'));
  const n = (part.match(/^\d+\. 考点「/gm) || []).length;
  const choice = prompt.includes('每个空四选一');
  const original = /<<<\n([\s\S]*?)\n>>>/.exec(prompt)?.[1];
  if (original) {
    // 真实文章：在原文上挖空（介词 / 冠词，或长一点的词当动词），其他字不动
    const SMALL = ['de', 'en', 'la', 'el', 'a', 'por', 'con', 'para', 'los', 'las'];
    const toks = original.replace(/\s+/g, ' ').trim().split(' ');
    const picks = [];
    for (let i = 8; i < toks.length && picks.length < n; i++) {
      if (picks.length && i - picks[picks.length - 1] < 3) continue;
      if (choice ? SMALL.includes(toks[i]) : /^[a-záéíóúñ]{6,}$/.test(toks[i])) picks.push(i);
    }
    const gaps = picks.map((i, k) => {
      const ans = toks[i];
      if (!choice) return { slot: k + 1, answer: ans, base: `${ans}r`, why: '原文用的形式。' };
      const others = SMALL.filter((w) => w !== ans).slice(k % 4, (k % 4) + 3);
      return { slot: k + 1, answer: ans, options: [ans, ...others], why: '原文用的介词 / 冠词。' };
    });
    for (const i of picks) toks[i] = choice ? '___' : `___ (${toks[i]}r)`;
    const json = JSON.stringify({ text: toks.join(' '), gaps });
    mockPassages.push({ first: toks.slice(0, 6).join(' '), format: choice ? 'choice' : 'fill', answers: gaps.map((g) => g.answer), defense: choice ? gaps.map((g) => Object.fromEntries(g.options.slice(1).map((o) => [o, false]))) : undefined, json });
    return json;
  }
  const sentences = [];
  const gaps = [];
  const names = [];
  for (let k = 0; k < n; k++) {
    const who = NAMES[nameSeq++ % NAMES.length] + ` ${Math.ceil(nameSeq / NAMES.length)}`;
    names.push(who);
    if (choice) {
      sentences.push(`${who} fue ___ la playa número ${k + 1}.`);
      gaps.push({ slot: k + 1, answer: 'a', options: ['a', 'en', 'de', 'por'], why: 'ir a + 地点：方向用 a。' });
    } else {
      sentences.push(`${who} ___ (llegar) tarde el día ${k + 1}.`);
      gaps.push({ slot: k + 1, answer: 'llegó', base: 'llegar', why: '过去完成的一次性动作，用简单过去时。' });
    }
  }
  // 补到要求的篇幅（程序会拦太短的短文）。补的句子用不同的词组合，免得被当成照抄上一篇
  const lo = Number(/长度 (\d+)/.exec(prompt)?.[1] || 200);
  const count = () => sentences.join(' ').split(/\s+/).length;
  while (count() < lo) {
    const w = (k) => FILL_WORDS[(fillSeq * k + k * 7) % FILL_WORDS.length];
    sentences.push(`Aquel ${w(1)} el ${w(3)} y la ${w(5)} quedaron junto al ${w(7)} mientras llegaba el ${w(11)}.`);
    fillSeq++;
  }
  const json = JSON.stringify({ text: sentences.join(' '), gaps });
  mockPassages.push({ first: names[0], format: choice ? 'choice' : 'fill', answers: gaps.map((g) => g.answer), json });
  return json;
};

let aiCalls = 0;
let genCalls = 0;
let verifyCalls = 0;
let firstGen = true;
const sse = (text, chunk = 37) => {
  let out = '';
  for (let i = 0; i < text.length; i += chunk) out += `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + chunk) } }] })}\n\n`;
  return `${out}data: [DONE]\n\n`;
};
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

/** 内存里的假文件夹，代替用户选的文件夹 */
const FAKE_FOLDER = () => {
  const mkDir = (name) => {
    const files = new Map();
    const dirs = new Map();
    const times = new Map();
    return {
      name, kind: 'directory', files, dirs,
      async getDirectoryHandle(n, o) { if (!dirs.has(n)) { if (!o?.create) throw new DOMException('', 'NotFoundError'); dirs.set(n, mkDir(n)); } return dirs.get(n); },
      async getFileHandle(n, o) { if (!files.has(n) && !o?.create) throw new DOMException('', 'NotFoundError'); return { async getFile() { return new File([files.get(n)], n, { lastModified: times.get(n) ?? 0 }); }, async createWritable() { const parts = []; return { async write(d) { parts.push(d); }, async close() { files.set(n, parts.every((x) => typeof x === 'string') ? parts.join('') : parts[0]); times.set(n, Date.now()); } }; } }; },
      async removeEntry(n) { files.delete(n); },
      async *keys() { yield* dirs.keys(); yield* files.keys(); },
      async queryPermission() { return 'granted'; },
    };
  };
  window.__archiveRoot = mkDir('西语助手存档');
  window.showDirectoryPicker = async () => window.__archiveRoot;
};

const run = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1, colorScheme: 'light', acceptDownloads: true });
  const relayTts = [];
  const silentWav = (sec) => {
    const n = Math.round(24000 * sec) * 2;
    const b = Buffer.alloc(44 + n);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n, 40);
    return b;
  };
  const mockAi = async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.url().endsWith('/models')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ data: [{ id: 'mock-model' }, { id: 'mock-large' }] }) });
    // 中转站语音：原生路径不认（404），OpenAI chat + audio 返回 base64 WAV
    if (req.url().includes(':generateContent')) {
      relayTts.push('native');
      return route.fulfill({ status: 404, headers: cors, body: '{"error":{"message":"Invalid URL"}}' });
    }
    const body = req.postDataJSON();
    // 模型名写错（e2e 故意的 mock-modle）：像中转站一样回 404
    if (body.model === 'mock-modle') return route.fulfill({ status: 404, headers: { ...cors, 'content-type': 'application/json' }, body: '{"error":{"message":"model mock-modle not found"}}' });
    if (Array.isArray(body.modalities) && body.modalities.includes('audio')) {
      relayTts.push(`chat:${body.audio?.voice}:${req.headers()['authorization'] || ''}`);
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, audio: { data: silentWav(0.4).toString('base64') } } }] }) });
    }
    const user = body.messages[body.messages.length - 1].content;
    aiCalls++;
    let text;
    if (/测试连接/.test(user)) text = 'OK';
    else if (user.includes('【听力出题】')) text = mockListenTask(user);
    else if (user.includes('【阅读出题】')) text = mockReadTask(user);
    else if (user.includes('【翻译出题】')) text = mockTransGen(user);
    else if (user.includes('【翻译批改】')) text = mockTransGrade(user);
    else if (user.includes('【听译批改】')) text = '{"score": 2, "comment": "两个要点都译对了。"}';
    else if (user.includes('【阅读审题】')) text = mockReadVerify(user);
    else if (user.includes('【阅读盲做】')) text = mockReadBlind(user);
    else if (user.includes('【听力审题】')) text = mockListenVerify(user);
    else if (user.includes('【篇章出题】')) text = makePassage(user);
    else if (user.includes('【返修】')) {
      passageRepairCalls++;
      text = [...mockPassages].reverse().find((p) => user.includes(p.first))?.json || '{}';
    } else if (user.includes('【审篇】')) {
      passageVerifyCalls++;
      const hit = [...mockPassages].reverse().find((p) => user.includes(p.first));
      const defense = hit?.defense || (hit?.format === 'choice' ? hit.answers.map(() => ({ en: false, de: false, por: false })) : undefined);
      text = JSON.stringify({ answers: hit ? hit.answers : [], defense, ambiguous: passageVerifyCalls === 1 ? [1] : [], natural: 5, reason: '无' });
    } else if (user.includes('【出题位】')) {
      genCalls++;
      const slots = parseSlots(user);
      const lines = slots.map((s) => JSON.stringify(makeItem(s.format, s.slot)));
      // 第一次出题时把第 2 题弄坏（没有空格），测试自动补题
      if (firstGen && lines.length > 1) {
        const broken = JSON.parse(lines[1]);
        broken.text = broken.text.replace(/_{2,}/g, '…').replace(/ de /, ' ');
        lines[1] = JSON.stringify(broken);
        firstGen = false;
      }
      text = lines.join('\n');
    } else if (user.includes('【审题】')) {
      verifyCalls++;
      const hit = [...mockItems].reverse().find((it) => user.includes(it.name) && user.includes(it.text.slice(it.text.indexOf(it.name) + it.name.length, it.text.indexOf(it.name) + it.name.length + 12)));
      const ambiguous = verifyCalls === 3;
      const verdict = { answers: hit ? hit.answers : [], ambiguous, natural: 5, reason: ambiguous ? '两个选项都说得通' : '无' };
      if (hit?.format === 'choice') {
        verdict.defense = Object.fromEntries(hit.options.filter((o) => o !== hit.answers[0]).map((o) => [o, { valid: false, why: '这里要用虚拟式' }]));
        verdict.leak = false;
      }
      text = `<think>逐个检查选项。</think>${JSON.stringify(verdict)}`;
    } else text = '<think>先看触发词。</think>因为 es posible que 表示不确定，从句必须用虚拟式。\n对比：Es seguro que vendrá mañana.（确定 → 陈述式）';
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse(text) });
  };
  await ctx.route('https://mock.test/**', mockAi);

  const page = await ctx.newPage();
  globalThis.__page = page;
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  // 中转站语音自动识别时，原生路径的 404 是预期的（只放过这一种）
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // 以及测试连接时故意写错模型名换来的 404（模拟接口的 chat 地址只有这一处会回 404）
    if (/status of 404/.test(m.text()) && /:generateContent|mock\.test\/v1\/chat\/completions/.test(m.location()?.url || '')) return;
    errors.push(`console: ${m.text()}`);
  });
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  const S = (fn, arg) => page.evaluate(fn, arg);
  // 答错后 400 毫秒内的 Enter 不算“下一题”：像人一样隔一会儿再按
  const press = page.keyboard.press.bind(page.keyboard);
  page.keyboard.press = async (key, o) => {
    if (key === 'Enter') await page.waitForTimeout(420);
    return press(key, o);
  };
  /** 点开始；还有没做完的一组时会先问，选“放弃” */
  const begin = async (button) => {
    await button.click();
    const ask = page.locator('dialog[open]', { hasText: '放弃未完成的' });
    if (await ask.waitFor({ timeout: 300 }).then(() => true, () => false)) await ask.getByRole('button', { name: '放弃' }).click();
  };

  // ---------------------------------------------------------- 旧数据迁移
  log('写入旧版 localStorage 数据并首次打开');
  // 用空白页写：软件开着时删库，它会把内存里的数据写回去
  const blank = path.join(shots, 'blank.html');
  fs.writeFileSync(blank, '<!doctype html>');
  await page.goto(pathToFileURL(blank).href);
  await S(() => {
    localStorage.setItem('vocab_mistakes_default', JSON.stringify({ despertarse: 3, vestirse: { count: 2, lastWrong: 1700000000000 }, examen: 1 }));
    localStorage.setItem('verb_mistakes_v3', JSON.stringify({ 'default::advertir::subjunctive::3': { count: 2, lastWrong: 1700000001000 } }));
    localStorage.setItem('ai_mistakes_介词辨析', JSON.stringify([{ q: { type: 'fill', topic: '介词辨析', text: 'Pienso ___ ti todos los días.', answer: 'en', hint: '', expl: 'pensar en alguien：想念某人。', trans: '' }, count: 1, lastWrong: 5, lastInput: 'a' }]));
    localStorage.setItem('app_sound', 'false');
  });
  await page.goto(url);
  await page.waitForSelector('text=/已迁移旧版数据/');
  const migrated = await S(() => ({ cards: window.__xiyu.store.cards.size, ai: window.__xiyu.store.aiMistakes.size }));
  assert(migrated.cards === 4 && migrated.ai === 1, `迁移结果不对：${JSON.stringify(migrated)}`);
  await page.waitForTimeout(700);
  await shot('01-home-light');

  // ---------------------------------------------------------- 今日复习
  log('今日复习：旧错题已排进今天');
  const reviewCount = await page.locator('#today-h').locator('xpath=..').locator('span.tabular').first().textContent();
  assert(Number(reviewCount) >= 13, `今日复习数量 ${reviewCount}（应为 3 个旧错题 + 10 个新词）`);
  // 给内置词库挂上例句；记下朗读了什么（无头浏览器不出声）
  await S(() => {
    const st = window.__xiyu.store;
    const lib = st.libraries[0];
    const items = {};
    for (const w of st.parsedLibrary(lib).words) {
      const f = w.acceptedEs[0] || w.es;
      items[w.entryId] = [
        { es: `Hoy hablamos de ${f} en clase.`, cn: '今天课上我们讲了这个。', w: f, sense: 0 },
        { es: `Mi amiga no conoce la palabra ${f}.`, cn: '我朋友不认识这个词。', w: f, sense: 0 },
      ];
    }
    st.setExamples(lib.id, items);
    window.__spoken = [];
    window.speechSynthesis.speak = (u) => window.__spoken.push(u.text);
  });
  await page.getByRole('button', { name: /开始今日复习/ }).click();
  await page.waitForSelector('#answer');

  // 换题走 View Transition：更新在下一帧才提交，等计数器变了再继续
  const counterText = () => page.evaluate(() => document.querySelector('header .tabular.font-mono')?.textContent || '');
  const nextQ = async () => {
    const before = await counterText();
    await page.keyboard.press('Enter');
    await page.waitForFunction((b) => {
      const t = document.querySelector('header .tabular.font-mono')?.textContent || '';
      return t !== b || !!document.querySelector('[data-result]') || location.hash.includes('/result/');
    }, before);
  };
  const current = () => S(() => {
    const s = window.__xiyu.getActiveSession();
    const idx = Number(document.querySelector('header .tabular.font-mono')?.textContent?.split('/')[0]) - 1;
    return { q: s.questions[idx], idx, total: s.questions.length };
  });

  // 第 1 题故意写错 → 逐字母对比 → Ctrl + Enter 改判，撤销，再改判
  let c = await current();
  log(`第 1 题写错：${c.q.word.cn}`);
  await page.fill('#answer', 'xyz');
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=错误');
  await page.waitForSelector('section[aria-label="例句"] mark');
  // 没有西语声音时会先等声音列表 1.2 秒再读
  await page.waitForFunction(() => window.__spoken.length >= 2, null, { timeout: 5000 }).catch(() => {});
  const spokenWrong = await S(() => window.__spoken.slice());
  assert(spokenWrong.length === 2 && /Hoy hablamos|Mi amiga/.test(spokenWrong[1]), `答错应先读单词再读例句：${JSON.stringify(spokenWrong)}`);
  await page.waitForSelector('section[aria-label="例句"] >> text=/今天课上我们讲了这个|我朋友不认识这个词/');
  assert(!(await page.locator('section[aria-label="例句"]').innerText()).match(/\d\/\d/), '例句不显示 1/2 这类计数');
  await shot('02-vocab-wrong');
  await page.keyboard.press('Control+Enter');
  await page.waitForSelector('text=已改判为正确');
  const okCard = () => S((q) => window.__xiyu.store.getCard(`v::${q.libId}::${q.word.entryId}`), c.q);
  assert((await okCard()).ok?.[0] === 'xyz', '算我对之后没记住写法');
  await page.getByRole('button', { name: '撤销改判' }).click();
  await page.waitForSelector('text=错误');
  assert(!(await okCard()).ok && (await okCard()).wrong > 0, '撤销改判后没有恢复成答错');
  await page.keyboard.press('Control+Enter');
  await page.waitForSelector('text=已改判为正确');
  await nextQ();

  // 第 2 题：撇号死键输入重音、去掉重音 → “只差重音”
  c = await current();
  const target = c.q.word.es;
  log(`第 2 题：${c.q.word.cn} → ${target}`);
  const hasAccent = /[áéíóú]/.test(target);
  if (hasAccent) {
    const typed = target.normalize('NFD').replace(/[́]/g, '').normalize('NFC');
    await page.fill('#answer', typed);
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=只差重音');
  } else {
    // 用死键打一个带重音的错误版本，验证 a' → á
    await page.locator('#answer').pressSequentially(`${target.slice(0, -1)}a'`);
    const v = await page.inputValue('#answer');
    assert(v.endsWith('á'), `死键没生效：${v}`);
    await page.keyboard.press('Enter');
  }
  await page.waitForFunction(() => window.__spoken.length >= 4, null, { timeout: 5000 }).catch(() => {});
  await shot('03-vocab-feedback2');
  await nextQ();

  // 其余题全部答对
  for (;;) {
    c = await current();
    if (!c.q) break;
    await page.fill('#answer', c.q.word.acceptedEs[0] || c.q.word.es);
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=正确');
    if (c.idx === 4) {
      await page.waitForTimeout(1500);
      const spoken = await S(() => window.__spoken.length);
      assert(spoken === 4, `答对不应自动朗读：前两题答错共读 4 句，现在是 ${spoken} 句`);
      await shot('04-vocab-right');
    }
    await nextQ();
    if (c.idx >= c.total - 1) break;
  }
  log('结果页');
  await page.waitForSelector('text=本组结果');
  await page.waitForTimeout(1400);
  await shot('05-result');
  const after = await S(() => ({ logs: window.__xiyu.store.logs.length, sessions: window.__xiyu.store.sessions.length }));
  assert(after.sessions === 1 && after.logs >= 13, `作答没被记录：${JSON.stringify(after)}`);

  log('结果页“重练”练的就是刚错的；首页点课次就练那一课');
  const missed = await S(() => window.__xiyu.store.sessions[0].items.filter((x) => x.verdict === 'wrong' || x.verdict === 'accent').map((x) => x.ref).sort());
  assert(missed.length > 0, '这一组应有错题');
  await begin(page.getByRole('button', { name: `重练 ${missed.length} 题` }));
  await page.waitForSelector('#answer');
  const redone = await S(() => window.__xiyu.getActiveSession().questions.map((q) => `v::${q.libId}::${q.word.entryId}`).sort());
  assert(JSON.stringify(redone) === JSON.stringify(missed), `重练的不是刚错的：${redone.length} / ${missed.length}`);
  await page.getByRole('button', { name: '退出练习' }).click();
  await S(() => window.__xiyu.store.updateSettings({ vocab: { ranges: { default: [4, 6] } } }));
  await page.goto(`${url}#/`);
  await page.getByRole('button', { name: /第 2 课/ }).click();
  await page.waitForSelector('text=开始默写');
  const picked = await S(() => window.__xiyu.store.settings.vocab);
  assert(picked.scope === 'lessons' && picked.ranges.default.join() === '2,2', `首页点第 2 课，范围是 ${JSON.stringify(picked.ranges)}`);
  await S(() => window.__xiyu.store.updateSettings({ vocab: { lessonFrom: 1, lessonTo: 1, ranges: { default: [1, 1] } } }));

  // ---------------------------------------------------------- 单词默写设置 → 西→中
  log('单词默写：西 → 中');
  await page.goto(`${url}#/vocab`);
  await page.waitForSelector('text=开始默写');
  await page.getByRole('radio', { name: '西 → 中' }).click();
  await page.getByRole('radio', { name: '10', exact: true }).click();
  await page.waitForTimeout(500);
  await shot('06-vocab-setup');
  await begin(page.getByRole('button', { name: /开始默写/ }));
  await page.waitForSelector('#answer');
  c = await current();
  await page.fill('#answer', c.q.word.cn.split(/[，,；;]/)[0]);
  await page.keyboard.press('Enter');
  await page.waitForSelector('section[aria-live="polite"]');
  log('中途退出再继续：从没答的那题接着做；“不会”直接看答案');
  await page.getByRole('button', { name: '退出练习' }).click();
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await page.waitForSelector('[data-testid=resume] >> text=/未完成 · 1 \\/ 10/');
  await page.reload();
  await page.locator('[data-testid=resume]').getByRole('button', { name: '继续' }).click();
  await page.waitForSelector('#answer');
  c = await current();
  assert(c.idx === 1, `应从第 2 题接着做，现在是第 ${c.idx + 1} 题`);
  await page.getByRole('button', { name: '不会' }).click();
  await page.waitForSelector('text=错误');
  assert((await okCard()).wrong > 0 && !(await page.getByRole('button', { name: '算我对' }).count()), '不会没有按答错记');
  await page.getByRole('button', { name: '退出练习' }).click();
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await page.locator('[data-testid=resume]').getByRole('button', { name: '放弃' }).click();
  await page.waitForSelector('dialog[open] >> text=放弃未完成的');
  await page.keyboard.press('Escape');
  assert((await page.locator('[data-testid=resume]').count()) === 1, '按 Esc 应该留着没做完的那组');
  await page.locator('[data-testid=resume]').getByRole('button', { name: '放弃' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: '放弃' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=resume]'));
  await page.waitForSelector('text=开始默写');

  log('首页：没做完的今日复习就是主按钮；薄弱点点一下直接开一组；成绩页回车接着练');
  // 前面抽到的错词可能重样，剩下的不一定够两个：加几个新词进来
  const perDay = await S(() => { const n = window.__xiyu.store.settings.newPerDay; window.__xiyu.store.updateSettings({ newPerDay: n + 10 }); return n; });
  await page.goto(`${url}#/`);
  await page.waitForSelector('text=Buen');
  assert(await page.getByRole('button', { name: /开始今日复习/ }).count(), '首页应有今日复习');
  {
    await begin(page.getByRole('button', { name: /开始今日复习/ }));
    await page.waitForSelector('#answer');
    await page.getByRole('button', { name: '不会' }).click();
    await page.waitForSelector('text=错误');
    await page.getByRole('button', { name: '退出练习' }).click();
    await page.getByRole('button', { name: '退出', exact: true }).click();
    await page.getByRole('button', { name: /继续今日复习 1 \/ \d+/ }).waitFor();
    assert((await page.locator('[data-testid=resume]').count()) === 0, '今日复习不该再单独出一条');
    await page.waitForTimeout(600);
    await shot('01b-home-continue');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#answer');
    assert((await current()).idx === 1, '首页回车应接着做今日复习');
  }
  await S((n) => window.__xiyu.store.updateSettings({ newPerDay: n }), perDay);
  // 还没换过去又点了别处：以最后一次为准，地址和页面不能对不上
  await S(() => {
    location.hash = '#/';
    location.hash = '#/bank';
  });
  await S(() => {
    location.hash = '#/';
    location.hash = '#/vocab';
  });
  await page.waitForSelector('text=开始默写');

  // ---------------------------------------------------------- 单词默写：选择模式
  log('单词默写：选择 · 中 → 西，选错一题再选对一题');
  await page.getByRole('radio', { name: /^选择/ }).click();
  await page.getByRole('radio', { name: '中 → 西' }).click();
  await begin(page.getByRole('button', { name: /开始默写/ }).first());
  await page.waitForSelector('[aria-label="选项"]');
  c = await current();
  assert(c.q.choice && c.q.choice.options.length === 4 && c.q.choice.options[c.q.choice.answer] === c.q.word.es, `选择题选项不对：${JSON.stringify(c.q.choice)}`);
  const wrongKey = [0, 1, 2, 3].find((k) => k !== c.q.choice.answer) + 1;
  await page.keyboard.press(String(wrongKey));
  await page.waitForSelector('text=错误');
  const card1 = await S((q) => window.__xiyu.store.getCard(`v::${q.libId}::${q.word.entryId}`), c.q);
  assert(card1 && card1.wrong > 0 && card1.confused?.includes(c.q.choice.options[wrongKey - 1]), `选错应进错题本并记下选错的词：${JSON.stringify(card1)}`);
  await shot('06b-vocab-choice-wrong');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  c = await current();
  await page.keyboard.press(String(c.q.choice.answer + 1));
  await page.waitForSelector('text=正确');
  await page.getByRole('button', { name: '退出练习' }).click();
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await page.waitForSelector('text=开始默写');

  log('选择题判定：确认后 / 做完后');
  await S(() => window.__xiyu.store.updateSettings({ choiceJudge: 'confirm' }));
  await begin(page.getByRole('button', { name: /开始默写/ }).first());
  await page.waitForSelector('[aria-label="选项"]');
  c = await current();
  const cardOf = (q) => S((x) => window.__xiyu.store.getCard(`v::${x.libId}::${x.word.entryId}`)?.srs.reps || 0, q);
  const reps0 = await cardOf(c.q);
  await page.keyboard.press(String(((c.q.choice.answer + 1) % 4) + 1));
  await page.keyboard.press(String(c.q.choice.answer + 1));
  await page.waitForTimeout(200);
  assert((await page.locator('main').getByText(/^(正确|错误)/).count()) === 0 && (await cardOf(c.q)) === reps0, '确认前不应给对错，也不应记录');
  await shot('06c-vocab-choice-confirm');
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=正确');
  assert((await cardOf(c.q)) === reps0 + 1, '确认后应记录一次');
  await page.getByRole('button', { name: '退出练习' }).click();
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await page.waitForSelector('text=开始默写');
  await S(() => window.__xiyu.store.updateSettings({ choiceJudge: 'end' }));
  await begin(page.getByRole('button', { name: /开始默写/ }).first());
  await page.waitForSelector('[aria-label="选项"]');
  for (let i = 0; i < 60 && !(await page.locator('text=本组结果').count()); i++) {
    const opt = page.locator('[aria-label="选项"] button').first();
    if (!(await opt.count())) break;
    await opt.click();
    assert((await page.locator('main').getByText(/^(正确|错误)/).count()) === 0, '做完前不应给对错');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(330);
  }
  await page.waitForSelector('text=本组结果');
  const lateSession = await S(() => window.__xiyu.store.sessions[0]);
  assert((await page.locator('.roll').first().getAttribute('aria-label')) === String(lateSession.right), '成绩数字应等于做对的题数');
  await page.waitForTimeout(1500);
  await shot('06d-vocab-choice-end-result');
  await S(() => window.__xiyu.store.updateSettings({ choiceJudge: 'pick' }));
  await page.goto(`${url}#/vocab`);
  await page.waitForSelector('text=开始默写');
  await page.getByRole('radio', { name: /^默写/ }).click();

  // ---------------------------------------------------------- 变位特训
  log('变位特训：错题本里的 advertir 虚拟式 nosotros，写成 advertamos');
  await page.goto(`${url}#/verb`);
  await page.waitForSelector('text=开始特训');
  await page.getByRole('radio', { name: /错题本/ }).click();
  await page.waitForTimeout(400);
  await shot('07-verb-setup');
  await begin(page.getByRole('button', { name: /开始特训/ }));
  await page.waitForSelector('#verb-answer');
  await page.fill('#verb-answer', 'advertamos');
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=词根变音');
  await page.waitForTimeout(1200);
  await shot('08-verb-diagnosis');
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=本组结果');

  log('变位特训：普通一组，答对一题');
  await page.goto(`${url}#/verb`);
  await page.getByRole('radio', { name: '全部动词' }).click();
  await begin(page.getByRole('button', { name: /开始特训/ }));
  await page.waitForSelector('#verb-answer');
  const vq = await S(() => window.__xiyu.getActiveSession().questions[0]);
  await page.fill('#verb-answer', vq.correct);
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=正确');
  await page.waitForTimeout(400);

  log('变位特训：复合时态 + 虚拟式过去时（-se 写法也算对；答错时变位表加出这一列）');
  await page.goto(`${url}#/verb`);
  await page.getByRole('button', { name: '复合时态', exact: true }).click();
  await page.getByRole('button', { name: /过去时 hablara/ }).click();
  await page.waitForTimeout(400);
  await shot('07b-verb-tenses');
  await begin(page.getByRole('button', { name: /开始特训/ }));
  await page.waitForSelector('#verb-answer');
  const cq = await S(() => window.__xiyu.getActiveSession().questions[0]);
  assert(/\s/.test(cq.correct) || cq.correct.includes('/'), `新时态的题目不对：${cq.typeId} ${cq.correct}`);
  await page.fill('#verb-answer', 'nada');
  await page.keyboard.press('Enter');
  await page.waitForSelector('table');
  await page.waitForTimeout(900);
  await shot('07c-verb-compound-wrong');
  const head = await page.locator('table thead').innerText();
  assert(head.includes(cq.typeId === 'subjImperfect' ? '虚拟式过去时' : '完成') || head.includes('复合条件式') || head.includes('先过去时'), `变位表没有加出被考的时态：${head.replace(/\s+/g, ' ')}`);

  log('变位 · 时间轴：点一个时间看时态，练一组句子，另一种说得通的时态也算对');
  await page.goto(`${url}#/verb`);
  await page.getByRole('radio', { name: '时间轴' }).click();
  await page.waitForSelector('[data-stop="n4"]');
  await page.locator('[data-stop="n4"]').click();
  await page.waitForTimeout(900);
  await shot('07d-axis');
  await begin(page.getByRole('button', { name: /开始练习/ }).first());
  await page.waitForSelector('#verb-answer');
  {
    const n = await S(() => window.__xiyu.getActiveSession().questions.length);
    assert(n === 10, `时间轴一组应是 10 题：${n}`);
    let other = 0;
    for (let i = 0; i < n; i++) {
      const q = await S((k) => window.__xiyu.getActiveSession().questions[k], i);
      // 第 1 题故意写错；有另一种说得通的时态时写那一种
      const ans = i === 0 ? 'nada' : q.axis.accept || q.correct;
      if (i && q.axis.accept) other++;
      await page.fill('#verb-answer', ans.split(' / ')[0]);
      await page.keyboard.press('Enter');
      await page.waitForSelector('main button:has-text("下一题"), main button:has-text("看结果")');
      if (i === 0) {
        await page.waitForTimeout(700);
        await shot('07e-axis-wrong');
      }
      await page.keyboard.press('Enter');
      await page.waitForTimeout(250);
    }
    await page.waitForURL(/#\/result\//);
    const r = await S(() => window.__xiyu.store.sessions[0]);
    assert(r.total === 10 && r.right === 9, `时间轴成绩不对：${r.right} / ${r.total}（写了 ${other} 次另一种时态）`);
    await page.goto(`${url}#/verb`);
    await page.getByRole('radio', { name: '特训' }).click();
    await page.getByRole('radio', { name: '全部动词' }).waitFor();
  }

  // ---------------------------------------------------------- 语法练习（模拟 AI）
  log('语法练习：配置模拟接口');
  await page.goto(`${url}#/grammar`);
  await page.getByRole('radio', { name: '专项练习' }).click();
  await page.waitForSelector('text=未填写接口地址');
  assert(await page.getByRole('button', { name: /开始出题/ }).first().isDisabled(), '接口没配好时不该能开始出题');
  // 开始页上点模型那一行，直接到 AI 接口那一页
  await page.getByRole('button', { name: /出题模型/ }).click();
  await page.waitForSelector('[role=tab][aria-selected=true] >> text=AI 接口');
  await page.getByPlaceholder('https://api.example.com/v1').fill('https://mock.test/v1');
  await page.getByPlaceholder('例如 deepseek-flash').fill('mock-modle');
  await page.getByPlaceholder('sk-…').fill('sk-test-123');
  // 模型名写错：404 → 自动核对模型列表 → 给出相近的名字，点一下替换
  await page.getByRole('button', { name: '测试连接' }).click();
  await page.waitForSelector('text=/模型列表里没有「mock-modle」/');
  await page.locator('[aria-label="相近的模型"] button', { hasText: 'mock-model' }).click();
  assert((await page.getByPlaceholder('例如 deepseek-flash').inputValue()) === 'mock-model', '点建议后模型名没换');
  await page.getByRole('button', { name: '测试连接' }).click();
  await page.waitForSelector('text=连接成功');
  await page.getByRole('button', { name: '从接口读取列表' }).click();
  await page.waitForSelector('text=已读取 2 个模型');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForSelector('text=已保存');
  await page.goto(`${url}#/grammar`);
  await page.waitForSelector('text=开始出题');
  await page.waitForTimeout(500);
  await shot('09-grammar-setup');
  // 下面这些步骤测 AI 出题：出题方式固定为“AI 出题”（题库在后面单独测）
  await S(() => window.__xiyu.store.updateSettings({ grammar: { src: { mode: 'ai', scope: 'new' } }, listen: { src: { mode: 'ai', scope: 'new' } }, read: { src: { mode: 'ai', scope: 'new' } }, translate: { src: { mode: 'ai', scope: 'new' } } }));

  // 答完一题后等“下一题 / 看结果”出现，再回车
  const waitJudged = () => page.waitForSelector('main button:has-text("下一题"), main button:has-text("看结果")');
  /** 当前题干对应的模拟题（按人名找） */
  const currentMock = async () => {
    const text = await page.locator('main p[lang=es]').first().innerText();
    return [...mockItems].reverse().find((it) => text.includes(it.name));
  };

  log('语法练习：专项练习单选（流式出题 + 审题 + 自动补题）');
  await page.getByRole('button', { name: '填空', exact: true }).click();
  await page.getByRole('button', { name: '10', exact: true }).click();
  await page.getByRole('button', { name: /开始出题/ }).click();
  await page.waitForSelector('[role=group][aria-label="选项"] button:not([disabled])');
  await shot('10-grammar-question');
  // 1：故意选错 → 你的选择 + 错因 + 问老师
  const opts = await page.locator('[role=group][aria-label="选项"] button span[lang=es]').allTextContents();
  const wrongIdx = opts.findIndex((o) => o !== 'venga');
  await page.keyboard.press(String(wrongIdx + 1));
  await page.waitForSelector('text=你的选择');
  await page.getByRole('button', { name: /为什么不能选/ }).click();
  await page.waitForSelector('text=Es seguro que');
  await page.waitForTimeout(600);
  await shot('11-grammar-coach');
  await nextQ();
  // 其余：按 1 作答，直到出结果
  for (let i = 0; i < 12; i++) {
    if (await page.locator('text=本组结果').count()) break;
    await page.locator('[role=group][aria-label="选项"] button:not([disabled])').or(page.getByText('本组结果')).first().waitFor({ timeout: 15000 });
    if (await page.locator('text=本组结果').count()) break;
    await page.keyboard.press('1');
    await waitJudged();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
  }
  await page.waitForSelector('text=本组结果');
  assert(genCalls >= 2, `应有补题请求，出题请求只有 ${genCalls} 次`);
  assert(verifyCalls >= 10, `每题都应审题，审题请求只有 ${verifyCalls} 次`);
  const rejectedLine = await page.locator('main p', { hasText: '重新生成' }).innerText();
  assert(/有歧义 1/.test(rejectedLine) && /格式不合格 1/.test(rejectedLine), `作废统计不对：${rejectedLine}`);
  await page.waitForTimeout(1300);
  await shot('12-grammar-result');

  log('语法练习：按考点练（填空 / 改错 / 篇章）');
  await page.goto(`${url}#/grammar`);
  await page.waitForSelector('text=开始出题');
  await page.getByRole('button', { name: '填空', exact: true }).click();
  await page.getByRole('button', { name: '单选', exact: true }).click();
  await page.getByRole('button', { name: '改错', exact: true }).click();
  await page.getByRole('button', { name: '篇章', exact: true }).click();
  await page.getByRole('button', { name: '10', exact: true }).click();
  await page.getByRole('button', { name: /开始出题/ }).click();
  let wroteWrong = false;
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    await page.locator('#g-answer, button.fix-token').or(page.getByText('本组结果')).first().waitFor({ timeout: 15000 });
    if (await page.locator('text=本组结果').count()) break;
    const it = await currentMock();
    assert(it, '找不到当前题目对应的模拟题');
    if (it.format === 'fix') {
      await page.locator(`button.fix-token[data-token="${it.answers[0]}"]`).click();
      await page.fill('#fix-answer', it.answers[1]);
      await page.keyboard.press('Enter');
    } else if (it.format === 'cloze') {
      for (let k = 0; k < it.answers.length; k++) await page.getByLabel(`第 ${k + 1} 空`).fill(it.answers[k]);
      await page.getByLabel(`第 ${it.answers.length} 空`).press('Enter');
    } else {
      // 第一道填空故意写错，看划掉 + 正确答案浮上来
      await page.fill('#g-answer', wroteWrong ? it.answers[0] : 'a');
      await page.keyboard.press('Enter');
    }
    await waitJudged();
    if (i === 0) {
      // 这题有问题：选一个原因 → 已标记，题目以后不再出
      await page.getByRole('button', { name: '报告问题' }).click();
      await page.getByRole('group', { name: '这题有什么问题' }).waitFor();
      await shot('12-grammar-flag');
      await page.getByRole('button', { name: '答案错了', exact: true }).click();
      await page.waitForSelector('text=已标记');
      const flags = await S(() => [...window.__xiyu.store.aiFlags.values()]);
      assert(flags.length === 1 && flags[0].reason === '答案错了' && flags[0].fp, `标记没记下：${JSON.stringify(flags)}`);
    }
    if (!seen.has(it.format)) {
      seen.add(it.format);
      await page.waitForTimeout(900);
      await shot(`12-grammar-${it.format}${it.format === 'fill' && !wroteWrong ? '-wrong' : ''}`);
    }
    if (it.format === 'fill') wroteWrong = true;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
  }
  await page.waitForSelector('text=本组结果');
  assert(seen.has('fill') && seen.has('fix') && seen.has('cloze'), `题型没覆盖全：${[...seen].join(',')}`);

  log('语法练习：错题原题重练');
  await page.goto(`${url}#/grammar`);
  await page.waitForSelector('text=开始出题');
  await begin(page.getByRole('button', { name: /重练错题/ }));
  await page.waitForSelector('main p[lang=es]');
  await page.waitForTimeout(500);
  await shot('12-grammar-replay');
  await page.getByRole('button', { name: '退出练习' }).click();
  await page.waitForSelector('text=开始出题');

  log('语法 · 期末模拟：题库空时提示导入；导入 15 套后第 2 套全选正确答案得 40 / 40（不调 AI）');
  await page.getByRole('radio', { name: '期末模拟' }).click();
  await page.waitForSelector('text=题库里没有期末语法');
  await page.waitForTimeout(600);
  await shot('15-final-empty');
  await page.goto(`${url}#/library`);
  const fgFile = fs.readFileSync(path.join(root, 'data/期末语法-15套.json'));
  await page.locator('[data-testid=import-file]').setInputFiles({ name: '期末语法-15套.json', mimeType: 'application/json', buffer: fgFile });
  await page.waitForSelector('text=/已导入 15 套/');
  await page.goto(`${url}#/grammar`);
  await page.getByRole('radio', { name: '第 2 套' }).click();
  await page.waitForTimeout(400);
  await shot('15-final-start');
  await page.getByRole('button', { name: /开始第 2 套/ }).click();
  await page.waitForSelector('[aria-label="答题卡"]');
  await page.waitForSelector('#q-40');
  const finalAnswers = await S(() => {
    const e = window.__xiyu.getExam?.() ?? null;
    return e ? e.sections.flatMap((s) => s.items.map((it) => it.gaps[0].answer)) : null;
  });
  assert(finalAnswers?.length === 40, '期末卷题目没出来');
  {
    const groups = page.locator('[role=radiogroup][aria-label^="第 "]');
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (let i = 0; i < 40; i++) await groups.nth(i).locator('button[role=radio]', { has: page.locator('span[lang=es]', { hasText: new RegExp(`^${esc(finalAnswers[i])}$`) }) }).click();
  }
  await shot('15-final-paper');
  await page.getByRole('button', { name: '交卷' }).first().click();
  const sure = page.getByRole('button', { name: '交卷' }).last();
  if (await sure.isVisible().catch(() => false)) await sure.click();
  await page.waitForURL(/#\/result\//);
  await page.waitForTimeout(2000);
  await shot('15-final-report');
  assert((await page.locator('main').innerText()).includes('40 / 40 题正确'), '期末卷全对没有 40 / 40');
  const fgRec = await S(() => window.__xiyu.bank.get('fg:es3-2')?.attempts.at(-1));
  assert(fgRec?.right === 40 && fgRec.total === 40, `题库里第 2 套的作答记录不对：${JSON.stringify(fgRec)}`);
  assert(await page.getByRole('button', { name: '开始第 3 套' }).isVisible(), '成绩单应能开始下一套');
  await page.goto(`${url}#/grammar`);
  await page.waitForSelector('text=卷面');

  log('模拟考试：专四卷（三部分并行出题，篇章审题有分歧时整篇重出）');
  await page.getByRole('radio', { name: '模拟考试' }).click();
  await page.waitForSelector('text=卷面');
  await page.getByRole('radio', { name: /专四卷/ }).click();
  await page.waitForTimeout(500);
  await shot('16-exam-start');
  await page.getByRole('button', { name: /开始一套专四卷/ }).click();
  await page.waitForSelector('[aria-label="答题卡"]');
  // 单项选择：等 10 题都出好，每题选第一个选项（mock 的正确答案是 venga）
  await page.waitForFunction(() => document.querySelectorAll('[role=radiogroup][aria-label^="第 "] ').length >= 10, null, { timeout: 30000 });
  await page.waitForSelector('#q-11', { timeout: 30000 });
  await page.waitForSelector('#q-56', { timeout: 30000 });
  await page.waitForTimeout(300);
  await shot('17-exam-paper');
  for (let no = 1; no <= 10; no++) await page.getByRole('radiogroup', { name: `第 ${no} 题` }).getByRole('radio', { name: /venga/ }).click();
  // 冠词与介词：点开第 11 空，依次在浮条里选 a（选完自动跳下一空）
  await page.locator('#q-11').click();
  for (let k = 0; k < 16; k++) await page.getByRole('radiogroup', { name: /空的选项/ }).getByRole('radio', { name: /^[A-D]\s*a$/ }).click();
  // 动词变位：前 5 空写对，第 6 空写错，其余不答
  for (let no = 27; no <= 31; no++) await page.getByLabel(`第 ${no} 空`).fill('llegó');
  await page.getByLabel('第 32 空').fill('llegaba');
  const sheet = await page.locator('[aria-label="答题卡"] .tabular').first().innerText();
  assert(sheet.replace(/\s/g, '') === '32/56', `答题卡计数不对：${sheet}`);
  await shot('17-exam-answered');
  // 离开再回来，作答还在
  await page.getByRole('button', { name: '离开考试' }).click();
  await page.waitForSelector('text=继续作答');
  await page.getByRole('button', { name: /继续作答/ }).click();
  await page.waitForSelector('[aria-label="答题卡"]');
  await page.getByRole('button', { name: '交卷' }).click();
  await page.waitForSelector('dialog[open]');
  await page.locator('dialog[open]').getByRole('button', { name: '交卷' }).click();
  await page.waitForSelector('text=做错的题');
  await page.waitForTimeout(1600);
  const examScore = await S(() => window.__xiyu.store.sessions.find((x) => x.exam)?.exam);
  assert(examScore && examScore.max === 33 && examScore.score === 10 + 8 + 2.5, `模拟考试判分不对：${JSON.stringify(examScore && { score: examScore.score, max: examScore.max })}`);
  assert(passageVerifyCalls >= 5, `每篇短文都应审题（含返修后再审），审篇请求只有 ${passageVerifyCalls} 次`);
  assert(passageRepairCalls === 1, `有一个空没过审应当返修一次，实际 ${passageRepairCalls} 次`);
  await shot('18-exam-report');

  // ---------------------------------------------------------- 错题本 / 词库 / 设置
  log('错题本');
  await page.goto(`${url}#/mistakes`);
  await page.waitForSelector('button:has-text("重练")');
  await page.getByRole('tab', { name: /语法/ }).click();
  await page.waitForSelector('text=Pienso');
  await shot('13-mistakes');

  log('词库：导出再导入');
  await page.goto(`${url}#/library`);
  await page.waitForSelector('text=选择文件夹');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /导出 默认词库/ }).click()]);
  const libPath = path.join(shots, 'lib.json');
  await dl.saveAs(libPath);
  const exported = JSON.parse(fs.readFileSync(libPath, 'utf8'));
  assert(exported.format === 'xiyu-library' && exported.version === 2 && exported.lessons.length === 16, '导出的不是新格式词库');
  await page.locator('[data-testid=import-file]').setInputFiles(libPath);
  await page.waitForSelector('dialog[open]');
  await page.locator('dialog[open] input').fill('导回来的第二册');
  await page.getByRole('button', { name: '导入', exact: true }).click();
  await page.getByRole('radio', { name: '使用 导回来的第二册' }).waitFor();
  // 例句文件：按词 id 自动挂到对应的词库（这里和内置词库 id 一样，按文件里写的词库名区分）
  const exPath = path.join(shots, 'examples.json');
  fs.writeFileSync(exPath, JSON.stringify({ format: 'xiyu-examples', version: 1, library: '导回来的第二册', items: { '1-atareado': [{ es: 'Hoy estoy muy atareado.', cn: '我今天很忙。', w: 'atareado', sense: 0 }], '1-noviembre': [{ es: 'Mi cumpleaños es en noviembre.', cn: '我的生日在十一月。', w: 'noviembre' }] } }));
  await page.locator('[data-testid=import-file]').setInputFiles(exPath);
  await page.waitForSelector('text=/已为「导回来的第二册」导入 2 个词的 2 句例句/');
  // 导出的词库带着例句（ex），导回来的这本已经有 1,100 个词的例句；例句文件只替换了那两个词
  const exCopy = await S(() => { const st = window.__xiyu.store; const l = st.libraries.find((x) => x.name === '导回来的第二册'); return { n: st.exampleWords(l.id), a: st.examplesFor(l.id, '1-atareado')?.[0]?.es, b: st.examplesFor('default', '1-atareado')?.[0]?.es }; });
  assert(exCopy.n === 1100 && exCopy.a === 'Hoy estoy muy atareado.' && exCopy.b !== exCopy.a, `例句导入不对：${JSON.stringify(exCopy)}`);
  // 易混词文件：和例句一样单独导入，挂到默认词库（词 id 两本都对得上，按文件里写的词库名）
  const cfPath = path.join(shots, 'confuse.json');
  fs.copyFileSync(path.join(root, 'data', '易混词-第二册-1100词.json'), cfPath);
  await page.locator('[data-testid=import-file]').setInputFiles(cfPath);
  await page.waitForSelector('text=/已为「默认词库（第二册）」导入 1,100 个词的易混词/');
  await page.waitForSelector('text=/1,100 词有易混词/');
  const cf = await S(() => { const st = window.__xiyu.store; const l = st.libraries.find((x) => x.name === '导回来的第二册'); return { d: st.confusableWords('default'), copy: st.confusableWords(l.id), e: st.confusablesFor('default', '1-atareado') }; });
  assert(cf.d === 1100 && cf.copy === 0 && cf.e?.confuse?.length >= 3, `易混词导入不对：${JSON.stringify(cf)}`);
  await shot('14c-library-confuse');
  // 旧格式：转换时拿不准的地方导入前先给人看
  const oldPath = path.join(shots, 'old-lib.js');
  fs.writeFileSync(oldPath, 'window.VocabRawData = `\nLECCIÓN 1\nquedarle a uno bien (mal),穿戴合适,loc.,\nbueno/a,好,adj.,\nhola,你好,interj.,\n`;\nwindow.VerbRawData = ``;\n');
  await page.locator('[data-testid=import-file]').setInputFiles(oldPath);
  await page.waitForSelector('dialog[open] >> text=需要确认');
  await page.waitForSelector('dialog[open] >> text=quedarle a uno mal');
  await shot('14b-library-check');
  await page.getByRole('button', { name: '导入', exact: true }).click();
  await page.waitForSelector('dialog[open] input');
  await page.getByRole('button', { name: '导入', exact: true }).click();
  await page.getByRole('radio', { name: '使用 old-lib' }).waitFor();
  const oldLib = await S(() => { const l = window.__xiyu.store.libraries.find((x) => x.name === 'old-lib'); return l && { data: !!l.data, words: window.__xiyu.store.parsedLibrary(l).words.map((w) => w.acceptedEs) }; });
  assert(oldLib?.data && JSON.stringify(oldLib.words[1].sort()) === '["buena","bueno"]', `旧格式没转好：${JSON.stringify(oldLib)}`);
  await page.getByRole('radio', { name: '使用 导回来的第二册' }).click();
  // 单词默写：词库放在最前面，单选 / 多选
  await page.goto(`${url}#/vocab`);
  await page.waitForSelector('section[aria-label="词库"]');
  await page.getByRole('radiogroup', { name: '词库选择方式' }).getByRole('radio', { name: '多选' }).click();
  await page.locator('section[aria-label="词库"]').getByRole('button', { name: /默认词库/ }).click();
  await page.getByRole('radio', { name: /^按课/ }).click();
  await page.waitForSelector('h2:has-text("默认词库（第二册）")');
  assert((await page.locator('section[aria-label="词库"] [aria-pressed=true]').count()) === 2, '多选后应选中两本');
  await shot('05b-vocab-multi-lib');
  await begin(page.getByRole('button', { name: /开始默写/ }).first());
  await page.waitForSelector('#answer');
  const sub = await S(() => document.body.innerText);
  assert(sub.includes('导回来的第二册') && sub.includes('默认词库（第二册）'), '多选词库的题目副标题应列出两本');
  // 例句跨词库：这个词在自己的词库里没有例句时，用另一本里同一个词的
  c = await current();
  await S((q) => {
    const st = window.__xiyu.store;
    window.__exBackup = new Map(st.examples);
    const other = st.libraries.find((x) => x.id !== q.libId && (x.id === 'default' || x.name === '导回来的第二册'));
    const { [q.word.entryId]: _, ...rest } = st.examples.get(q.libId);
    st.examples.set(q.libId, rest);
    st.setExamples(other.id, { [q.word.entryId]: [{ es: `Otra frase con ${q.word.acceptedEs[0]} aquí.`, cn: '另一本书里的例句。', w: q.word.acceptedEs[0] }] });
  }, c.q);
  await page.fill('#answer', c.q.dir === 'cn_to_es' ? c.q.word.acceptedEs[0] : c.q.word.cn.split(/[，,；;]/)[0]);
  await page.keyboard.press('Enter');
  await page.waitForSelector('section[aria-label="例句"] >> text=另一本书里的例句。');
  await S(() => {
    const st = window.__xiyu.store;
    for (const [id, m] of window.__exBackup) st.setExamples(id, m);
  });
  await page.goto(`${url}#/vocab`);
  await page.getByRole('radiogroup', { name: '词库选择方式' }).getByRole('radio', { name: '单选' }).click();
  assert((await page.locator('section[aria-label="词库"] [aria-pressed=true]').count()) === 1, '单选只选中一本');
  await shot('14-library');

  log('设置：备份导出 / 导入');
  await page.goto(`${url}#/settings/data`);
  await page.waitForSelector('text=导出备份');
  const [bk] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /导出备份/ }).click()]);
  const bkPath = path.join(shots, 'backup.json');
  await bk.saveAs(bkPath);
  const backup = JSON.parse(fs.readFileSync(bkPath, 'utf8'));
  assert(backup.app === 'xiyu-assistant' && backup.cards.length > 10, '备份内容不完整');
  assert(!JSON.stringify(backup).includes('sk-test-123'), '备份里不该包含 API Key');
  await page.locator('[data-testid=backup-file]').setInputFiles(bkPath);
  await page.waitForSelector('text=已导入备份');
  await shot('15-settings');

  // ---------------------------------------------------------- 查词
  log('查词：未导入词典 → 导入 → 双击成绩单里的西语单词');
  const examId = await S(() => window.__xiyu.store.sessions.find((x) => x.exam)?.id);
  assert(examId, '找不到模拟考试记录');
  /** 在 lang="es" 的正文里找第一个出现的词，返回它的屏幕坐标 */
  const findWord = (words) =>
    page.evaluate((ws) => {
      const walker = document.createTreeWalker(document.querySelector('main') || document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const host = n.parentElement;
        if (!host?.closest('[lang="es"]') || host.closest('button, a, input')) continue;
        for (const w of ws) {
          const m = new RegExp(`(^|[^A-Za-zÁÉÍÓÚáéíóúñÑ])(${w})(?![A-Za-zÁÉÍÓÚáéíóúñÑ])`, 'i').exec(n.textContent || '');
          if (!m) continue;
          const r = document.createRange();
          const start = m.index + m[1].length;
          r.setStart(n, start);
          r.setEnd(n, start + m[2].length);
          host.scrollIntoView({ block: 'center' });
          const b = r.getBoundingClientRect();
          return { word: m[2], x: b.left + b.width / 2, y: b.top + b.height / 2 };
        }
      }
      return null;
    }, words);
  await page.goto(`${url}#/result/${examId}`);
  await page.waitForTimeout(900);
  let hit = await findWord(['tarde', 'día', 'posible', 'boda']);
  assert(hit, '成绩单里没有可查的西语单词');
  await page.mouse.dblclick(hit.x, hit.y);
  await page.getByRole('dialog', { name: `${hit.word} 的释义` }).waitFor();
  assert(await page.getByRole('button', { name: '导入词典' }).isVisible(), '未导入词典时应提示导入');
  await page.keyboard.press('Escape');
  await page.goto(`${url}#/library`);
  await page.getByTestId('import-file').setInputFiles([path.join(root, 'tests/fixtures/es-zh.sample.json'), path.join(root, 'tests/fixtures/es-forms.sample.json')]);
  await page.waitForSelector('text=已导入词典 11 词、变形表 5 条');

  log('听力语音：默认走出题的中转站，自动识别出 OpenAI chat 格式，双人对话逐句合成后拼接');
  await page.goto(`${url}#/settings/voice`);
  await page.getByRole('radiogroup', { name: '语音接口' }).getByRole('radio', { name: '与 AI 接口相同' }).waitFor();
  await page.getByRole('button', { name: '试听对话' }).click();
  await page.waitForSelector('text=/试听成功 · OpenAI 兼容/', { timeout: 20000 });
  assert(relayTts[0] === 'native' && relayTts.filter((x) => x.startsWith('chat:')).length === 3 && relayTts.some((x) => x.startsWith('chat:Kore:Bearer ')), `中转站语音请求不对：${relayTts.join(' | ')}`);
  await page.locator('[data-testid=tts-audio]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot('15a0-tts-relay');
  await page.getByRole('button', { name: /^保存$/ }).last().click();
  const relaySaved = await S(() => window.__xiyu.store.settings.tts);
  assert(relaySaved.via === 'ai' && relaySaved.detected === 'openai-chat', `没记住识别出的格式：${JSON.stringify({ via: relaySaved.via, detected: relaySaved.detected })}`);

  log('听力语音：Fish Audio（走 /compat 的 OpenAI 语音接口，声线换成填的 ID，流式 WAV）');
  await page.getByRole('radiogroup', { name: '语音接口' }).getByRole('radio', { name: '单独设置' }).click();
  const fishReqs = [];
  await page.route('https://api.fish.audio/**', async (route) => {
    const req = route.request();
    fishReqs.push({ url: req.url(), auth: req.headers()['authorization'], body: JSON.parse(req.postData() || '{}') });
    const n = 44100 * 0.4 * 2;
    const b = Buffer.alloc(44 + n);
    b.write('RIFF', 0); b.writeUInt32LE(0xffffffff, 4); b.write('WAVE', 8); b.write('fmt ', 12);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(0xffffffff, 40);
    await route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' }, body: b });
  });
  await page.fill('#tts-key', 'fish-e2e');
  await page.getByPlaceholder('Google 官方接口').fill('https://api.fish.audio');
  assert(await page.locator('input[list=tts-models]').inputValue() === 'fish-audio/s2.1-pro', '填了 Fish 地址后模型名没换');
  await page.getByTestId('voice-m').fill('m-voice-1, m-voice-2');
  await page.getByTestId('voice-f').fill('f-voice-1');
  await page.getByRole('button', { name: '试听对话' }).click();
  await page.waitForSelector('text=/试听成功 · OpenAI 语音接口/');
  const fv = fishReqs.map((r) => r.body.voice);
  assert(fishReqs.length === 3 && fishReqs.every((r) => r.url === 'https://api.fish.audio/compat/v1/audio/speech' && r.auth === 'Bearer fish-e2e' && r.body.model === 'fish-audio/s2.1-pro') && fv[0] === fv[2] && /^m-voice-/.test(fv[0]) && fv[1] === 'f-voice-1', `Fish 请求不对：${JSON.stringify(fishReqs.map((r) => [r.url, r.body.model, r.body.voice]))}`);
  await page.getByTestId('voice-f').scrollIntoViewIfNeeded();
  await shot('15a1-tts-fish');
  await page.unroute('https://api.fish.audio/**');

  log('听力语音：单独填 Key 和地址（模拟 Gemini 原生接口）');
  const ttsBodies = [];
  await page.route('https://tts.mock.test/**', async (route) => {
    const req = route.request();
    ttsBodies.push({ url: req.url(), key: req.headers()['x-goog-api-key'], body: JSON.parse(req.postData() || '{}') });
    // 0.6 秒静音 WAV（24 kHz / 16 位 / 单声道）
    const n = 24000 * 0.6 * 2;
    const b = Buffer.alloc(44 + n);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n, 40);
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: b.toString('base64') } }] }, finishReason: 'STOP' }] }) });
  });
  await page.fill('#tts-key', 'AIza-e2e');
  await page.getByPlaceholder('Google 官方接口').fill('https://tts.mock.test');
  await page.getByRole('button', { name: '试听对话' }).click();
  await page.waitForSelector('text=试听成功');
  assert(await page.getByTestId('tts-audio').count() === 1, '试听后应出现播放器');
  const tb = ttsBodies[0];
  assert(tb && tb.key === 'AIza-e2e' && /\/v1beta\/models\/gemini-3\.8-flash-tts:generateContent$/.test(tb.url), `TTS 请求不对：${JSON.stringify(tb && { url: tb.url, key: tb.key })}`);
  assert(tb.body.generationConfig.speechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs.length === 2 && tb.body.contents[0].parts.every((p) => p.speech_metadata?.speaker), '双人对话请求体不对');
  await page.locator('#tts-key').scrollIntoViewIfNeeded();
  await shot('15a-tts');
  await page.getByRole('button', { name: /^保存$/ }).last().click();
  const ttsSaved = await S(() => window.__xiyu.store.settings.tts);
  assert(ttsSaved.apiKey === 'AIza-e2e' && ttsSaved.baseUrl === 'https://tts.mock.test', 'TTS 设置没保存');
  const backupKey = await S(() => JSON.stringify(window.__xiyu.store.exportBackup()).includes('AIza-e2e'));
  assert(!backupKey, '备份里不该包含 TTS Key');
  await page.goto(`${url}#/result/${examId}`);
  await page.waitForTimeout(900);
  hit = await findWord(['llegó']);
  assert(hit, '成绩单里没有词典收录的词');
  await page.mouse.dblclick(hit.x, hit.y);
  const card = page.getByRole('dialog', { name: `${hit.word} 的释义` });
  await card.waitFor();
  await page.waitForTimeout(500);
  const cardText = await card.innerText();
  assert(/简单过去时 · 第三人称单数/.test(cardText) && /到达/.test(cardText) && /Wiktionary/.test(cardText), `查词卡内容不对：${cardText}`);
  await shot('15b-lookup');
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached', timeout: 1500 }).catch(() => assert(false, 'Esc 没关掉查词卡'));

  // ---------------------------------------------------------- 听力
  log('听力：A2 考试（并行出题 + 审题 + 合成，放音频，三种题型作答，交卷复盘）');
  await page.goto(`${url}#/listen`);
  await page.getByRole('radio', { name: /^A2/ }).click();
  await page.getByRole('radio', { name: '考试' }).click();
  await page.waitForTimeout(500);
  await shot('19a-listen-start');
  await page.getByRole('button', { name: /开始 A2 听力/ }).click();
  await page.waitForSelector('text=DELE A2 · 听力');
  await page.waitForTimeout(400);
  await shot('19b-listen-prep');
  await page.waitForSelector('text=全部就绪', { timeout: 60000 });
  await page.getByRole('button', { name: '开始作答' }).click();
  await page.waitForSelector('text=Va a escuchar seis conversaciones');
  await page.getByRole('button', { name: '开始播放' }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="播放"]')?.textContent?.includes('第 1 遍'), null, { timeout: 15000 });
  await page.waitForTimeout(250);
  await shot('19c-listen-playing');
  // 三选一：每题选 b
  for (let i = 1; i <= 6; i++) await page.getByRole('radiogroup', { name: `第 ${i} 题` }).getByRole('radio').nth(1).click();
  await page.waitForSelector('text=本部分已放完', { timeout: 60000 });
  const finished = await page.evaluate(() => document.querySelector('[aria-label="播放"]')?.textContent || '');
  assert(!/开始播放|从头再听/.test(finished), '考试模式放完后不应该能再听');
  // 配对：男 / 女 / 都不是
  await page.getByRole('button', { name: 'T3', exact: true }).click();
  await page.waitForSelector('text=Va a escuchar una conversación');
  for (let i = 0; i < 6; i++) await page.getByRole('radio', { name: `${13 + i} · ${'ABC'[i % 3]}` }).click();
  await shot('19d-listen-speaker');
  // 句子配对：给 7 条留言各配一句
  await page.getByRole('button', { name: 'T4', exact: true }).click();
  await page.waitForSelector('text=Va a escuchar siete mensajes');
  for (let k = 0; k < 7; k++) await page.locator('[aria-label="Enunciados"] button').nth(k).click();
  await page.waitForTimeout(300);
  await shot('19e-listen-bank');
  const lsAnswered = await page.evaluate(() => document.querySelector('aside[aria-label="答题卡"]')?.textContent || '');
  assert(/19 \/ 25/.test(lsAnswered), `答题卡计数不对：${lsAnswered.slice(0, 40)}`);
  await page.getByRole('button', { name: '交卷' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: '交卷' }).click();
  await page.waitForSelector('text=逐题复盘');
  await page.waitForTimeout(1600);
  await shot('19f-listen-report');
  const ls = await S(() => window.__xiyu.store.sessions.find((x) => x.listen));
  assert(ls && ls.listen.total === 25 && ls.listen.tasks.length === 4 && ls.listen.qs.filter((q) => q.user != null).length === 19, `听力成绩记录不对：${JSON.stringify(ls && { total: ls.listen.total, n: ls.listen.tasks.length })}`);
  await page.getByRole('button', { name: '重听这段' }).first().click();
  await page.waitForSelector('text=正在重听', { timeout: 5000 });
  log('听力：B1 练习做到一半刷新，卷子还在');
  await page.goto(`${url}#/listen`);
  await page.getByRole('radio', { name: /^B1/ }).click();
  await page.getByRole('radio', { name: '练习' }).click();
  await page.getByRole('radio', { name: '拉美混合' }).click();
  await page.getByRole('button', { name: /开始 B1 听力/ }).click();
  // 有一部分就绪就刷新（全部就绪时按钮文字是“开始”，两种都算）
  await page.waitForSelector('text=/全部就绪|开始 T\\d/', { timeout: 60000 });
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForSelector('text=DELE B1 · 听力', { timeout: 10000 });
  await page.waitForSelector('text=全部就绪', { timeout: 60000 });
  await page.getByRole('button', { name: '开始作答' }).click();
  await page.getByRole('button', { name: '开始播放' }).click();
  await page.waitForSelector('text=重听这段', { timeout: 10000 });
  await page.getByRole('button', { name: '0.85×' }).click();
  await page.waitForTimeout(200);
  await shot('19g-listen-practice');
  await page.goto(`${url}#/listen`);
  await page.getByRole('button', { name: '放弃并重新生成' }).waitFor();

  // ---------------------------------------------------------- 期末听力
  log('期末听力：导入 6 套，第 4 套考试（合成录音，听力理解 → 听译 → 听写自动接着放，交卷，AI 批改听译 + 自评，听写扣分）');
  const finalFile = JSON.parse(fs.readFileSync(path.join(root, 'data/期末听力-12套.json'), 'utf8'));
  const set4 = finalFile.entries.find((e) => e.set === 4).content;
  await page.goto(`${url}#/listen`);
  await page.getByRole('radiogroup', { name: '卷种' }).getByRole('radio', { name: '期末' }).click();
  await page.waitForSelector('text=题库里没有期末听力');
  assert(await S(() => window.__xiyu.store.settings.listen.view) === 'final', '切到期末应记住');
  await page.goto(`${url}#/library`);
  await page.locator('[data-testid=import-file]').setInputFiles({ name: 'final.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(finalFile)) });
  await page.waitForSelector('text=/已导入 6 套/');
  await page.goto(`${url}#/listen`);
  await page.waitForSelector('text=第 4 套');
  assert((await page.getByRole('radiogroup', { name: '套' }).getByRole('radio').count()) === 6, '应有 6 套');
  assert((await page.getByRole('radio', { name: '第 1 套，备用' }).count()) === 1, '第 1 套应标备用');
  await page.getByRole('radio', { name: '第 4 套', exact: true }).click();
  await page.getByRole('radio', { name: '考试' }).click();
  await page.waitForTimeout(400);
  await shot('19h-final-start');
  const finalTtsFrom = ttsBodies.length;
  await page.getByRole('button', { name: /开始第 4 套/ }).click();
  await page.getByRole('button', { name: '开始播放' }).waitFor({ timeout: 30000 });
  assert(ttsBodies.length - finalTtsFrom >= 2, '第一部分的 2 段录音应已合成');
  await page.getByRole('button', { name: '开始播放' }).click();
  for (let i = 0; i < 10; i++) {
    const k = i === 7 ? (set4.mc.qs[i].answer + 1) % 3 : set4.mc.qs[i].answer;
    await page.getByRole('radiogroup', { name: `第 ${i + 1} 题`, exact: true }).getByRole('radio').nth(k).click();
  }
  await shot('19i-final-mc');
  // 考试：听力理解放完自动进入听译并开始播放
  await page.getByLabel('第 63 题译文').waitFor({ timeout: 30000 });
  await page.getByLabel('第 63 题译文').fill('En cuanto el gobernador supo que el visitante era un enviado del rey, sonrió y le ofreció el mejor asiento.');
  await page.getByLabel('第 64 题译文').fill('Noé soltó otra paloma');
  await shot('19j-final-ty');
  await page.locator('#dictado').waitFor({ timeout: 30000 });
  const ref = set4.dc.text;
  const typed = ref.replace('treinta', 'trenta').replace('abría', 'abria').replace('por el contrario,', 'por el contrario').replace('Una tarde,', 'Una tarde').replace('sencilla', 'sensilla').replace('preguntó', 'pregunto').replace('cómo', 'como');
  await page.locator('#dictado').fill(typed);
  await shot('19k-final-dictado');
  await page.waitForSelector('text=本部分已放完', { timeout: 60000 });
  const allTts = ttsBodies.slice(finalTtsFrom).map((b) => JSON.stringify(b.body));
  assert(allTts.length === 2 + 3 + 1 + set4.dc.chunks.length, `合成段数不对：${allTts.length}`);
  assert(allTts.some((b) => b.includes('Mandarin') && b.includes('总督')), '听译应合成中文');
  assert(allTts.some((b) => b.includes('punto y seguido')), '逐段听写应读出标点');
  await page.getByRole('button', { name: '交卷' }).click();
  await page.waitForSelector('dialog[open]');
  await page.locator('dialog[open]').getByRole('button', { name: '交卷' }).click();
  await page.getByRole('heading', { name: /第 4 套 · 听力 · 成绩$/ }).waitFor({ timeout: 10000 });
  // AI 批改两句（mock 都给 2 分），空着的 0 分
  await page.waitForFunction(() => window.__xiyu.store.sessions.find((x) => x.final)?.final.ty.every((t) => t.score != null), null, { timeout: 15000 });
  let fr = await S(() => window.__xiyu.store.sessions.find((x) => x.final).final);
  assert(fr.mc.right === 9 && fr.dc.res.score === 7.75 && fr.ty.map((t) => t.score).join(',') === '2,2,0' && fr.score === 20.75 && fr.max === 26, `期末成绩不对：${JSON.stringify({ mc: fr.mc.right, dc: fr.dc.res.score, ty: fr.ty.map((t) => t.score), score: fr.score })}`);
  await page.waitForTimeout(500);
  await shot('19l-final-report');
  await page.getByRole('button', { name: '自评', exact: true }).nth(1).click();
  await page.getByRole('radiogroup', { name: '第 64 题自评' }).getByRole('radio', { name: '1', exact: true }).click();
  fr = await S(() => window.__xiyu.store.sessions.find((x) => x.final).final);
  assert(fr.score === 19.75 && fr.ty[1].by === 'self', `自评后总分不对：${fr.score}`);
  await page.locator('#part-dc').scrollIntoViewIfNeeded();
  await shot('19m-final-dictado-diff');
  const bankFinal = await S(() => window.__xiyu.bank?.get?.('f:es3-4')?.audio || null);
  if (bankFinal) assert(Object.keys(bankFinal).length === 25, '录音应存回题库');
  await page.getByRole('button', { name: '回到听力' }).click();
  // 做完一套回来，默认停在下一套没做过的
  await page.getByRole('radio', { name: '第 4 套', exact: true }).waitFor();
  assert((await page.getByRole('radio', { name: '第 4 套', exact: true }).getAttribute('aria-checked')) === 'false', '做完的那套不该还是默认选中');
  await page.getByRole('radio', { name: '第 4 套', exact: true }).click();
  await page.waitForSelector('text=录音已合成');
  await shot('19n-final-start-after');

  log('期末听力：重新合成一套的录音；练习中某段录音坏了 → 停下 → 重新合成这段 → 继续');
  await page.getByRole('button', { name: '重新合成', exact: true }).click();
  await page.locator('dialog[open]').getByRole('button', { name: '重新合成' }).click();
  await page.waitForSelector('text=首次需合成录音');
  assert(Object.keys(await S(() => window.__xiyu.bank.get('f:es3-4').audio)).length === 0, '重新合成应删掉这一套的录音');
  await page.getByRole('radio', { name: '练习' }).click();
  const before = ttsBodies.length;
  await page.getByRole('button', { name: /开始第 4 套/ }).click();
  await page.getByRole('button', { name: '开始播放' }).waitFor({ timeout: 30000 });
  assert(ttsBodies.length - before >= 2, '删掉后应重新合成');
  const seg0 = set4.mc.segments[0].id;
  // 弄坏第一段录音：放不出来
  await S((id) => window.__xiyu.bank.putClip('f:es3-4', id, { wav: new Uint8Array(64).fill(7), seconds: 3 }), seg0);
  await page.getByRole('button', { name: '开始播放' }).click();
  await page.getByTestId('clip-error').waitFor({ timeout: 30000 });
  await page.waitForSelector('text=这段录音无法播放');
  await shot('19o-final-clip-error');
  const before2 = ttsBodies.length;
  await page.getByTestId('clip-error').getByRole('button', { name: '重新合成' }).click();
  await page.waitForSelector('text=已重新合成', { timeout: 30000 });
  assert(ttsBodies.length - before2 === 1, `只应重新合成坏掉的这一段：${ttsBodies.length - before2}`);
  await page.getByRole('button', { name: '继续' }).click();
  await page.getByRole('button', { name: /重听这段/ }).waitFor({ timeout: 10000 });
  assert(await page.getByTestId('clip-error').count() === 0, '继续后提示应消失');
  // 浏览器拦下播放：说明原因、停在原地，不能一路空放到“本部分已放完”
  await S(() => {
    window.__play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      return this.src.startsWith('data:') ? window.__play.call(this) : Promise.reject(new DOMException('x', 'NotAllowedError'));
    };
  });
  await page.getByRole('button', { name: /重听这段/ }).click();
  await page.waitForSelector('text=浏览器拦截了播放', { timeout: 10000 });
  await page.waitForTimeout(600);
  assert((await page.getByText('本部分已放完').count()) === 0, '播放被拦时不该当成放完');
  await S(() => void (HTMLMediaElement.prototype.play = window.__play));
  await page.getByRole('button', { name: '继续' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=clip-error]'));
  await page.getByRole('button', { name: '离开' }).click();
  await page.getByRole('radiogroup', { name: '卷种' }).waitFor();

  log('录音：浏览器放不了 Ogg（部分 Safari）时新录音存 WAV，已存的 Ogg 现解成 WAV 播放');
  {
    const mkwav = (rate, secs) => {
      const n = Math.round(rate * secs), b = Buffer.alloc(44 + n * 2);
      b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
      b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
      for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * 8000), 44 + i * 2);
      return [...b];
    };
    const oggBytes = await S(async (w) => {
      const b = window.__xiyu.bank;
      await b.putClip('f:es3-4', 'probe-ogg', { wav: new Uint8Array(w), seconds: 4.2 });
      const c = await b.getClip('f:es3-4', 'probe-ogg');
      await b.dropClips('f:es3-4', ['probe-ogg']);
      return c.ogg ? [...c.ogg] : null;
    }, mkwav(44100, 4.2));
    assert(oggBytes?.length, '能放 Ogg 的浏览器应存成 Ogg');
    const ctx2 = await browser.newContext();
    await ctx2.addInitScript(() => {
      const o = HTMLMediaElement.prototype.canPlayType;
      HTMLMediaElement.prototype.canPlayType = function (t) {
        return /ogg/i.test(t) ? '' : o.call(this, t);
      };
    });
    const p2 = await ctx2.newPage();
    await p2.goto(`${url}#/library`);
    await p2.locator('[data-testid=import-file]').setInputFiles({ name: 'final.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(finalFile)) });
    await p2.waitForSelector('text=/已导入 6 套/');
    const r2 = await p2.evaluate(async ([w, ogg]) => {
      const b = window.__xiyu.bank;
      await b.putClip('f:es3-4', 'new', { wav: new Uint8Array(w), seconds: 3 });
      const n = await b.getClip('f:es3-4', 'new');
      await b.putClip('f:es3-4', 'old', { ogg: new Uint8Array(ogg), seconds: 4.2 });
      const p = await b.getPlayableClip('f:es3-4', 'old');
      const dur = await new Promise((res) => {
        const a = new Audio();
        a.onloadedmetadata = () => res(a.duration);
        a.onerror = () => res(-1);
        a.src = URL.createObjectURL(new Blob([p.data], { type: p.type }));
      });
      return { stored: n.ogg ? 'ogg' : 'wav', type: p.type, dur };
    }, [mkwav(24000, 3), oggBytes]);
    assert(r2.stored === 'wav' && r2.type === 'audio/wav' && Math.abs(r2.dur - 4.2) < 0.05, `放不了 Ogg 时不对：${JSON.stringify(r2)}`);
    await ctx2.close();
  }
  await page.getByRole('radiogroup', { name: '卷种' }).getByRole('radio', { name: 'DELE' }).click();
  await page.getByRole('radio', { name: /^A2/ }).waitFor();

  // ---------------------------------------------------------- 阅读
  log('阅读：导入语料库，DELE B1 考试（真实文章 + AI 短文，配对 / 单选 / 段落还原作答，交卷复盘）');
  await page.goto(`${url}#/library`);
  await page.getByTestId('import-file').setInputFiles(path.join(root, 'tests/fixtures/corpus.sample.json'));
  await page.waitForSelector('#corpus-section >> text=/4 篇/', { timeout: 10000 });
  await page.goto(`${url}#/read`);
  await page.getByRole('radio', { name: /DELE B1/ }).click();
  await page.getByRole('radio', { name: '考试' }).click();
  await page.waitForSelector('text=/文章 4 篇/');
  await page.waitForTimeout(400);
  await shot('20a-read-start');
  await page.getByRole('button', { name: /开始.*阅读/ }).click();
  await page.waitForSelector('text=全部就绪', { timeout: 90000 });
  await page.waitForTimeout(300);
  await shot('20b-read-prep');
  await page.getByRole('button', { name: '开始作答' }).click();
  const tabs = page.locator('nav[aria-label="任务"] button');
  for (let i = 0; i < 6; i++) await page.getByRole('radio', { name: `${1 + i} · ${'ABCDEFGHI'[i]}` }).click();
  await tabs.nth(1).click();
  assert((await S(() => document.documentElement.dataset.nav)) === 'tab' && (await S(() => getComputedStyle(document.documentElement).getPropertyValue('--vt-dir').trim())) === '1', '阅读切到 T2 应走页内分页转场（往右）');
  for (let i = 7; i <= 12; i++) await page.getByRole('radiogroup', { name: `第 ${i} 题` }).getByRole('radio').first().click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(shots, '20c-read-passage.png') });
  await tabs.nth(3).click();
  for (let k = 0; k < 6; k++) await page.locator('[aria-label="片段"] button').nth(k).click();
  await page.waitForTimeout(300);
  await shot('20d-read-gapped');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '20e-read-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.getByRole('button', { name: '交卷' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: '交卷' }).click();
  await page.waitForSelector('text=逐题复盘');
  await page.waitForTimeout(1600);
  await shot('20f-read-report');
  const rs = await S(() => window.__xiyu.store.sessions.find((x) => x.read));
  assert(rs && rs.read.total === 30 && rs.read.tasks.length === 5 && rs.read.qs.filter((q) => q.user != null).length === 18 && rs.read.gen.corpus >= 1, `阅读成绩记录不对：${JSON.stringify(rs && { total: rs.read.total, n: rs.read.tasks.length, gen: rs.read.gen, answered: rs.read.qs.filter((q) => q.user != null).length })}`);

  log('阅读：选题型——专八只练 T3 段落还原（手机底部开始栏、只出这一部分、上次成绩）');
  await page.goto(`${url}#/read`);
  await page.getByRole('radio', { name: /专八/ }).click();
  await page.getByRole('radiogroup', { name: '范围' }).getByRole('radio', { name: '选题型' }).click();
  await page.waitForSelector('button:has-text("选择题型")');
  await page.getByRole('checkbox', { name: /T3 段落还原/ }).click();
  await page.waitForSelector('button:has-text("开始 T3")');
  await page.waitForTimeout(400);
  await shot('20g-read-pick');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '20h-read-pick-mobile.png') });
  assert(await page.getByTestId('mobile-start').isVisible(), '手机上应有底部开始栏');
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.getByRole('button', { name: /开始 T3/ }).click();
  await page.waitForSelector('text=全部就绪', { timeout: 90000 });
  await page.getByRole('button', { name: '开始作答' }).click();
  await page.waitForSelector('nav[aria-label="任务"]');
  const pickedTasks = await page.locator('nav[aria-label="任务"] button').count();
  assert(pickedTasks === 1, `选题型只应出 T3 一部分，实际 ${pickedTasks} 部分`);
  await page.goto(`${url}#/read`);
  await page.getByRole('radio', { name: /DELE B1/ }).click();
  await page.waitForSelector('text=/上次 \\d+\\/6/');

  log('模拟考试：短文用真实文章挖空');
  await page.goto(`${url}#/grammar`);
  await page.getByRole('radio', { name: '模拟考试' }).click();
  await page.getByRole('radio', { name: /专四卷/ }).click();
  await page.getByRole('radiogroup', { name: '短文来源' }).getByRole('radio', { name: '真实文章' }).click();
  await page.waitForSelector('text=/文章 4 篇/');
  await shot('21a-exam-corpus-start');
  await page.getByRole('button', { name: /开始一套专四卷/ }).first().click();
  await page.waitForSelector('#q-11', { timeout: 30000 });
  await page.waitForSelector('text=真实文章', { timeout: 30000 });
  await page.locator('#q-11').scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shots, '21b-exam-corpus-paper.png') });
  assert(await page.getByText('Autora de prueba').first().isVisible(), '真实文章挖空的短文没有显示出处');
  await page.getByRole('button', { name: '离开考试' }).click();

  log('翻译：中译西 5 句（写错一句看批改标注、写对一句、跳过一句，结束看成绩，出现重练）');
  await page.goto(`${url}#/translate`);
  await page.getByRole('radiogroup', { name: '方向' }).getByRole('radio', { name: '中译西' }).click();
  await page.getByRole('radiogroup', { name: '题量' }).getByRole('radio', { name: '5', exact: true }).click();
  await page.waitForTimeout(400);
  await shot('23a-translate-start');
  await page.getByRole('button', { name: /开始 5 题/ }).click();
  await page.waitForSelector('#trans-answer', { timeout: 30000 });
  await page.getByRole('button', { name: '提示' }).click();
  await page.fill('#trans-answer', 'Si no me lo recordabas, ya olvidaría este asunto.');
  await page.waitForTimeout(300);
  await shot('23b-translate-question');
  await page.keyboard.press('Shift+Enter');
  assert((await page.inputValue('#trans-answer')).endsWith('\n'), 'Shift + 回车应换行');
  await page.keyboard.press('Enter');
  await page.waitForSelector('section[aria-label="批改"]', { timeout: 15000 });
  assert(await page.locator('section[aria-label="批改"] del').count() > 0, '批改没有在译文上标出删改');
  assert((await S(() => document.documentElement.dataset.nav)) === 'judge', '批改回来应走判定转场');
  await page.waitForTimeout(500);
  await shot('23c-translate-feedback');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '23d-translate-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.keyboard.press('Enter');
  await page.waitForSelector('#trans-answer');
  assert((await S(() => document.documentElement.dataset.nav)) === 'card', '换下一句应走换题转场');
  await page.fill('#trans-answer', 'Si no me lo hubieras recordado ayer, ya me habría olvidado del asunto.');
  await page.getByRole('button', { name: '提交' }).click();
  await page.waitForSelector('section[aria-label="批改"] >> text=9.5');
  await page.getByRole('button', { name: /下一句/ }).click();
  await page.waitForSelector('#trans-answer');
  await page.getByRole('button', { name: '跳过' }).click();
  await page.waitForSelector('text=已跳过');
  await page.getByRole('button', { name: '结束练习' }).click();
  await page.waitForSelector('text=逐题复盘');
  await page.waitForTimeout(1200);
  await shot('23e-translate-report');
  const ts = await S(() => window.__xiyu.store.sessions.find((x) => x.translate));
  assert(ts && ts.translate.items.length === 3 && ts.translate.avg === 6.3 && ts.right === 1 && ts.items.length === 3, `翻译成绩记录不对：${JSON.stringify(ts && { n: ts.translate.items.length, avg: ts.translate.avg, right: ts.right })}`);
  await page.goto(`${url}#/translate`);
  await page.waitForSelector('text=重练未过关的 2 题');

  log('错题本：阅读 / 听力 / 翻译答错自动进来，做对的题手动收藏，筛选、重练（做对不移出）');
  const readWrong = rs.read.qs.filter((q) => q.user != null && !q.right).length;
  const listenWrong = ls.listen.qs.filter((q) => q.user != null && !q.right).length;
  const kinds = await S(() => { const n = { read: 0, listen: 0, trans: 0 }; for (const x of window.__xiyu.store.saved.values()) n[x.kind]++; return n; });
  assert(kinds.read === readWrong && kinds.listen === listenWrong && kinds.trans === 1, `错题本条数不对：${JSON.stringify({ kinds, readWrong, listenWrong })}`);
  await page.goto(`${url}#/result/${rs.id}`);
  await page.waitForSelector('text=逐题复盘');
  const more = page.getByRole('button', { name: /展开其余/ });
  if (await more.count()) await more.click();
  const okRow = page.locator('article', { hasText: '答对' }).first();
  await okRow.getByRole('button', { name: '收藏', exact: true }).click();
  await okRow.getByRole('button', { name: '已收藏' }).waitFor();
  await page.goto(`${url}#/mistakes`);
  await page.getByRole('tab', { name: /阅读/ }).click();
  await page.waitForSelector('text=/重练 \\d+ 题/');
  assert((await page.locator('main li').count()) === readWrong + 1, '阅读错题本条数应为答错 + 收藏');
  await page.getByRole('radiogroup', { name: '筛选' }).getByRole('radio', { name: '收藏' }).click();
  await page.waitForTimeout(300);
  assert((await page.locator('main li').count()) === 1, '筛选收藏应只剩 1 题');
  await page.getByRole('radiogroup', { name: '筛选' }).getByRole('radio', { name: '全部' }).click();
  await page.getByRole('button', { name: '原文' }).first().click();
  await page.waitForTimeout(400);
  await shot('24a-mistakes-read');
  await page.getByRole('button', { name: /^重练 \d+ 题$/ }).click();
  await page.waitForSelector('section[aria-label="题目"]');
  const savedBefore = await S(() => [...window.__xiyu.store.saved.values()].filter((x) => x.kind === "read").length);
  await page.locator('section[aria-label="题目"] [role=radio]').first().click();
  await page.waitForSelector('section[aria-live=polite]');
  await page.waitForTimeout(500);
  await shot('24b-redo-read');
  const savedAfter = await S(() => [...window.__xiyu.store.saved.values()].filter((x) => x.kind === "read"));
  assert(savedAfter.length === savedBefore && savedAfter.some((x) => x.last), '重练后应记一下结果、不移出');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '退出练习' }).click();
  await page.waitForSelector('[role=tab][aria-selected=true]:has-text("阅读")');
  await page.getByRole('tab', { name: /听力/ }).click();
  await page.getByRole('button', { name: '录音稿' }).first().click();
  await page.waitForTimeout(400);
  await shot('24c-mistakes-listen');
  await page.getByRole('tab', { name: /翻译/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, '24d-mistakes-mobile.png') });
  const tabsFit = await S(() => { const t = document.querySelector('[role=tablist][aria-label="错题类型"]'); return t && t.scrollWidth <= t.clientWidth + 1 && [...t.children].filter((c) => c.getAttribute('role') === 'tab').every((c) => c.offsetTop === t.querySelector('[role=tab]').offsetTop); });
  assert(tabsFit, '手机上错题类型应一行放下');
  await page.setViewportSize({ width: 1440, height: 960 });

  log('翻译 · 课内：导入课后翻译，选课次，自己对照（记住了 / 没记住）；AI 批改标出和课本不同的说法');
  {
    const BOOK = '现代西班牙语 第三册';
    const courseFile = {
      format: 'xiyu-bank', version: 1, kind: 'course', book: BOOK,
      entries: [
        { lesson: 1, no: 1, zh: '他昨天没来上课。', es: 'Ayer no vino a clase.', ref: 'book' },
        { lesson: 1, no: 2, zh: '我们明天见。', es: 'Nos vemos mañana.', ref: 'book' },
        { lesson: 2, no: 1, zh: '要是你早点告诉我，我就去车站接你了。', es: 'Si me lo hubieras dicho antes, habría ido a la estación a buscarte.', ref: 'book', alt: ['Si me lo hubieras dicho antes, habría ido a buscarte a la estación.'], note: '与过去事实相反的条件句' },
        { lesson: 2, no: 2, zh: '我希望你能来。', es: 'Espero que puedas venir.', ref: 'teacher' },
        { lesson: 3, no: 1, zh: '这本书很有意思。', es: 'Este libro es muy interesante.', ref: 'ai' },
        { lesson: 3, no: 2, zh: '', es: '缺中文，跳过' },
      ],
    };
    await page.goto(`${url}#/library`);
    await page.locator('[data-testid=import-file]').setInputFiles({ name: 'course.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(courseFile)) });
    await page.waitForSelector('text=/已导入 5 题/');
    const B2 = '西班牙语阅读 第二册';
    await page.locator('[data-testid=import-file]').setInputFiles({ name: 'course2.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...courseFile, book: B2, entries: [{ lesson: 4, no: 1, zh: '天气很好。', es: 'Hace buen tiempo.', ref: 'book' }, { lesson: 4, no: 2, zh: '我很累。', es: 'Estoy muy cansado.', ref: 'book' }] })) });
    await page.waitForSelector('text=/已导入 2 题/');
    await page.goto(`${url}#/translate`);
    await page.getByRole('radio', { name: '课内' }).click();
    // 两本书：和单词默写的词库一样单选 / 多选
    await page.getByRole('radiogroup', { name: '课本选择方式' }).getByRole('radio', { name: '多选' }).click();
    await page.getByRole('radiogroup', { name: '题量' }).getByRole('radio', { name: '全部' }).click();
    await page.getByRole('button', { name: /开始 7 句/ }).first().waitFor();
    assert(await page.getByRole('heading', { name: B2 }).count() === 1 && await page.getByRole('heading', { name: BOOK }).count() === 1, '多选两本书时每本一条课次');
    await shot('23f0-course-two-books');
    await page.getByRole('radiogroup', { name: '课本选择方式' }).getByRole('radio', { name: '单选' }).click();
    await page.getByRole('button', { name: new RegExp(BOOK) }).first().click();
    // 课次：点起点课再点终点课
    await page.getByRole('button', { name: /^第 1 课，/ }).click();
    await page.getByRole('button', { name: /^第 2 课，/ }).click();
    await page.getByRole('radio', { name: /自己对照/ }).click();
    await page.waitForSelector('text=第 1–2 课');
    await shot('23f-course-start');
    await page.getByRole('button', { name: /开始 4 句/ }).first().click();
    await page.waitForSelector('text=第 1 课 · 第 1 句');
    await page.fill('#trans-answer', 'Ayer no vino.');
    await page.getByRole('button', { name: /^对照/ }).click();
    await page.waitForSelector('section[aria-label="对照课本"]');
    assert(await page.locator('section[aria-label="对照课本"] ins').count() > 0, '对照课本应标出课本多出来的部分');
    await page.waitForTimeout(400);
    await shot('23g-course-reveal');
    // 判完直接到下一句
    await page.keyboard.press('2');
    await page.waitForSelector('text=第 1 课 · 第 2 句');
    await page.getByRole('button', { name: /^对照/ }).click();
    await page.waitForSelector('section[aria-label="对照课本"] >> text=没写');
    await page.keyboard.press('1');
    await page.waitForSelector('text=第 2 课 · 第 1 句');
    await page.getByRole('button', { name: '结束练习' }).click();
    await page.waitForSelector('text=逐题复盘');
    await page.waitForSelector('text=重练这组没过关的 1 句');
    await page.waitForTimeout(800);
    await shot('23h-course-report');
    const cs = await S(() => window.__xiyu.store.sessions.find((x) => x.translate?.course));
    assert(cs && cs.right === 1 && cs.total === 2 && cs.title === `课内翻译 · ${BOOK} 第 1–2 课`, `课内成绩不对：${JSON.stringify(cs && { right: cs.right, total: cs.total, title: cs.title })}`);
    const att = await S((b) => ['1:1', '1:2'].map((k) => window.__xiyu.bank.get(`c:${b}:${k}`).attempts.map((a) => a.right)), BOOK);
    assert(JSON.stringify(att) === '[[1],[0]]', `课内作答记录不对：${JSON.stringify(att)}`);
    // AI 批改：第 2 课没做对的
    await page.goto(`${url}#/translate`);
    const tile1 = await page.getByRole('button', { name: /^第 1 课，/ }).getAttribute('aria-label');
    assert(/做对 50%/.test(tile1), `第 1 课应显示做对 50%：${tile1}`);
    await page.getByRole('button', { name: /^第 2 课，/ }).click();
    await page.getByRole('button', { name: /^第 2 课，/ }).click();
    await page.getByRole('radio', { name: /AI 批改/ }).click();
    await page.getByRole('button', { name: /开始 2 句/ }).first().click();
    await page.waitForSelector('text=第 2 课 · 第 1 句');
    await page.fill('#trans-answer', 'Si me lo hubieras dicho antes, habría ido a la estación a recogerte.');
    await page.keyboard.press('Control+Enter');
    await page.waitForSelector('section[aria-label="批改"] >> text=9.5', { timeout: 15000 });
    await page.waitForSelector('section[aria-label="批改"] >> text=和课本不同');
    await page.waitForSelector('section[aria-label="批改"] >> text=课本译文');
    await page.waitForTimeout(400);
    await shot('23i-course-ai');
    await page.getByRole('button', { name: '结束练习' }).click();
    await page.waitForSelector('text=逐题复盘');
    await page.goto(`${url}#/translate`);
    await page.getByRole('radio', { name: '专四 / 专八' }).click();
    await page.waitForSelector('text=重练未过关的 2 题');
  }

  log('题库：出过的题都在（出题模型、作答记录、旧题补入），筛选、预览、勾选两题直接练（不调 AI）');
  const qb = await S(() => {
    const all = [...window.__xiyu.bank.entries.values()];
    const by = (k) => all.filter((e) => e.kind === k);
    return {
      grammar: by('grammar').length,
      passage: by('passage').length,
      listen: by('listen').length,
      read: by('read').length,
      trans: by('trans').length,
      old: all.filter((e) => e.old).length,
      mock: all.filter((e) => e.model === 'mock-model').length,
      audio: by('listen').filter((e) => Object.keys(e.audio).length === e.content.segments.length).length,
      tried: by('grammar').filter((e) => e.attempts.some((a) => a.ms > 0)).length,
      verifier: by('grammar').filter((e) => e.review === 'pass').length,
    };
  });
  log(`  ${JSON.stringify(qb)}`);
  assert(qb.grammar >= 8 && qb.passage >= 3 && qb.listen >= 4 && qb.read >= 2 && qb.trans >= 4 && qb.mock > 10 && qb.audio >= 4 && qb.tried > 0 && qb.verifier > 0 && qb.old >= 1, `题库不对：${JSON.stringify(qb)}`);
  await page.goto(`${url}#/bank`);
  await page.waitForSelector('[data-testid=bank-row]');
  await page.locator('[data-testid=bank-row]').filter({ hasText: '做过' }).first().locator('button[aria-pressed]').click();
  await page.waitForSelector('aside[aria-label="题目详情"] >> text=作答记录');
  await page.waitForTimeout(400);
  await shot('25a-bank');
  const allRows = await page.locator('[data-testid=bank-row]').count();
  await page.getByRole('button', { name: '更多筛选' }).click();
  await page.getByLabel('模型', { exact: true }).selectOption('-');
  await page.waitForTimeout(200);
  const oldRows = await page.locator('[data-testid=bank-row]').count();
  assert(oldRows >= 1 && oldRows < allRows, `按模型筛选不对：${oldRows} / ${allRows}`);
  await page.getByLabel('模型', { exact: true }).selectOption('all');
  // 按考点：选哪个就只剩那么多题
  const topicBox = page.getByLabel('考点', { exact: true });
  const topicN = Number((await topicBox.locator('option').nth(1).innerText()).match(/（(\d+)）$/)[1]);
  await topicBox.selectOption({ index: 1 });
  await page.waitForTimeout(200);
  assert((await page.locator('[data-testid=bank-row]').count()) === Math.min(60, topicN), `按考点筛选不对：${topicN}`);
  await topicBox.selectOption('all');
  await page.getByRole('radio', { name: '没做过' }).click();
  await page.waitForTimeout(200);
  const rows = page.locator('[data-testid=bank-row]');
  assert((await rows.count()) >= 2, '没做过的题不够两道');
  await rows.nth(0).getByRole('checkbox').click();
  await rows.nth(1).getByRole('checkbox').click();
  await page.waitForSelector('text=已选 2 题');
  await shot('25b-bank-selected');
  const callsBefore = aiCalls;
  await begin(page.getByRole('button', { name: '开始练习' }));
  await page.waitForURL(/#\/grammar\/quiz/);
  await page.waitForTimeout(600);
  assert(aiCalls === callsBefore, '从题库练不应调 AI 出题');
  const quizText = await page.evaluate(() => document.body.textContent || '');
  assert(/题库练习/.test(quizText), '题库练习的标题不对');
  // 听力页：预览能播放录音
  await page.goto(`${url}#/bank`);
  await page.getByRole('tab', { name: /听力/ }).click();
  await page.locator('[data-testid=bank-row]').first().locator('button[aria-pressed]').click();
  await page.waitForSelector('aside[aria-label="题目详情"] button[aria-label="播放这段"]');
  await shot('25c-bank-listen');

  log('出题方式：听力选“从题库挑”，整套直接从题库来（不调出题和语音接口），录音放回卷子');
  await page.goto(`${url}#/listen`);
  await page.getByRole('radio', { name: /^A2/ }).click();
  await page.getByRole('radio', { name: '从题库挑' }).click();
  await page.getByRole('radiogroup', { name: '范围' }).getByRole('radio', { name: '全部' }).click();
  // A2 交过一套：全对的那一部分 7 天内不再出，其余三部分从题库来
  await page.waitForSelector('[data-testid=source-line] >> text=题库只有 3 部分');
  await shot('25d-listen-source');
  const ttsBefore = relayTts.length;
  const genBefore = aiCalls;
  await page.getByRole('button', { name: /^开始 T\d \+ T\d \+ T\d/ }).first().click();
  await page.waitForSelector('text=全部就绪', { timeout: 20000 });
  assert(aiCalls === genBefore && relayTts.length === ttsBefore, `从题库出听力不应调接口：出题 ${aiCalls - genBefore}，语音 ${relayTts.length - ttsBefore}`);
  await page.getByRole('button', { name: '开始作答' }).click();
  await page.waitForSelector('text=Va a escuchar seis conversaciones');
  await page.getByRole('button', { name: '开始播放' }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="播放"]')?.textContent?.includes('第 1 遍'), null, { timeout: 15000 });
  await S(() => window.__xiyu.store.updateSettings({ listen: { src: { mode: 'ai', scope: 'new' } } }));

  log('资料库 · 题库：导出再导入（合并，不重复）');
  await page.goto(`${url}#/library`);
  await page.waitForSelector('#bank-section >> text=/\\d 题/');
  const bankN = await S(() => window.__xiyu.bank.entries.size);
  const [bankDl] = await Promise.all([page.waitForEvent('download'), page.locator('#bank-section').getByRole('button', { name: '导出题库' }).click()]);
  const bankJson = JSON.parse(fs.readFileSync(await bankDl.path(), 'utf8'));
  assert(bankJson.format === 'xiyu-bank' && bankJson.entries.length === bankN, `导出题库不对：${bankJson.entries?.length} / ${bankN}`);
  await page.locator('[data-testid=import-file]').setInputFiles({ name: 'bank.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bankJson)) });
  const bankSets = await S(() => window.__xiyu.bank.list('final').length + window.__xiyu.bank.list('fgram').length);
  await page.waitForSelector(`text=已导入 0 题，合并 ${bankN - bankSets} 题的作答记录`);
  assert((await S(() => window.__xiyu.bank.entries.size)) === bankN, '重复导入不应多出题');
  await page.locator('#bank-section').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, '25e-bank-settings.png') });

  log('自动存档：选文件夹（用浏览器私有存储代替），自动写入备份、按月练习记录、错题本');
  // 本地打开的页面用不了浏览器私有存储，这里用内存里的假文件夹代替用户选的文件夹
  await page.addInitScript(FAKE_FOLDER);
  await page.goto(`${url}#/settings/data`);
  await page.reload();
  await page.getByRole('button', { name: '选择存档文件夹' }).click();
  await page.waitForSelector('[data-testid=auto-archive] >> text=/写入/', { timeout: 15000 });
  await page.locator('[data-testid=auto-archive]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '22-auto-archive.png') });
  const arch = await page.evaluate(() => {
    const root = window.__archiveRoot;
    const bk = root.dirs.get('备份');
    const rec = root.dirs.get('练习记录');
    const recNames = [...rec.files.keys()].sort();
    const backups = [...bk.files.keys()].sort();
    return { root: [...root.dirs.keys(), ...root.files.keys()], backups, recNames, rec: rec.files.get(recNames[recNames.length - 1]), mistakes: root.files.get('错题本.md'), backup: JSON.parse(bk.files.get(backups[0])) };
  });
  // 听力录音：最近的听力每套一个文件夹，每段一个 .ogg（Opus），附录音稿；真的能解码、时长对得上（模拟语音每段 0.6 秒）
  const audio = await page.evaluate(async () => {
    const parent = window.__archiveRoot.dirs.get('听力录音');
    if (!parent) return null;
    const [folder, dir] = [...parent.dirs.entries()][0];
    const names = [...dir.files.keys()].sort();
    const first = names.find((n) => /\.(ogg|wav)$/.test(n));
    const bytes = dir.files.get(first);
    const ctx = new OfflineAudioContext(1, 48000, 48000);
    const buf = await ctx.decodeAudioData(bytes.slice().buffer);
    return { folder, names, first, size: bytes.length, seconds: buf.duration, transcript: (dir.files.get('录音稿.md') || '').slice(0, 120) };
  });
  assert(audio && /^\d{4}-\d{2}-\d{2} \d{4} DELE A2$/.test(audio.folder) && audio.first.endsWith('.ogg') && Math.abs(audio.seconds - 0.6) < 0.05 && audio.transcript.startsWith('# DELE A2 听力'), `听力录音不对：${JSON.stringify(audio && { ...audio, names: audio.names.slice(0, 4) })}`);
  log(`  听力录音：${audio.folder}，${audio.names.length} 个文件，${audio.first} ${audio.size} 字节，${audio.seconds.toFixed(2)} 秒`);
  await page.waitForFunction(() => !!window.__archiveRoot.dirs.get('题库')?.dirs.get('录音'), null, { timeout: 15000 });
  const bankArch = await page.evaluate(() => {
    const d = window.__archiveRoot.dirs.get('题库');
    const rec = d.dirs.get('录音');
    const first = rec && [...rec.dirs.values()][0];
    const fin = rec?.dirs.get('f_es3-4');
    return { files: [...d.files.keys()].sort(), audioDirs: rec ? rec.dirs.size : 0, clip: first ? [...first.files.keys()][0] : '', grammar: JSON.parse(d.files.get('语法.json') || '{}').entries?.length || 0, finalSets: JSON.parse(d.files.get('期末听力.json') || '{}').entries?.length || 0, finalClips: fin ? fin.files.size : 0 };
  });
  assert(bankArch.files.join() === '听力.json,期末听力.json,期末语法.json,翻译.json,语法.json,课内翻译.json,阅读.json' && bankArch.audioDirs >= 5 && /\.ogg$/.test(bankArch.clip) && bankArch.grammar > 0 && bankArch.finalSets === 6 && bankArch.finalClips === 25, `存档里的题库不对：${JSON.stringify(bankArch)}`);
  log(`  题库：${bankArch.files.join('、')}，录音 ${bankArch.audioDirs} 个文件夹`);
  assert(arch.backups.length === 1 && /^西语助手备份-\d{4}-\d{2}-\d{2}\.json$/.test(arch.backups[0]) && arch.backup.app === 'xiyu-assistant' && arch.backup.sessions.length >= 6, `备份文件不对：${JSON.stringify(arch.backups)}`);
  assert(arch.recNames.length >= 1 && /# \d{4} 年 \d+ 月 · 练习记录/.test(arch.rec) && arch.rec.includes('阅读') && arch.rec.includes('做错'), `练习记录不对：${arch.rec.slice(0, 200)}`);
  assert(arch.mistakes.includes('# 错题本') && arch.mistakes.includes('## 变位') && arch.mistakes.includes('## 阅读') && arch.mistakes.includes('## 翻译'), `错题本不对：${arch.mistakes.slice(0, 200)}`);
  const settingsFile = await page.evaluate(() => window.__archiveRoot.files.get('设置.json'));
  const sf = JSON.parse(settingsFile || '{}');
  assert(sf.kind === 'settings' && sf.settings?.ai?.baseUrl === 'https://mock.test/v1' && sf.settings.ai.apiKey === '' && sf.settings.read?.scope === 'pick', `设置.json 不对：${(settingsFile || '').slice(0, 160)}`);
  // 打开“包含 API Key”后，设置.json 带上 Key
  await page.getByRole('switch', { name: '存档里包含 API Key' }).click();
  await page.waitForFunction(() => JSON.parse(window.__archiveRoot.files.get('设置.json') || '{}').settings?.ai?.apiKey === 'sk-test-123', null, { timeout: 10000 });
  await page.getByRole('switch', { name: '存档里包含 API Key' }).click();
  // 把 设置.json 改一项再导回去：设置恢复
  const edited = JSON.parse(await page.evaluate(() => window.__archiveRoot.files.get('设置.json')));
  edited.settings.listen.level = 'A2';
  await page.locator('[data-testid=backup-file]').setInputFiles({ name: '设置.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(edited)) });
  await page.waitForSelector('text=已导入设置');
  assert((await S(() => window.__xiyu.store.settings.listen.level)) === 'A2', '导入 设置.json 后偏好没恢复');
  log(`  存档：${arch.root.join('、')}；记录 ${arch.recNames.join('、')}`);

  log('清过浏览器数据后重选原来的存档文件夹：先问要不要恢复，回答之前不写文件');
  {
    const saved = await S(() => { const f = (d) => ({ files: [...d.files].filter(([, v]) => typeof v === 'string'), dirs: [...d.dirs].map(([n, x]) => [n, f(x)]) }); return f(window.__archiveRoot); });
    const mine = await S(() => ({ cards: window.__xiyu.store.cards.size, logs: window.__xiyu.store.logs.length, sessions: window.__xiyu.store.sessions.length, bank: window.__xiyu.bank.entries.size }));
    const ctx3 = await browser.newContext();
    const p3 = await ctx3.newPage();
    p3.on('pageerror', (e) => errors.push(`pageerror（恢复备份）: ${e.message}`));
    await p3.addInitScript(FAKE_FOLDER);
    await p3.goto(`${url}#/settings/data`);
    await p3.waitForSelector('[data-testid=auto-archive]');
    await p3.evaluate((x) => { const load = (d, s) => { for (const [n, v] of s.files) d.files.set(n, v); for (const [n, c] of s.dirs) { d.getDirectoryHandle(n, { create: true }); load(d.dirs.get(n), c); } }; load(window.__archiveRoot, x); }, saved);
    const files = () => p3.evaluate(() => JSON.stringify([...window.__archiveRoot.dirs.get('备份').files, ...window.__archiveRoot.files]));
    const before = await files();
    await p3.getByRole('button', { name: '选择存档文件夹' }).click();
    await p3.waitForSelector('dialog[open] >> text=恢复文件夹里的备份？');
    await p3.waitForTimeout(600);
    assert((await files()) === before, '还没回答就写了存档');
    await p3.getByRole('button', { name: '恢复', exact: true }).click();
    await p3.waitForFunction(() => /已导入备份/.test(document.body.innerText), null, { timeout: 20000 });
    const back = await p3.evaluate(() => ({ cards: window.__xiyu.store.cards.size, logs: window.__xiyu.store.logs.length, sessions: window.__xiyu.store.sessions.length, bank: window.__xiyu.bank.entries.size }));
    assert(JSON.stringify(back) === JSON.stringify(mine), `恢复得不全：原来 ${JSON.stringify(mine)}，恢复后 ${JSON.stringify(back)}`);
    log(`  恢复了 ${back.cards} 张卡片、${back.logs} 条日志、${back.sessions} 组练习、${back.bank} 题`);
    await ctx3.close();
  }

  log('文件拖进窗口：在哪一页都能导入，每个文件一行结果；有问题的能看全部、能复制');
  {
    const bad = { format: 'xiyu-bank', kind: 'fgram', entries: [{ set: 2021, course: '专四真题', content: { prep: [{ skill: 'prep', text: 'Pienso ___ ti.', gaps: [{ answer: 'en', options: ['a', 'de', 'con'] }] }], mix: [{ skill: 'nada', text: 'x ___.', gaps: [{ answer: 'a', options: ['a', 'b', 'c'] }] }] } }] };
    await page.goto(`${url}#/`);
    await page.waitForSelector('text=Buen');
    const dt = await page.evaluateHandle((files) => {
      const d = new DataTransfer();
      for (const [n, t] of files) d.items.add(new File([t], n, { type: 'application/json' }));
      return d;
    }, [['坏的真题.json', JSON.stringify(bad)], ['没写完.json', '{\n"a": 1,\n"b": "他说"你好""\n}']]);
    await page.dispatchEvent('body', 'dragenter', { dataTransfer: dt });
    await page.waitForSelector('text=松开导入');
    await page.dispatchEvent('body', 'drop', { dataTransfer: dt });
    await page.waitForSelector('[data-testid=import-results] >> text=坏的真题.json');
    assert(page.url().endsWith('#/library'), '拖进来以后应到资料库');
    await page.waitForSelector('[data-testid=import-results] >> text=/JSON 有误（第 3 行）/');
    await page.getByRole('button', { name: '2 处问题' }).click();
    await page.waitForSelector('text=/综合第 1 题的考点“nada”不存在/');
    await page.waitForTimeout(400);
    await shot('26-import-results');
    await page.getByRole('button', { name: '清除' }).click();
    await page.waitForSelector('[data-testid=import-results]', { state: 'detached' });
  }

  log('同时开两个标签页：后开的只提示，点“在此打开”接管');
  {
    const p4 = await ctx.newPage();
    await p4.goto(url);
    await p4.waitForSelector('text=已在另一个标签页打开');
    await p4.getByRole('button', { name: '在此打开' }).click();
    await p4.waitForFunction(() => window.__xiyu?.store.ready);
    await page.waitForSelector('text=已在另一个标签页打开');
    assert((await p4.evaluate(() => window.__xiyu.store.sessions.length)) === 14, '接管后数据不全');
    await p4.close();
    await page.waitForFunction(() => window.__xiyu?.store.ready);
  }

  log('刷新后数据仍在（IndexedDB 持久化）');
  await page.goto(`${url}#/`);
  await page.reload();
  await page.waitForSelector('text=Buen');
  const persisted = await S(() => ({ sessions: window.__xiyu.store.sessions.length, libs: window.__xiyu.store.libraries.length }));
  assert(persisted.sessions === 14 && persisted.libs === 3, `刷新后数据丢了：${JSON.stringify(persisted)}`);
  await page.goto(`${url}#/library`);
  await page.waitForSelector('#dict-section >> text=/11 词/');
  await page.waitForTimeout(600);
  await shot('16-home-after');

  // ---------------------------------------------------------- 深色 + 手机
  log('深色模式');
  await page.goto(`${url}#/settings`);
  await page.getByRole('radio', { name: '深色' }).click();
  await page.goto(`${url}#/`);
  await page.waitForTimeout(700);
  await shot('17-home-dark');
  await page.goto(`${url}#/verb`);
  await page.getByRole('radio', { name: '全部动词' }).click();
  await begin(page.getByRole('button', { name: /开始特训/ }));
  await page.waitForSelector('#verb-answer');
  await page.fill('#verb-answer', 'zzz');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await shot('18-verb-dark');

  log('手机尺寸');
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const mp = await m.newPage();
  mp.on('pageerror', (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mp.goto(url);
  await mp.waitForSelector('text=Buen');
  await mp.waitForTimeout(800);
  await mp.screenshot({ path: path.join(shots, '19-mobile-home.png'), fullPage: true });
  await mp.getByRole('button', { name: /开始今日复习/ }).click();
  await mp.waitForSelector('#answer');
  await mp.fill('#answer', 'exámen');
  await mp.keyboard.press('Enter');
  await mp.waitForTimeout(1000);
  await mp.screenshot({ path: path.join(shots, '20-mobile-quiz.png'), fullPage: false });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert(!overflow, '手机上出现了横向滚动');
  await mp.goto(`${url}#/grammar`);
  await mp.waitForTimeout(700);
  await mp.screenshot({ path: path.join(shots, '21-mobile-grammar.png'), fullPage: true });
  const overflow2 = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert(!overflow2, '手机语法页出现了横向滚动');
  await m.route('https://mock.test/**', mockAi);
  await mp.evaluate(() => window.__xiyu.store.updateSettings({ ai: { baseUrl: 'https://mock.test/v1', protocol: 'openai', model: 'mock-model', apiKey: 'sk-test-123', rememberKey: false, authHeader: 'x-api-key' } }));
  await mp.getByRole('button', { name: /开始一套专四卷/ }).first().click();
  await mp.waitForSelector('#q-56', { timeout: 30000 });
  await mp.locator('#q-11').click();
  await mp.waitForTimeout(600);
  await mp.screenshot({ path: path.join(shots, '22-mobile-exam.png'), fullPage: false });
  const overflow3 = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert(!overflow3, '手机模拟考试页出现了横向滚动');

  await browser.close();
};

try {
  await run();
  const real = errors.filter((e) => !/favicon|ERR_FILE_NOT_FOUND/.test(e));
  if (real.length) {
    console.error('\n浏览器报错：\n' + real.join('\n'));
    process.exit(1);
  }
  console.log(`\n✓ 端到端测试全部通过，截图在 ${shots}`);
} catch (e) {
  console.error(`\n✗ ${e.message}`);
  await globalThis.__page?.screenshot({ path: path.join(shots, 'FAIL.png'), fullPage: true }).catch(() => {});
  if (errors.length) console.error(errors.join('\n'));
  process.exit(1);
}
