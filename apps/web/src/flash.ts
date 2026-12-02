// 把页面里编好的固件烧进真的 Arduino Uno（浏览器的 Web Serial），或者先烧进一块「虚拟板子」试一遍。
// 协议在 packages/mcu-avr/src/stk500.ts；虚拟板子在 packages/mcu-avr/src/bootloader.ts（仿真里跑真的 Optiboot）。
import { flashUno, FlashError, UNO, type SerialLink, type FlashProgress } from '../../../packages/mcu-avr/src/stk500.ts';
import { VirtualUno } from '../../../packages/mcu-avr/src/bootloader.ts';
import { describeUsb, usbMismatch } from './boardid.ts';

export { FlashError, UNO, type FlashProgress };
export const canSerial = () => typeof navigator !== 'undefined' && 'serial' in navigator;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 浏览器串口 → 烧录用的那条线。打开时用引导程序的波特率 */
async function openPort(port: any, baud: number = UNO.baud): Promise<SerialLink & { close(): Promise<void> }> {
  if (port.readable || port.writable) { try { await port.close(); } catch { /* 上一次没关干净的：关不掉就让下面的 open 去报 */ } }
  await port.open({ baudRate: baud, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
  const reader = port.readable.getReader(), writer = port.writable.getWriter(); let buf: number[] = [], wake: (() => void) | null = null, closed = false;
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; if (value) { buf.push(...value); wake?.(); } } } catch { /* 拔线、关闭 */ } closed = true; wake?.(); })();
  return {
    async write(data) { await writer.write(data); },
    async read(n, ms) { const until = performance.now() + ms; while (buf.length < n && !closed) { const left = until - performance.now(); if (left <= 0) break; await Promise.race([new Promise<void>((r) => (wake = r)), sleep(left)]); wake = null; } return Uint8Array.from(buf.splice(0, n)); },
    // Uno 的自动复位：DTR 从「没拉」变成「拉着」的那一下，经过一只电容在复位脚上打出一个脉冲
    async reset() { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); await sleep(250); buf = []; await port.setSignals({ dataTerminalReady: true, requestToSend: true }); await sleep(50); },
    async close() { try { await reader.cancel(); } catch { /* 已经关了 */ } try { reader.releaseLock(); writer.releaseLock(); await port.close(); } catch { /* 已经关了 */ } },
  };
}

/** 让人选一个串口，把 hex 烧进去。用户没选（点了取消）返回 null */
export async function flashReal(hex: string, onProgress: (p: FlashProgress) => void): Promise<{ bytes: number; pages: number } | null> {
  let port: any; try { port = await (navigator as any).serial.requestPort(); } catch { return null; }
  // 先认一下选中的是什么：明显不是 Uno 的（ESP32、Mega、Leonardo……）当场说，不去试
  const usb = describeUsb(port.getInfo?.());
  onProgress({ stage: 'reset', done: 0, total: 0, text: `选中的串口：${usb.name}${usb.id ? '（' + usb.id + '）' : ''}` });
  const wrong = usbMismatch(usb, 'uno'); if (wrong) throw new FlashError('open', wrong);
  const open = async (baud: number) => { try { return await openPort(port, baud); } catch (e: any) { throw new FlashError('open', '打不开这个串口：' + (/in use|already open|Failed to open/i.test(String(e?.message)) ? '别的程序（串口监视器、另一个网页）正占着它，先关掉' : String(e?.message ?? e))); } };
  let link = await open(UNO.baud);
  try { return await flashUno(link, hex, onProgress); }
  catch (e) {
    // 没人回应：老一点的板子（旧引导程序的 Nano、Duemilanove 这类）引导程序用的是 57600，换这个速度再试一遍
    if (!(e instanceof FlashError) || e.stage !== 'sync') throw e;
    await link.close(); onProgress({ stage: 'reset', done: 0, total: 0, text: '115200 没有回应，换成老引导程序用的 57600 再试' });
    link = await open(57600);
    try { return await flashUno(link, hex, onProgress); } catch (e2) { throw e2 instanceof FlashError && e2.stage === 'sync' ? e : e2; }
  } finally { await link.close(); }
}

/** 烧进虚拟板子：同一套烧录代码，对面是仿真里的真引导程序。烧完让它跑 2 秒，看新程序起没起来 */
export async function flashVirtual(hex: string, optiboot: string, onProgress: (p: FlashProgress) => void): Promise<{ bytes: number; pages: number; erased: number; serial: string; blinks: number }> {
  const uno = new VirtualUno(optiboot), yielding: SerialLink = { write: (d) => uno.write(d), read: async (n, ms) => { await sleep(0); return uno.read(n, ms); }, reset: () => uno.reset() };      // 每读一次让一下，进度条才动得起来
  const r = await flashUno(yielding, hex, onProgress);
  uno.serial = ''; uno.blinks = 0; uno.run(2);
  return { ...r, erased: uno.erased, serial: uno.serial, blinks: uno.blinks };
}
