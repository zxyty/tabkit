// 把课程里的程序放进真的 ESP32 开发板（浏览器的 Web Serial）。两段：
//   1. 板子上还没有 MicroPython：用乐鑫官方的 esptool-js 把 MicroPython 固件刷进去（只在用到时才加载这个库）。
//   2. 板子上有 MicroPython：经串口把 main.py 和驱动文件写进它的文件系统，然后重启（packages/mcu-esp32c3/src/upload.ts，和 mpremote 同一套做法）。
// 每一步先认板子（boardid.ts）：USB 口上是什么芯片、ESP 芯片是哪一族、板上的 MicroPython 是给谁编的；认出不对的当场说。
// 流程的安排参考了 shenjingnan/flashy（MIT）：芯片自动识别、波特率从高到低试、烧完复位看启动信息，停在下载模式就再复位。
import { uploadFiles, UploadError, type ReplLink } from '../../../packages/mcu-esp32c3/src/upload.ts';
import { describeUsb, usbMismatch, espFamily, sizeBytes, looksLikeEspImage, isC3Machine, pyBoardText, type UsbGuess } from './boardid.ts';

export const canSerial = () => typeof navigator !== 'undefined' && 'serial' in navigator;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : String(v)); } for (const c of kids.flat()) if (c != null && c !== false) e.append(c); return e; };
export class EspFlashError extends Error {}
type Say = (t: string, cls?: string, key?: string) => void;
const busyPort = (e: any) => /in use|already open|Failed to open|NetworkError/i.test(String(e?.message ?? e));
const DOWNLOAD_MODE = /waiting for download|DOWNLOAD\(|boot:0x[0-9a-f]+ \(DOWNLOAD/i, BOOT_LOG = /rst:0x|boot:0x|ESP-ROM|ets [A-Z][a-z]{2} /;

/** 上一次没关干净的串口（出错、刷新前开着的）先关掉，不然再开会说「已经开着」 */
async function freePort(port: any) { if (port.readable || port.writable) { try { await port.close(); } catch { /* 关不掉就让后面的 open 去报 */ } } }

/** 浏览器串口 → 传文件用的那条线（115200，MicroPython 的交互口） */
async function openLink(port: any): Promise<ReplLink & { close(): Promise<void>; reset(): Promise<void>; seen(): string }> {
  await freePort(port);
  await port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
  // 打开串口时两根控制线的状态各家驱动不一样；有自动复位电路的板子上，状态不对会一直按着复位。都放开
  try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* 有的转接芯片不让控制这两根线 */ }
  const reader = port.readable.getReader(), writer = port.writable.getWriter(), dec = new TextDecoder('utf-8'); let buf = '', all = '', wake: (() => void) | null = null, closed = false;
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; if (value) { const s = dec.decode(value, { stream: true }); buf += s; all = (all + s).slice(-6000); wake?.(); } } } catch { /* 拔线、关闭 */ } closed = true; wake?.(); })();
  return {
    async write(d) { if (closed) throw new UploadError('gone', '串口断开了：线是不是松了，或者板子重启时这个串口消失了。重新插一下再试。'); await writer.write(d); },
    async until(text, ms) { const end = performance.now() + ms; while (!buf.includes(text)) { const left = end - performance.now(); if (left <= 0 || closed) return null; await Promise.race([new Promise<void>((r) => (wake = r)), sleep(left)]); wake = null; } const s = buf; buf = ''; return s; },
    flush() { buf = ''; },
    wait: sleep,
    seen: () => all,
    // 等于按一下板子上的 RST：RTS 拉着的时候 EN 是低，放开就重新启动；DTR 一直不拉，免得进下载模式
    async reset() { all = ''; try { await port.setSignals({ dataTerminalReady: false, requestToSend: true }); await sleep(120); await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* 控制不了就算了，后面靠 Ctrl-C */ } },
    async close() { try { await reader.cancel(); } catch { /* 已经关了 */ } try { reader.releaseLock(); writer.releaseLock(); await port.close(); } catch { /* 已经关了 */ } },
  };
}

/** 刷完固件以后：复位，等 MicroPython 启动到提示符。停在下载模式就再复位，最多三次。返回最后看到的是什么情况 */
async function bootToPrompt(link: Awaited<ReturnType<typeof openLink>>, say: Say): Promise<'prompt' | 'running' | 'download' | 'silent'> {
  let state: 'prompt' | 'running' | 'download' | 'silent' = 'silent';
  for (let k = 0; k < 3; k++) {
    await link.reset();
    if (await link.until('>>> ', k ? 6000 : 10000) != null) return 'prompt';
    const seen = link.seen();
    if (DOWNLOAD_MODE.test(seen)) { state = 'download'; say('板子停在了下载模式，再复位一次', 'dim'); continue; }
    if (BOOT_LOG.test(seen) || seen.trim()) return 'running';      // 启动了但没到提示符：板子上有程序在跑，后面用 Ctrl-C 打断
    state = 'silent';
  }
  return state;
}

