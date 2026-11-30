// 真板的串口监视：程序烧进真的开发板以后，在网页里直接看它通过 USB 线打印的字，也能往回发一行。
// 用的是浏览器的 Web Serial（电脑上的 Chrome / Edge）。打开串口时 Uno 会被自动复位一次，程序从头跑，这和 Arduino 软件里的串口监视器一样。
// 这个文件上半截是不碰页面的纯函数（切行、猜波特率），自动测试测的是它们；下半截是对话框。

/** 把一块一块到来的字节切成一行一行的字。一个汉字可能被切在两块里，回车换行可能被切开，都要接得上 */
export class LineSplitter {
  private decoder = new TextDecoder('utf-8'); private rest = '';
  /** 喂进一块字节，返回这一块里凑齐的整行（不带行尾） */
  feed(chunk: Uint8Array): string[] {
    this.rest += this.decoder.decode(chunk, { stream: true });
    const parts = this.rest.split(/\r\n|\n|\r(?!$)/); this.rest = parts.pop() ?? '';
    return parts;
  }
  /** 还没等到换行的那半行（显示时放在最后，下一块来了接着往后长） */
  get pending(): string { return this.rest.replace(/\r$/, ''); }
}

/** 从程序里看出串口该用多快：Arduino 找 Serial.begin(9600)；MicroPython 的板子固定 115200 */
export function guessBaud(source: string, esp: boolean): number {
  if (esp) return 115200;
  const m = /Serial\s*\.\s*begin\s*\(\s*(\d+)/.exec(source ?? '');
  return m ? +m[1] : 9600;
}
export const BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400];

/** 一屏里全是乱码的样子：收到不少字，可是多数既不是常见字符也凑不成行。多半是两边速度不一样 */
export function looksGarbled(text: string): boolean {
  if (text.length < 24) return false;
  let odd = 0; for (const ch of text) { const c = ch.codePointAt(0)!; if (c === 0xfffd || (c < 32 && c !== 9 && c !== 10 && c !== 13) || (c >= 127 && c < 0x2e80)) odd++; }
  return odd / text.length > 0.3;
}

export const canSerial = () => typeof navigator !== 'undefined' && 'serial' in navigator;

const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };
const MAX_LINES = 2000;

