// 在服务器上用无头 Chromium 给页面截图，顺带报页面错误（没有显卡，3D 是软件渲染，一张要几十秒）：
//   CHROME=/path/to/chrome-headless-shell node tools/shot.mjs URL OUT_DIR [--w 1440 --h 900] [--steps steps.json]
// steps.json: [{ name, goto?, js?, click?, drag?, then?, wait?, shot? }]：先在页面里跑 js（可用 window.tk）；click 是返回 [x, y] 的 js，用真实鼠标事件点那里，
// 点完跑 then 并打印结果；等 wait 毫秒；截一张 OUT_DIR/<name>.png（shot: false 不截）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [url, out] = process.argv.slice(2);
const arg = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const W = +arg('--w', 1440), H = +arg('--h', 900), stepsFile = arg('--steps');
const steps = stepsFile ? JSON.parse(fs.readFileSync(stepsFile, 'utf8')) : [{ name: 'page', wait: 1500 }];
if (!process.env.CHROME) { console.error('先设 CHROME=无头 Chromium 的路径'); process.exit(2); }
const port = 9400 + Math.floor(Math.random() * 500);
const profile = `/tmp/tkshot${port}${Date.now()}`;      // 浏览器的临时目录，一个十几兆，用完删掉，不然会把磁盘塞满
const chrome = spawn(process.env.CHROME, [`--remote-debugging-port=${port}`, '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--user-data-dir=${profile}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const done = (code) => { chrome.kill('SIGKILL'); process.exit(code); };
// 被超时掐掉、被中断、或者中途出错时也要把浏览器关掉，不然它会一直留在后台占着处理器
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => done(1));
process.on('exit', () => { chrome.kill('SIGKILL'); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
setTimeout(() => { console.log('超时'); done(1); }, +arg('--timeout', 900000));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let list; for (let i = 0; i < 150 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') console.log('页面报错：', (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 500));
  else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') console.log('控制台错误：', d.params.entry.text.slice(0, 300), d.params.entry.url ?? '');
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) return 'JS 出错：' + (r.result.exceptionDetails.exception?.description ?? '').slice(0, 300); return r.result?.result?.value; };
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: W < 760 ? 2 : 1, mobile: W < 760 });
await send('Page.navigate', { url });
let up = false; for (let i = 0; i < 120 && !up; i++) { up = await ev('!!window.tk'); if (!up) await sleep(500); }
if (!up) console.log('页面没有起来（window.tk 不存在）');
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
for (const s of steps) {
  if (s.goto) {                                    // 换一个页面（同一个浏览器，存在浏览器里的东西都还在）：goto 是相对于起始地址的链接
    await send('Page.navigate', { url: new URL(s.goto, url).href }); await sleep(400);
    let ok = false; for (let i = 0; i < 120 && !ok; i++) { ok = await ev('!!window.tk'); if (!ok) await sleep(500); }
    if (!ok) console.log(s.name, '页面没有起来');
  }
  if (s.drag) {                                    // 真实鼠标拖动：drag 是一段返回 [[x0, y0], [x1, y1]] 的 js
    const p = await ev(`(() => { ${s.drag} })()`);
    if (!Array.isArray(p) || !Array.isArray(p[0]) || !Array.isArray(p[1])) console.log(s.name, '拖动位置算不出来：', JSON.stringify(p));
    else { const [[x0, y0], [x1, y1]] = p, mouse = (type, x, y, down) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: 1, pointerType: 'mouse' });
      await mouse('mouseMoved', x0, y0, false); await mouse('mousePressed', x0, y0, true);
      for (let k = 1; k <= 12; k++) { await mouse('mouseMoved', x0 + ((x1 - x0) * k) / 12, y0 + ((y1 - y0) * k) / 12, true); await sleep(40); }
      await sleep(150); await mouse('mouseReleased', x1, y1, false);
      if (s.then) { await sleep(400); const r = await ev(`(async () => { ${s.then} })()`); console.log(s.name, '→', JSON.stringify(r)); } }
  }
  if (s.js) { const r = await ev(`(async () => { ${s.js} })()`); if (r !== undefined) console.log(s.name, '→', JSON.stringify(r)); }
  if (s.click) {                                   // 真实鼠标点击：click 是一段返回 [x, y]（页面像素）的 js
    const at = await ev(`(() => { ${s.click} })()`);
    if (!Array.isArray(at)) console.log(s.name, '点击位置算不出来：', JSON.stringify(at));
    else for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, pointerType: 'mouse' });
    if (s.then) { await sleep(300); const r = await ev(`(async () => { ${s.then} })()`); console.log(s.name, '→', JSON.stringify(r)); }
  }
  await sleep(s.wait ?? 800);
  if (s.shot === false) continue;
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${out}/${s.name}.png`, Buffer.from(shot.result.data, 'base64'));
  console.log('截图', s.name, '横向溢出', await ev('document.documentElement.scrollWidth - innerWidth'), `${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
done(0);