/** 用 esptool-js 把固件刷进去。custom：用户自己挑的固件文件（别的芯片型号时用） */
async function writeFirmware(port: any, data: Uint8Array, custom: boolean, usb: UsbGuess, say: Say, onPct: (p: number) => void): Promise<{ chip: string; family: string }> {
  const { ESPLoader, Transport } = await import('esptool-js');
  const terminal = { clean() {}, writeLine(_s: string) {}, write(_s: string) {} };
  let lastErr: any = null;
  for (const baud of [460800, 115200]) {
    await freePort(port);
    const transport = new Transport(port, true), loader = new ESPLoader({ transport, baudrate: baud, terminal } as any);
    try {
      say(`和芯片的引导程序打招呼（${baud} 波特）`);
      const chip = String(await loader.main()), fam = espFamily(chip);
      let size: string | null = null; try { size = await (loader as any).detectFlashSize(); } catch { size = null; }
      say(`认出来了：${chip}${size ? '，存储 ' + size : ''}`);
      if (!fam) throw new EspFlashError(`这块板子的芯片是「${chip}」，不在认识的型号里，不敢往里写。`);
      if (!custom && fam.family !== 'ESP32-C3') throw new EspFlashError(`这块板子是 ${fam.family}。自带的这份固件是给 ESP32-C3 的，刷进去启动不了。到 micropython.org 下载 ${fam.firmware} 的固件（.bin），在下面「用自己下载的固件文件」里选它再刷。注意：课程里的引脚号是按 ESP32-C3 写的，换了芯片要对着你那块板子改。`);
      if (custom && fam.family !== 'ESP32-C3') say(`这是 ${fam.family}，不是课程用的 ESP32-C3：固件按它的规矩从 0x${fam.offset.toString(16)} 写起。课程程序里的引脚号可能对不上。`, 'dim');
      const room = sizeBytes(size);
      if (room != null && fam.offset + data.length > room) throw new EspFlashError(`固件有 ${Math.round(data.length / 1024)}KB，这块板子的存储只有 ${size}，放不下。`);
      say('擦掉原来的内容，写入 MicroPython 固件（擦除要十几秒，这时候进度不动是正常的）');
      await loader.writeFlash({ fileArray: [{ data, address: fam.offset }], flashMode: 'keep', flashFreq: 'keep', flashSize: (size ?? '4MB'), eraseAll: true, compress: true, reportProgress: (_i: number, written: number, total: number) => onPct(written / total) } as any);
      try { await loader.after('hard_reset' as any); } catch { /* 复位不成，后面重新打开串口时再复位 */ }
      await transport.disconnect().catch(() => {});
      return { chip, family: fam.family };
    } catch (e) {
      lastErr = e; await transport.disconnect().catch(() => {});
      if (e instanceof EspFlashError) throw e;
      if (busyPort(e)) throw new EspFlashError('打不开这个串口：别的程序（串口监视器、另一个网页、Thonny）正占着它，先关掉。');
      say(`${baud} 波特没成：${String((e as any)?.message ?? e).slice(0, 120)}`, 'dim');
    }
  }
  const tip = usb.kind === 'esp-native' ? '这块板子用的是芯片自带的 USB 口：按住板子上的 BOOT 键不放，按一下 RST（或者重新插线），再松开 BOOT，然后重新点一次。这时候串口可能换了一个，要重新选。' : '按住板子上的 BOOT 键再点一次试试（有的板子没有自动进下载模式的电路）；还不行多半是线只能充电，或者没装 USB 转串口的驱动。';
  throw new EspFlashError('连不上芯片的引导程序：' + String(lastErr?.message ?? lastErr).slice(0, 160) + '。' + tip);
}