/** 打开「真板的串口」对话框。baud：先选中的速度；sim：仿真里这次运行打印的字（有的话放在下面对照）；esp：是不是 MicroPython 的板子 */
export function openRealSerial(opt: { baud: number; sim?: string; esp: boolean }) {
  const dlg = (document.getElementById('rserial') ?? el('dialog', { id: 'rserial' })) as HTMLDialogElement; if (!dlg.isConnected) document.body.append(dlg);
  let port: any = null, reader: any = null, writer: any = null, split = new LineSplitter(), lines: string[] = [], got = 0, alive = false;
  const out = el('pre', { class: 'rsout mono', 'aria-live': 'off', 'aria-label': '真板打印的内容' }), status = el('p', { class: 'rsstatus' }, '还没连上。'), warn = el('div', { class: 'warn', hidden: true });
  const speed = el('select', { class: 'field', 'aria-label': '速度（波特率）' }, ...[...new Set([...BAUDS, opt.baud])].sort((a, b) => a - b).map((b) => el('option', { value: b, selected: b === opt.baud }, String(b)))) as HTMLSelectElement;
  const input = el('input', { class: 'field', placeholder: '往板子发一行字，回车发送', 'aria-label': '发给板子的字', disabled: true }) as HTMLInputElement;
  const bConnect = el('button', { class: 'small primary', id: 'rsConnect', disabled: !canSerial() }, '选串口，连上') as HTMLButtonElement, bStop = el('button', { class: 'small', id: 'rsStop', disabled: true }, '断开') as HTMLButtonElement, bClear = el('button', { class: 'small' }, '清空') as HTMLButtonElement, bSend = el('button', { class: 'small', disabled: true }, '发送') as HTMLButtonElement;
  const paint = () => { const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 24; out.textContent = lines.join('\n') + (split.pending ? (lines.length ? '\n' : '') + split.pending : ''); if (stick) out.scrollTop = out.scrollHeight;
    const bad = looksGarbled(out.textContent ?? ''); warn.hidden = !bad; if (bad) warn.textContent = `收到的像是乱码。最常见的原因是速度不对：程序里 Serial.begin 写的是多少，这里就选多少（现在选的是 ${speed.value}）。改了速度要断开重连。`; };
  const say = (t: string) => { status.textContent = t; };
  const setLive = (on: boolean) => { alive = on; bConnect.disabled = on || !canSerial(); bStop.disabled = !on; input.disabled = bSend.disabled = !on; speed.disabled = on; };
  async function stop(why?: string) {
    const was = alive; setLive(false);
    try { await reader?.cancel(); } catch { /* 已经关了 */ } try { reader?.releaseLock(); writer?.releaseLock(); } catch { /* 已经放了 */ } try { await port?.close(); } catch { /* 已经关了 */ }
    reader = writer = port = null; if (was || why) say(why ?? `已经断开。一共收到 ${got} 个字节。`);
  }
  async function connect() {
    if (alive) return;
    try { port = await (navigator as any).serial.requestPort(); } catch { say('没有选串口。'); return; }
    try { await port.open({ baudRate: +speed.value, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' }); }
    catch (e: any) { port = null; say('打不开这个串口：' + String(e?.message ?? e) + '。多半是别的程序正占着它（Arduino 软件的串口监视器、另一个网页），关掉再试。'); return; }
    reader = port.readable.getReader(); writer = port.writable.getWriter(); split = new LineSplitter(); got = 0; setLive(true);
    say(`连上了，速度 ${speed.value}。${opt.esp ? '' : 'Uno 在串口打开的那一下会自动重启，程序从头开始跑。'}等它打印……`);
    (async () => { const mine = reader; try { for (;;) { const { value, done } = await mine.read(); if (done) break; if (!value?.length) continue; got += value.length; lines.push(...split.feed(value)); if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES); paint(); say(`连着，速度 ${speed.value}。已经收到 ${got} 个字节。`); } } catch { /* 线被拔了 */ }
      if (alive && reader === mine) stop(`断开了（一共收到 ${got} 个字节）。线被拔了，或者板子掉电了。`); })();
  }
  async function send() { const t = input.value; if (!alive || !t) return; try { await writer.write(new TextEncoder().encode(t + (opt.esp ? '\r\n' : '\n'))); input.value = ''; } catch (e: any) { say('没发出去：' + String(e?.message ?? e)); } }
  bConnect.onclick = connect; bStop.onclick = () => stop(); bClear.onclick = () => { lines = []; split = new LineSplitter(); paint(); }; bSend.onclick = send; input.onkeydown = (e) => { if (e.key === 'Enter') send(); };
  dlg.onclose = () => { stop(); };
  dlg.replaceChildren(el('div', { class: 'bwrap' }, el('header', {}, el('h3', {}, '真板的串口'), el('button', { class: 'small primary', onclick: () => dlg.close() }, '关闭')),
    el('div', { class: 'bbody' },
      el('p', {}, '程序烧进真的开发板以后，它打印的字会通过 USB 线传回来，显示在下面。用法和仿真里「代码」页下面的串口一样，只是这回是真的。'),
      canSerial() ? null : el('div', { class: 'warn' }, '这个浏览器现在用不了串口：要电脑上的 Chrome 或 Edge，而且页面得是 https 或 localhost 打开的。手机、Safari、Firefox 都不行。'),
      el('div', { class: 'rsbar' }, el('label', { class: 'rsspeed' }, el('span', {}, '速度'), speed), bConnect, bStop, bClear),
      status, warn, out,
      el('div', { class: 'rsbar' }, input, bSend),
      opt.sim ? el('details', {}, el('summary', {}, '仿真里这次运行打印的（拿来对照）'), el('pre', { class: 'rsout sim mono' }, opt.sim.slice(-4000))) : null,
      el('h4', {}, '连不上、看不到字的时候'),
      el('ol', {}, el('li', {}, '弹出的列表里没有串口：换一根 USB 线（有的线只能充电）；便宜的兼容板要先装 CH340 驱动。'), el('li', {}, '提示打不开：别的程序正占着这个串口，把 Arduino 软件的串口监视器和别的网页关掉。'), el('li', {}, '全是乱码：速度不对，选成和程序里 Serial.begin 一样的数。'), el('li', {}, '什么都没有：程序里有没有 Serial.begin 和 Serial.println？烧进去的是不是现在这份程序？')),
      el('h4', {}, '这个功能验证到了哪一步'),
      el('p', { class: 'dim' }, '切行、乱码判断、对话框里的收发，自动测试和带假串口的浏览器走查都跑过。还没有接真的开发板试过：做这个项目的机器上没有板子。真板上不对的话，把上面状态那一行的字发给我们。'))));
  paint(); if (!dlg.open) dlg.showModal();
}
