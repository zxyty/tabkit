// 把页面里编好的固件烧进真的 Arduino Uno（浏览器的 Web Serial），或者先烧进一块「虚拟板子」试一遍。
// 协议在 packages/mcu-avr/src/stk500.ts；虚拟板子在 packages/mcu-avr/src/bootloader.ts（仿真里跑真的 Optiboot）。
import { flashUno, FlashError, UNO, type SerialLink, type FlashProgress } from '../../../packages/mcu-avr/src/stk500.ts';
import { VirtualUno } from '../../../packages/mcu-avr/src/bootloader.ts';

export { FlashError, UNO, type FlashProgress };
export const canSerial = () => typeof navigator !== 'undefined' && 'serial' in navigator;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 浏览器串口 → 烧录用的那条线。打开时用引导程序的波特率 */
async function openPort(port: any): Promise<SerialLink & { close(): Promise<void> }> {
  await port.open({ baudRate: UNO.baud, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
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
  let link; try { link = await openPort(port); } catch (e: any) { throw new FlashError('open', '打不开这个串口：' + (/in use|already open|Failed to open/i.test(String(e?.message)) ? '别的程序（串口监视器、另一个网页）正占着它，先关掉' : String(e?.message ?? e))); }
  try { return await flashUno(link, hex, onProgress); } finally { await link.close(); }
}

/** 烧进虚拟板子：同一套烧录代码，对面是仿真里的真引导程序。烧完让它跑 2 秒，看新程序起没起来 */
export async function flashVirtual(hex: string, optiboot: string, onProgress: (p: FlashProgress) => void): Promise<{ bytes: number; pages: number; erased: number; serial: string; blinks: number }> {
  const uno = new VirtualUno(optiboot), yielding: SerialLink = { write: (d) => uno.write(d), read: async (n, ms) => { await sleep(0); return uno.read(n, ms); }, reset: () => uno.reset() };      // 每读一次让一下，进度条才动得起来
  const r = await flashUno(yielding, hex, onProgress);
  uno.serial = ''; uno.blinks = 0; uno.run(2);
  return { ...r, erased: uno.erased, serial: uno.serial, blinks: uno.blinks };
}