/** 「放进真板子」对话框。source：现在这份 main.py；files：这一课要带的驱动文件 */
export function openEspFlash(opt: { source: string; files: Record<string, string>; firmwareUrl: string }) {
  const dlg = (document.getElementById('flash') ?? el('dialog', { id: 'flash' })) as HTMLDialogElement; if (!dlg.isConnected) document.body.append(dlg);
  const log = el('ol', { class: 'flog' }), bar = el('div', { class: 'fbar' }, el('i', {})), result = el('div', { class: 'fresult' }); let working = false, last: HTMLElement | null = null, lastKey = '';
  const pct = (p: number) => { (bar.firstChild as HTMLElement).style.width = Math.max(2, Math.min(100, p)) + '%'; };
  const say: Say = (t, cls = '', key = '') => { if (key && key === lastKey && last) { last.textContent = t; return; } const li = el('li', { class: cls }, t); log.append(li); li.scrollIntoView({ block: 'nearest' }); last = li; lastKey = key; };
  const all = { ...opt.files, 'main.py': opt.source }, names = Object.keys(all);
  const pick = el('input', { type: 'file', accept: '.bin', id: 'espOwnBin', 'aria-label': '自己下载的固件文件' }) as HTMLInputElement;
  dlg.oncancel = (e) => { if (working) e.preventDefault(); };      // 正在写的时候按 Esc 不关：写到一半断开，板子上会是半份固件
  const go = async (withFirmware: boolean) => {
    if (working) return; working = true; log.replaceChildren(); result.replaceChildren(); pct(2); dlg.querySelectorAll('button.go').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    let link: Awaited<ReturnType<typeof openLink>> | null = null;
    try {
      let port: any; try { port = await (navigator as any).serial.requestPort(); } catch { say('没有选串口', 'dim'); return; }
      const usb = describeUsb(port.getInfo?.());
      say(`选中的串口：${usb.name}${usb.id ? '（' + usb.id + '）' : ''}`);
      const wrong = usbMismatch(usb, 'esp'); if (wrong) throw new EspFlashError(wrong);
      let flashed = false;
      if (withFirmware) {
        let data: Uint8Array; const own = pick.files?.[0];
        if (own) { data = new Uint8Array(await own.arrayBuffer()); say(`用你选的固件文件：${own.name}（${Math.round(data.length / 1024)}KB）`); }
        else { say('取自带的 MicroPython 固件（给 ESP32-C3 的）'); const r = await fetch(opt.firmwareUrl); if (!r.ok) throw new EspFlashError('这台服务器上没有 MicroPython 固件文件。到 micropython.org 下载你这块板子的固件（.bin），在下面「用自己下载的固件文件」里选它再刷。'); data = new Uint8Array(await r.arrayBuffer()); }
        if (!looksLikeEspImage(data)) throw new EspFlashError('这个文件不像是 ESP 的固件（开头的记号不对，或者太小）。要的是 micropython.org 上下载的 .bin 文件。');
        await writeFirmware(port, data, !!own, usb, say, (p) => { pct(5 + 60 * p); say(`写固件：${Math.round(p * 100)}%`, '', 'fw'); });
        say('固件写好了。板子重新启动；第一次启动要建文件系统，多等几秒', 'ok'); pct(68); flashed = true;
      }
      try { link = await openLink(port); } catch (e: any) { throw new EspFlashError(busyPort(e) ? '打不开这个串口：别的程序（串口监视器、另一个网页、Thonny）正占着它，先关掉。' : usb.kind === 'esp-native' && flashed ? '固件刷好了，但板子重启以后这个串口换了一个（用芯片自带 USB 口的板子会这样）。关掉这个窗口重新打开，点「只放程序」，再选一次串口。' : '打不开这个串口：' + String(e?.message ?? e)); }
      let boot: Awaited<ReturnType<typeof bootToPrompt>> | null = null;
      if (flashed) boot = await bootToPrompt(link, say); else await sleep(300);
      let r;
      try { r = await uploadFiles(link, all, (p) => { if (p.stage === 'file') { const k = names.indexOf(p.name!); pct(70 + 28 * ((k + p.done! / Math.max(1, p.total!)) / names.length)); say(p.text, '', 'f:' + p.name); } else if (p.stage === 'board' && p.board) { say(pyBoardText(p.board)); if (!isC3Machine(p.board.machine)) say('这不是给 ESP32-C3 编的 MicroPython。程序照样放进去，但课程里的引脚号是按 ESP32-C3 写的，在这块板子上可能对不上，要对着它的引脚图改。', 'dim'); } else say(p.text); }); }
      catch (e: any) {
        if (e instanceof UploadError && e.stage === 'enter') {
          const seen = link.seen();
          if (boot === 'download' || DOWNLOAD_MODE.test(seen)) throw new EspFlashError('板子停在下载模式，没有去跑 MicroPython。按一下板子上的 RST 键（别按着 BOOT），再点「只放程序」。');
          if (!flashed && BOOT_LOG.test(seen) && !/MicroPython|>>>/.test(seen)) throw new EspFlashError('板子在跑，但跑的不像是 MicroPython（没有看到它的提示符）。新板子出厂时装的多半是别的固件：点「刷固件，再放程序」。');
          if (!flashed) throw new EspFlashError('板子没有回应。可能板子上还没有 MicroPython（点「刷固件，再放程序」），也可能选的不是这块板子的串口，或者线只能充电。');
        }
        throw e;
      }
      pct(100); say(`放好了：${r.files} 个文件，共 ${r.bytes} 字节，板子上的大小逐个核对一致。板子已经重启，在跑新的 main.py。`, 'ok');
      await sleep(2500); const out = link.seen().split('soft reboot').pop()!.replace(/\r/g, '').trim();
      result.replaceChildren(el('h4', {}, '板子重启后头几秒打印的'), out ? el('pre', { class: 'src mono' }, out.slice(-800)) : el('p', { class: 'dim' }, '什么都没打印（程序里没有 print 的话，这是正常的）。想一直看着，关掉这个窗口，点「真板的串口」。'));
    } catch (e: any) { say((e instanceof EspFlashError || e instanceof UploadError ? '' : '出错了：') + String(e?.message ?? e), 'err'); }
    finally { await link?.close(); working = false; dlg.querySelectorAll('button.go').forEach((b) => ((b as HTMLButtonElement).disabled = !canSerial())); }
  };
  dlg.replaceChildren(el('div', { class: 'bwrap' }, el('header', {}, el('h3', {}, '把程序放进真的 ESP32-C3'), el('button', { class: 'small primary', onclick: () => { if (!working) dlg.close(); } }, '关闭')),
    el('div', { class: 'bbody' },
      el('p', {}, '仿真里跑通以后，可以把同一份程序放进真的 ESP32-C3 开发板。它存在板子里，断电也不丢，下次上电自己跑。'),
      el('p', { class: 'dim' }, `这一课要放进去的文件：${names.join('、')}。`),
      el('h4', {}, '要准备的'),
      el('ol', {}, el('li', {}, '一块 ESP32-C3 开发板（课程里用的是 ESP32-C3-DevKitM-1；别的 ESP32-C3 板子也行，引脚位置要对着它自己的图）。'), el('li', {}, '一根能传数据的 USB 线（有的线只能充电）。'), el('li', {}, '电脑上的 Chrome 或 Edge。手机、Safari、Firefox 不行（它们没有让网页用串口的功能）。'), el('li', {}, '关掉别的正在用这个串口的程序（串口监视器、别的网页、Thonny）。'), el('li', {}, '板子上用的是 CH340、CP2102 这类转接芯片的话，电脑上要先装它的驱动，系统里才看得到串口。')),
      el('h4', {}, '两种情况'),
      el('ol', {}, el('li', {}, '新板子，或者板子上不是 MicroPython：点「刷固件，再放程序」。会把板子上原来的东西全部擦掉，换成官方的 MicroPython，大约一分钟。'), el('li', {}, '板子上已经有 MicroPython（比如上次刷过）：点「只放程序」，几秒钟。板子上同名的文件会被盖掉。')),
      canSerial() ? null : el('div', { class: 'warn' }, '这个浏览器现在用不了串口：要电脑上的 Chrome 或 Edge，而且页面得是 https 或 localhost 打开的（用 http 加 IP 地址打开的不行）。'),
      el('div', { class: 'btnrow' }, el('button', { class: 'small primary go', id: 'espUpload', disabled: !canSerial(), onclick: () => go(false) }, '只放程序'), el('button', { class: 'small go', id: 'espFull', disabled: !canSerial(), onclick: () => go(true) }, '刷固件，再放程序')),
      bar, log, result,
      el('details', {}, el('summary', {}, '板子不是 ESP32-C3，或者想用别的版本的固件'), el('p', { class: 'dim' }, '选好串口以后会先认芯片。认出来不是 ESP32-C3 的话，自带的固件不能用：到 micropython.org 下载你那种芯片的固件（.bin），在这里选它，再点「刷固件，再放程序」。固件会按那种芯片的规矩写到对的位置（ESP32、ESP32-S2 从 0x1000 写起，其余从 0 写起）。'), el('label', { class: 'dim' }, '用自己下载的固件文件：', pick), el('p', { class: 'dim' }, '课程里的接线和引脚号都是按 ESP32-C3-DevKitM-1 写的。别的芯片上程序能放进去，但引脚号多半要改。')),
      el('h4', {}, '这个功能验证到了哪一步'),
      el('p', { class: 'dim' }, '「放程序」这一段（打断旧程序、认板子、把文件一块一块写进去、核对大小、重启）在自动测试里对着仿真的 ESP32-C3 跑过：那里面是真的芯片 ROM 和官方 MicroPython 固件，文件确实写进去了，重启后跑的是新程序。认 USB 芯片、认芯片型号、算写入位置这些判断也有自动测试。'),
      el('p', { class: 'dim' }, '「刷固件」这一段用的是乐鑫官方的 esptool-js，没有在真的开发板上试过：做这个项目的机器上没有接板子。各种 USB 转串口芯片、自动复位、用芯片自带 USB 口的板子、ESP32-C3 以外的芯片，都没有实测。放不进去的话，把上面的记录原样发给我们。'))));
  if (!dlg.open) dlg.showModal();
}
