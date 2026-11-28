// ESP32-C3 芯片：内存映射 + 外设，跑真的芯片 ROM → 二级引导 → 应用固件。
// 地址和寄存器按乐鑫的《ESP32-C3 技术参考手册》和 esp-idf 的 soc 头文件；只实现固件实际用到的行为，
// 其余寄存器「写什么读回什么」。哪些是近似的，在各外设的注释里写明。
import { Memory, RV32, type Mmio } from './rv32.ts';
import { aesEncrypt, aesDecrypt } from '../../devices/src/wpa.ts';

const KB = 1024, PAGE = 64 * KB;
export const SRC = { WIFI_MAC: 0, I2C0: 29, GPIO: 16, UART0: 21, UART1: 22, USB_SERIAL_JTAG: 26, TG0_T0: 32, TG0_WDT: 33, TG1_T0: 34, TG1_WDT: 35, SYSTIMER0: 37, SYSTIMER1: 38, SYSTIMER2: 39, FROM_CPU0: 50 } as const;

/** 从 ELF 里按物理地址取出要装载的段 */
export function elfSegments(elf: Uint8Array): Array<{ paddr: number; vaddr: number; data: Uint8Array; memsz: number }> {
  const dv = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  if (dv.getUint32(0, false) !== 0x7f454c46 || elf[4] !== 1) throw new Error('不是 32 位 ELF');
  const phoff = dv.getUint32(28, true), phentsize = dv.getUint16(42, true), phnum = dv.getUint16(44, true), out = [];
  for (let i = 0; i < phnum; i++) { const o = phoff + i * phentsize; if (dv.getUint32(o, true) !== 1) continue; const off = dv.getUint32(o + 4, true), vaddr = dv.getUint32(o + 8, true), paddr = dv.getUint32(o + 12, true), filesz = dv.getUint32(o + 16, true), memsz = dv.getUint32(o + 20, true); if (filesz) out.push({ paddr, vaddr, data: elf.subarray(off, off + filesz), memsz }); }
  return out;
}
/** ELF 的节：名字、地址、内容（NOBITS 的没有内容） */
export function elfSections(elf: Uint8Array): Array<{ name: string; addr: number; size: number; type: number; flags: number; data: Uint8Array }> {
  const dv = new DataView(elf.buffer, elf.byteOffset, elf.byteLength), shoff = dv.getUint32(32, true), shentsize = dv.getUint16(46, true), shnum = dv.getUint16(48, true), shstr = dv.getUint16(50, true);
  const stroff = dv.getUint32(shoff + shstr * shentsize + 16, true), out = [];
  for (let i = 0; i < shnum; i++) { const o = shoff + i * shentsize, type = dv.getUint32(o + 4, true), off = dv.getUint32(o + 16, true), size = dv.getUint32(o + 20, true); let e = stroff + dv.getUint32(o, true), name = ''; while (elf[e]) name += String.fromCharCode(elf[e++]); out.push({ name, addr: dv.getUint32(o + 12, true), size, type, flags: dv.getUint32(o + 8, true), data: type === 1 ? elf.subarray(off, off + size) : new Uint8Array(0) }); }
  return out;
}
/** 把 ROM 的「初始数据」拼回 ROM 镜像。
 *  真芯片的 ROM 里，要在启动时拷进内存的数据（函数表指针等）紧跟在代码后面；ROM 自己的启动代码把它们一块块拷到内存。
 *  乐鑫发布的 ELF 里这些数据只留在各个节里（地址是内存地址），程序头只记下了每一块在 ROM 里的起始地址。
 *  这里按「接口节在前、其余在后，各按内存地址升序，内存地址相连的并成一块」的顺序，把内容放回这些起始地址；大小对不上的槽位跳过。 */
function restoreRomData(elf: Uint8Array, romImg: Uint8Array, textEnd: number, rodataStart: number): string[] {
  const notes: string[] = [], dv = new DataView(elf.buffer, elf.byteOffset, elf.byteLength), phoff = dv.getUint32(28, true), phentsize = dv.getUint16(42, true), phnum = dv.getUint16(44, true);
  const starts = new Set<number>(); for (let i = 0; i < phnum; i++) { const p = dv.getUint32(phoff + i * phentsize + 12, true); if (p >= textEnd && p <= rodataStart) starts.add(p); }
  const slots = [...starts].sort((a, b) => a - b).map((a, i, all) => ({ addr: a, size: (all[i + 1] ?? a) - a })).filter((s) => s.size > 0);
  const secs = elfSections(elf).filter((s) => s.type === 1 && s.size > 0 && s.addr >= 0x3fc80000 && s.addr < 0x3fce0000 && s.name.startsWith('.data'));
  const group = (list: typeof secs) => { const blocks: Array<{ addr: number; data: number[]; names: string[] }> = []; for (const s of list.sort((a, b) => a.addr - b.addr)) { const last = blocks.at(-1); if (last && last.addr + last.data.length === s.addr) { last.data.push(...s.data); last.names.push(s.name); } else blocks.push({ addr: s.addr, data: [...s.data], names: [s.name] }); } return blocks; };
  const blocks = [...group(secs.filter((s) => s.name.includes('.interface.'))), ...group(secs.filter((s) => !s.name.includes('.interface.')))];
  let k = 0;
  for (const b of blocks) {
    while (k < slots.length && slots[k].size !== b.data.length) { notes.push(`ROM 数据槽 0x${slots[k].addr.toString(16)}（${slots[k].size} 字节）没有对应的节，留空`); k++; }
    if (k >= slots.length) { notes.push(`节 ${b.names.join('+')} 找不到大小相符的槽位`); continue; }
    romImg.set(b.data, slots[k].addr - 0x40000000); k++;
  }
  return notes;
}
/** ELF 符号表（调试用：地址 → 函数名） */
export function elfSymbols(elf: Uint8Array): Array<{ addr: number; size: number; name: string }> {
  const dv = new DataView(elf.buffer, elf.byteOffset, elf.byteLength), shoff = dv.getUint32(32, true), shentsize = dv.getUint16(46, true), shnum = dv.getUint16(48, true), out = [];
  for (let i = 0; i < shnum; i++) { const o = shoff + i * shentsize; if (dv.getUint32(o + 4, true) !== 2) continue;
    const off = dv.getUint32(o + 16, true), size = dv.getUint32(o + 20, true), link = dv.getUint32(o + 24, true), stroff = dv.getUint32(shoff + link * shentsize + 16, true);
    for (let p = off; p < off + size; p += 16) { const type = elf[p + 12] & 15; if (type !== 2 && type !== 0) continue; let e = stroff + dv.getUint32(p, true), s = ''; while (elf[e]) s += String.fromCharCode(elf[e++]); if (s && !s.startsWith('$')) out.push({ addr: dv.getUint32(p + 4, true), size: dv.getUint32(p + 8, true), name: s }); } }
  return out.sort((a, b) => a.addr - b.addr);
}

// ── SHA 加速器用的压缩函数（FIPS 180-4）──────────────────────
const K256 = new Int32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const SHA_IV: Record<number, number[]> = { 0: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0, 0, 0, 0], 1: [0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4], 2: [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19] };
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n)), rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
function sha256Block(H: Int32Array, w16: Int32Array) {
  const w = new Int32Array(64); w.set(w16);
  for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) | 0; }
  let [a, b, c, d, e, f, g, h] = H;
  for (let i = 0; i < 64; i++) { const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0, t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0; h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0; }
  H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
}
function sha1Block(H: Int32Array, w16: Int32Array) {
  const w = new Int32Array(80); w.set(w16); for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
  let [a, b, c, d, e] = H;
  for (let i = 0; i < 80; i++) { const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6]; const t = (rotl(a, 5) + f + e + k + w[i]) | 0; e = d; d = c; c = rotl(b, 30); b = a; a = t; }
  H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e;
}
const bswap = (x: number) => ((x >>> 24) | ((x >>> 8) & 0xff00) | ((x << 8) & 0xff0000) | (x << 24)) | 0;

/** 挂在 I2C 总线上的器件。主机发起一次传输：start(是不是读) → write(每个字节) / read() → stop() */
export interface I2cDevice { start?(read: boolean): void; write(byte: number): boolean | void; read(): number; stop?(): void }

export type PinState = { gpio: number; output: boolean; level: 0 | 1; pullup: boolean; pulldown: boolean; drive: number;
  /** 这个脚由 LEDC（PWM）驱动时：占空比 0–1 和频率（赫兹） */
  pwm?: { duty: number; freq: number };
  /** 这个脚被接到了 I2C0 的时钟线或数据线（开漏：平时放开，靠上拉变高） */
  i2c?: 'scl' | 'sda' };

/** 射频前端（0x60006000）里固件会等的「完成」位：偏移 → 位。没有射频，校准瞬间「完成」，结果是寄存器里原来的值。 */
const RF_DONE: Record<number, number> = { 0x174: 1 << 16 };

export class Esp32C3 {
  mem = new Memory();
  cpu = new RV32(this.mem);
  flash: Uint8Array;
  /** 串口 0 和 USB 串口发出来的字节 */
  onUart: (byte: number, port: 'uart0' | 'usb') => void = () => {};
  onPin: (p: PinState) => void = () => {};
  /** 调试：没专门实现的寄存器被读 / 写时调用 */
  /** 调试用：每一次外设寄存器读写都报一下 */
  onTrace: ((kind: 'r' | 'w', addr: number, value: number) => void) | null = null;
  // ── AES 加速器（0x6003A000）──────────────────────────────
  // 固件里的 mbedTLS 用它做 AES（Wi-Fi 密码握手时解开组密钥就靠它）。两种用法：
  // 单块：16 字节写进 TEXT_IN，触发，从 TEXT_OUT 读结果；DMA：数据在内存里，由 GDMA 的一个通道送进来、另一个通道接结果，算完状态变成 2。
  // 只做了 128 位密钥，ECB / CBC / CTR 三种模式；别的会在 notes 里记一笔，结果是全 0。
  aes = { state: 0, out: new Int32Array(4) };
  private aesRun() {
    const m = this.mem, word = (o: number) => this.peek(0x6003a000 + o), bytes = (o: number, n: number) => { const b: number[] = []; for (let i = 0; i < n; i++) b.push((word(o + (i & ~3)) >>> ((i & 3) * 8)) & 255); return b; };
    const mode = word(0x40) & 7, dec = mode >= 4, key = bytes(0x00, 16), block = word(0x94) & 7;
    if ((mode & 3) !== 0) this.notes.push(`AES 加速器：固件要用 ${(mode & 3) === 1 ? 192 : 256} 位密钥，这里只做了 128 位，结果不对`);
    const one = (b: ArrayLike<number>) => ((mode & 3) !== 0 ? new Uint8Array(16) : dec ? aesDecrypt(key, b as any) : aesEncrypt(key, b as any));
    if (!(word(0x90) & 1)) {                                              // 单块
      const o = one(bytes(0x20, 16)); for (let i = 0; i < 4; i++) this.aes.out[i] = o[i * 4] | (o[i * 4 + 1] << 8) | (o[i * 4 + 2] << 16) | (o[i * 4 + 3] << 24);
      this.aes.state = 0; return;
    }
    // DMA：找到配给 AES（外设号 6）的收、发通道，顺着描述符链表取数据、放结果
    let outL = 0, inL = 0;
    for (let ch = 0; ch < 3; ch++) { if ((this.peek(0x6003f100 + ch * 0xc0) & 0x3f) === 6) outL = this.peek(0x6003f0e0 + ch * 0xc0); if ((this.peek(0x6003f0a0 + ch * 0xc0) & 0x3f) === 6) inL = this.peek(0x6003f080 + ch * 0xc0); }
    const input: number[] = [], want = (word(0x98) >>> 0) * 16;
    for (let d = (0x3fc00000 | (outL & 0xfffff)) >>> 0, n = 0; (outL & 0xfffff) && d && n < 64 && input.length < want; n++) { const w = m.read32(d) >>> 0, len = (w >>> 12) & 0xfff, buf = m.read32(d + 4) >>> 0; for (let i = 0; i < len; i++) input.push(m.read8(buf + i)); if (w & (1 << 30)) break; d = m.read32(d + 8) >>> 0; }
    while (input.length < want) input.push(0);
    const out = new Uint8Array(want); let iv = Uint8Array.from(bytes(0x50, 16));
    if (block !== 0 && block !== 1 && block !== 3) this.notes.push(`AES 加速器：没做的分组模式 ${block}`);
    for (let k = 0; k < want; k += 16) {
      const b = input.slice(k, k + 16);
      if (block === 1) { if (dec) { const p = one(b); for (let i = 0; i < 16; i++) out[k + i] = p[i] ^ iv[i]; iv = Uint8Array.from(b); } else { const c = aesEncrypt(key, b.map((x, i) => x ^ iv[i])); out.set(c, k); iv = c; } }
      else if (block === 3) { const ks = aesEncrypt(key, iv); for (let i = 0; i < 16; i++) out[k + i] = b[i] ^ ks[i]; for (let i = 15; i >= 0 && ++iv[i] === 256 % 256; i--) ; }
      else out.set(one(b), k);
    }
    if (block === 1 || block === 3) for (let i = 0; i < 16; i += 4) this.reg.set(0x6003a050 + i, iv[i] | (iv[i + 1] << 8) | (iv[i + 2] << 16) | (iv[i + 3] << 24));
    let done = 0;
    for (let d = (0x3fc00000 | (inL & 0xfffff)) >>> 0, n = 0; (inL & 0xfffff) && d && n < 64 && done < want; n++) {
      const w = m.read32(d) >>> 0, size = w & 0xfff, buf = m.read32(d + 4) >>> 0, len = Math.min(size, want - done);
      for (let i = 0; i < len; i++) m.write8(buf + i, out[done + i]); done += len;
      m.write32(d, size | (len << 12) | (done >= want ? 1 << 30 : 0));     // 长度、是不是最后一段、所有权还给固件
      d = m.read32(d + 8) >>> 0;
    }
    this.aes.state = 2;
  }

  // ── Wi-Fi MAC（0x60033000）──────────────────────────────
  // 乐鑫没有公开这块寄存器。这里的布局是对着固件的读写一步步试出来的，和已经被逆向过的老款 ESP32 同构：
  // 接收：固件把一串 DMA 描述符（长度字、缓冲区指针、下一个）的头写进 0x088，硬件收到一帧就填进「所有权在硬件」的那个描述符，
  //       缓冲区里先是 48 字节的接收信息（信号强度、信道、时间戳、长度），后面是 802.11 帧；然后置中断状态 0xc3c，固件写 0xc40 清。
  // 发送：固件把描述符地址的低 20 位写进发送槽的寄存器，最高两位置 1 就发；发完置「发送完成」中断和 0xcb0 里这个槽的位，固件写 0xcac 清。
  // 没有模拟的：信道（发什么都收得到）、速率、重传、冲突、功率。
  wifi = { intRaw: 0, txDone: 0, rxNext: 0, rxLast: 0, dropped: 0, sent: 0, received: 0 };
  /** 板子发出了一帧 802.11（不含帧尾的校验） */
  onWifiTx: ((frame: Uint8Array) => void) | null = null;
  private wifiTx(plcp0: number, slot: number) {
    const m = this.mem, parts: number[] = [];
    for (let d = (0x3fc00000 | (plcp0 & 0xfffff)) >>> 0, n = 0; d && n < 16; n++) {
      const w = m.read32(d) >>> 0, len = (w >>> 12) & 0xfff, buf = m.read32(d + 4) >>> 0;
      for (let i = 0; i < len; i++) parts.push(m.read8(buf + i));
      if (w & (1 << 30)) break; d = m.read32(d + 8) >>> 0;
    }
    this.wifi.sent++; this.wifi.intRaw |= 0x80; this.wifi.txDone |= 1 << slot; this.raise(SRC.WIFI_MAC, true);
    this.onWifiTx?.(Uint8Array.from(parts.slice(0, Math.max(0, parts.length - 4))));
  }
  /** 空中来了一帧 802.11（不含校验）：放进固件准备好的接收缓冲区，触发接收中断。接收没开或者缓冲区满了返回 false。 */
  wifiRx(frame: Uint8Array, o: { rssi?: number; channel?: number } = {}): boolean {
    const m = this.mem; if (!this.wifi.rxNext && this.wifi.rxLast) this.wifi.rxNext = m.read32(this.wifi.rxLast + 8) >>> 0;
    const d = this.wifi.rxNext;
    if (!(this.peek(0x60033084) >>> 31) || !d) { this.wifi.dropped++; return false; }
    const w = m.read32(d) >>> 0, size = w & 0xfff, buf = m.read32(d + 4) >>> 0, len = 48 + frame.length + 4;
    if (!(w >>> 31) || len > size) { this.wifi.dropped++; return false; }
    for (let i = 0; i < 48; i += 4) m.write32(buf + i, 0);
    m.write32(buf, ((o.rssi ?? -45) & 0xff) | (0x0b << 8) | (((frame.length + 4) & 0xfff) << 16) | (1 << 28) | (1 << 30));   // 信号强度、速率、长度、「目的地址是我」「是我连的那个网络」 m.write32(buf + 8, ((o.channel ?? 6) & 15) << 8);
    m.write32(buf + 12, Math.floor(this.time * 1e6) | 0); m.write32(buf + 20, -96 & 0xff); m.write32(buf + 44, (frame.length + 4) & 0xfff);
    for (let i = 0; i < frame.length; i++) m.write8(buf + 48 + i, frame[i]);
    for (let i = 0; i < 4; i++) m.write8(buf + 48 + frame.length + i, 0);
    m.write32(d, size | (len << 12) | (1 << 30));                    // 长度、这一帧到此为止、所有权还给固件
    this.wifi.rxLast = d; this.wifi.rxNext = m.read32(d + 8) >>> 0; this.wifi.received++;
    this.wifi.intRaw |= 0x1000024; this.raise(SRC.WIFI_MAC, true);
    return true;
  }
  onUnknown: ((kind: 'r' | 'w', addr: number, value: number) => void) | null = null;
  /** 装载时值得知道的情况（比如 ROM 数据哪一块没对上） */
  notes: string[] = [];
  private reg = new Map<number, number>();           // 通用寄存器：写什么读回什么
  private vflash: Uint8Array;                        // 经 MMU 映射后的闪存视图（指令总线和数据总线看到的是同一份）
  private mmu = new Int32Array(128).fill(0x100);
  // 中断矩阵
  private srcLevel = new Uint8Array(64); private srcMap = new Uint8Array(64); private intEnable = 0; private intPri = new Uint8Array(32); private intThresh = 0; private intType = 0; private edgeLatch = 0;
  // 系统定时器（16MHz 计数；CPU 160MHz，10 个周期一拍）
  private st = { conf: 0x46000000, unitLoad: [0, 0], unitOffset: [0, 0], latched: [0, 0], target: [0, 0, 0], tconf: [0, 0, 0], next: [Infinity, Infinity, Infinity], intEna: 0, intRaw: 0 };
  // 串口接收
  private rx: { uart0: number[]; usb: number[] } = { uart0: [], usb: [] };
  private uart = { intEna: 0, intRaw: 0, conf1: 0x60 };
  private usbj = { intEna: 0, intRaw: 0 };
  private gpio = { out: 0, enable: 0, in: 0, intStatus: 0, pin: new Int32Array(22), iomux: new Int32Array(22).fill(0x800), funcOut: new Int32Array(22).fill(0x80) };
  private spi = { w: new Int32Array(16), addr: 0, user: 0, user1: 0, user2: 0, mosiDlen: 0, misoDlen: 0, status: 0, wel: false, ctrl: 0 };
  private rng = 0x2545f491;
  private tg = [{ cali: 0 }, { cali: 0 }];
  private adc = { intRaw: 0, intEna: 0, data: [0, 0] };
  private delayLoop = 0;
  // I2C0 主机：按命令表执行（起始 / 写 / 读 / 停止 / 结束），一次传输瞬间完成
  private i2c = { cmd: new Int32Array(8), tx: [] as number[], rx: [] as number[], intRaw: 0, intEna: 0, dev: null as I2cDevice | null, expectAddr: false, busy: false };
  /** 地址 → 总线上的器件（没有就返回 null，主机会收到 NACK）。由外面的电路层提供：器件得真的接对了线才找得到 */
  i2cDevice: (addr: number) => I2cDevice | null = () => null;
  /** 每次寻址的结果（调试和证据链用） */
  onI2c: (e: { addr: number; read: boolean; ack: boolean }) => void = () => {};
  /** I2C0 现在接在哪两个脚上（GPIO 矩阵里的 53 号是时钟、54 号是数据） */
  i2cPins(): { scl: number | null; sda: number | null } { let scl: number | null = null, sda: number | null = null; for (let n = 0; n < 22; n++) { const sig = this.gpio.funcOut[n] & 0xff; if (sig === 53) scl = n; else if (sig === 54) sda = n; } return { scl, sda }; }
  private i2cRun() {
    const c = this.i2c;
    for (let k = 0; k < 8; k++) {
      const cmd = c.cmd[k]; if (cmd < 0) continue;                                              // bit31 = 已执行
      const op = (cmd >>> 11) & 7, n = cmd & 0xff, ackEn = !!(cmd & 0x100), ackExp = (cmd >>> 9) & 1;
      c.cmd[k] = cmd | (1 << 31);
      if (op === 6) { c.dev?.stop?.(); c.dev = null; c.expectAddr = true; c.busy = true; }       // 起始 / 重复起始
      else if (op === 1) {                                                                       // 写
        for (let j = 0; j < n; j++) {
          if (!c.tx.length) { c.intRaw |= 1 << 6; break; }
          const b = c.tx.shift()!; let ack: boolean;
          if (c.expectAddr) { const addr = b >> 1, read = !!(b & 1); c.dev = this.i2cDevice(addr); ack = !!c.dev; c.dev?.start?.(read); c.expectAddr = false; this.onI2c({ addr, read, ack }); }
          else ack = c.dev ? c.dev.write(b) !== false : false;
          if (ackEn && (ack ? 0 : 1) !== ackExp) { c.dev?.stop?.(); c.dev = null; c.busy = false; c.tx.length = 0; c.intRaw |= 1 << 10; this.i2cIrq(); return; }  // 没有应答：NACK 中断，控制器自己发停止位放开总线（驱动接着会等「总线不忙」）
        }
      } else if (op === 3) { for (let j = 0; j < n; j++) c.rx.push(c.dev ? c.dev.read() & 0xff : 0xff); }   // 读
      else if (op === 2) { c.dev?.stop?.(); c.dev = null; c.busy = false; c.intRaw |= 1 << 7; this.i2cIrq(); return; }   // 停止：传输完成
      else if (op === 4) { c.intRaw |= 1 << 3; this.i2cIrq(); return; }                          // 结束：占着总线等下一批命令
    }
    this.i2cIrq();
  }
  private i2cIrq() { this.raise(SRC.I2C0, !!(this.i2c.intRaw & this.i2c.intEna)); }
  /** 延时循环里快进掉的周期数（调试用） */
  skipped = 0;
  /** 各 ADC 通道上的电压（伏）：通道 0–4 是 GPIO0–4，由外面的电路设置 */
  adcVolts: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  // SHA 加速器：消息块和摘要在寄存器里按「内存里的字节顺序」摆放，所以进出压缩函数都要换一次字节序
  private sha = { mode: 2, h: new Int32Array(8), m: new Int32Array(16) };
  private shaRun(first: boolean) {
    const s = this.sha, H = new Int32Array(8), w = s.m.map(bswap);
    if (first) H.set(SHA_IV[s.mode] ?? SHA_IV[2]); else H.set(s.h.map(bswap));
    if (s.mode === 0) sha1Block(H, w); else sha256Block(H, w);
    s.h.set(H.map(bswap));
  }

  constructor({ rom, flash }: { rom: Uint8Array; flash: Uint8Array }) {
    const m = this.mem;
    // ROM：指令段在 0x40000000；数据段在数据总线上看是 0x3FF00000，对应 ROM 镜像偏移 0x40000 处
    const romImg = new Uint8Array(0x60000);
    const segs = elfSegments(rom).filter((s) => s.paddr >= 0x40000000 && s.paddr + s.data.length <= 0x40060000 && s.vaddr >= 0x3ff00000);   // 只要代码段和只读数据段
    for (const s of segs) romImg.set(s.data, s.paddr - 0x40000000);
    // 发布的 ELF 里有的节（比如 .rodata.interface，里面是 ROM 内存布局表的指针）没有被程序头覆盖：凡是地址落在 ROM 范围里的节都按节表装一遍
    for (const s of elfSections(rom)) { if (s.type !== 1 || !s.size) continue; if (s.addr >= 0x3ff00000 && s.addr + s.size <= 0x3ff20000) romImg.set(s.data, 0x40000 + s.addr - 0x3ff00000); else if (s.addr >= 0x40000000 && s.addr + s.size <= 0x40060000) romImg.set(s.data, s.addr - 0x40000000); }
    const text = segs.find((s) => s.vaddr === 0x40000000), rodata = segs.find((s) => s.vaddr >= 0x3ff00000 && s.vaddr < 0x3ff20000);
    this.notes = text && rodata ? restoreRomData(rom, romImg, text.paddr + text.data.length, rodata.paddr) : ['ROM 文件里没找到代码段或只读数据段'];
    m.add('irom', 0x40000000, 0x60000, false, romImg);
    m.add('drom', 0x3ff00000, 0x20000, false, romImg.subarray(0x40000, 0x60000));
    // 内部 RAM：同一块 384KB，数据总线从 0x3FC80000 看，指令总线从 0x40380000 看；前面还有 16KB 只能从指令总线访问
    const ram = new Uint8Array(0x60000);
    m.add('dram', 0x3fc80000, 0x60000, true, ram); m.add('iram', 0x40380000, 0x60000, true, ram); m.add('iram0', 0x4037c000, 0x4000, true);
    m.add('rtc', 0x50000000, 0x2000, true);
    // 外部闪存（4MB），经缓存 MMU 按 64KB 一页映射到 0x3C000000（数据）和 0x42000000（指令）
    this.flash = new Uint8Array(4 * KB * KB).fill(0xff); this.flash.set(flash.subarray(0, this.flash.length));
    this.vflash = new Uint8Array(0x800000);
    m.add('drom-flash', 0x3c000000, 0x800000, false, this.vflash); m.add('irom-flash', 0x42000000, 0x800000, false, this.vflash);
    m.mmio = this.mmio;
    // 各引脚驱动档的复位值（数据手册）：GPIO2–5 是 10mA 档，GPIO18/19 是 40mA 档，其余 20mA 档
    for (let n = 0; n < 22; n++) this.gpio.iomux[n] = ([2, 3, 4, 5].includes(n) ? 1 : n === 18 || n === 19 ? 3 : 2) << 10;
    // ROM 的延时函数 ets_delay_us 里那个「等周期计数器走到目标值」的空转循环，可以整段快进（见 run）
    const delay = elfSymbols(rom).find((s) => s.name === 'ets_delay_us');
    if (delay && this.mem.read16(delay.addr + 0x10) === 0x27f3 && this.mem.read16(delay.addr + 0x12) === 0x8020 && this.mem.read16(delay.addr + 0x14) === 0x8f99) this.delayLoop = delay.addr + 0x10;
    else this.notes.push('没在 ROM 里认出 ets_delay_us 的等待循环：延时期间不快进，会比较慢');
    this.cpu.lockMie = true; this.cpu.mie = -1;        // C3 的中断开关在中断矩阵里，不在 mie
    this.cpu.reset(0x40000000);
  }

  /** 现在的仿真时间（秒）：按一条指令一个 160MHz 时钟周期算 */
  get time() { return this.cpu.cycles / 160e6; }
  private ticks() { return Math.floor(this.cpu.cycles / 10); }

  // ── 中断矩阵 ────────────────────────────────────────────
  private raise(src: number, level: boolean) { if (this.srcLevel[src] === +level) return; this.srcLevel[src] = +level; this.updateIrq(); }
  private updateIrq() {
    // 每条 CPU 中断线的电平 = 映射到它的所有中断源的「或」；再过使能、优先级阈值，挑优先级最高的一条给 CPU
    let lines = 0;
    for (let s = 0; s < 62; s++) if (this.srcLevel[s]) lines |= 1 << this.srcMap[s];
    lines &= this.intEnable & ~1;
    let best = 0, bestPri = 0;
    // 优先级不低于阈值的才送达（esp-idf 平时把阈值设成 1，普通中断的优先级也是 1；进临界区时把阈值抬高来屏蔽）
    for (let n = 1; n < 32; n++) if (lines & (1 << n) && this.intPri[n] > 0 && this.intPri[n] >= this.intThresh && this.intPri[n] >= bestPri) { best = n; bestPri = this.intPri[n]; }
    this.cpu.mip = best ? 1 << best : 0;
  }

  /** 调试：中断矩阵现在的样子 */
  irqState() {
    const sources: string[] = []; for (let s = 0; s < 62; s++) if (this.srcMap[s] || this.srcLevel[s]) sources.push(`源${s}→线${this.srcMap[s]}${this.srcLevel[s] ? '(高)' : ''}`);
    const pri: string[] = []; for (let n = 1; n < 32; n++) if (this.intPri[n]) pri.push(`线${n}:${this.intPri[n]}`);
    return `使能=0x${(this.intEnable >>> 0).toString(16)} 阈值=${this.intThresh} 优先级[${pri.join(' ')}] ${sources.join(' ')} mip=0x${(this.cpu.mip >>> 0).toString(16)} mstatus=0x${this.cpu.mstatus.toString(16)}`;
  }

  // ── 闪存芯片（挂在 SPI1 上）──────────────────────────────
  private remap(i: number) { const e = this.mmu[i]; if (e & 0x100) this.vflash.fill(0, i * PAGE, (i + 1) * PAGE); else { const page = e & 0xff, src = this.flash.subarray(page * PAGE, (page + 1) * PAGE); this.vflash.set(src, i * PAGE); if (src.length < PAGE) this.vflash.fill(0xff, i * PAGE + src.length, (i + 1) * PAGE); } }
  private flashChanged(addr: number, len: number) { for (let i = 0; i < 128; i++) { const e = this.mmu[i]; if (e & 0x100) continue; const base = (e & 0xff) * PAGE; if (addr < base + PAGE && addr + len > base) this.remap(i); } }
  private wBytes(n: number) { const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = (this.spi.w[i >> 2] >>> ((i & 3) * 8)) & 0xff; return out; }
  private setW(bytes: ArrayLike<number>) { this.spi.w.fill(0); for (let i = 0; i < bytes.length && i < 64; i++) this.spi.w[i >> 2] |= bytes[i] << ((i & 3) * 8); }
  /** 执行一次闪存命令：命令字节、地址、要写的数据、要读多少字节 */
  private flashCmd(cmd: number, addr: number, mosi: Uint8Array, readLen: number): Uint8Array {
    const f = this.flash, s = this.spi, out = new Uint8Array(readLen), A = addr % f.length;
    switch (cmd) {
      case 0x9f: out.set([0xc8, 0x40, 0x16].slice(0, readLen)); break;                         // JEDEC ID：GD25Q32（4MB）
      case 0x05: out.fill((s.status & 0xfc) | (s.wel ? 2 : 0)); break;                          // 状态寄存器 1（忙位永远是 0：擦写瞬间完成）
      case 0x35: out.fill((s.status >> 8) & 0xff); break;                                       // 状态寄存器 2（QE 位）
      case 0x15: out.fill(0); break;
      case 0x01: if (mosi.length) s.status = mosi[0] | ((mosi[1] ?? (s.status >> 8)) << 8); s.wel = false; break;
      case 0x31: if (mosi.length) s.status = (s.status & 0xff) | (mosi[0] << 8); s.wel = false; break;
      case 0x06: s.wel = true; break; case 0x04: s.wel = false; break;
      case 0x03: case 0x0b: case 0x3b: case 0x6b: case 0xbb: case 0xeb: for (let i = 0; i < readLen; i++) out[i] = f[(A + i) % f.length]; break;
      case 0x02: case 0x32: if (s.wel) { for (let i = 0; i < mosi.length; i++) f[(A + i) % f.length] &= mosi[i]; this.flashChanged(A, mosi.length); } s.wel = false; break;   // 编程只能把 1 写成 0
      case 0x20: if (s.wel) { f.fill(0xff, A & ~0xfff, (A & ~0xfff) + 0x1000); this.flashChanged(A & ~0xfff, 0x1000); } s.wel = false; break;
      case 0x52: if (s.wel) { f.fill(0xff, A & ~0x7fff, (A & ~0x7fff) + 0x8000); this.flashChanged(A & ~0x7fff, 0x8000); } s.wel = false; break;
      case 0xd8: if (s.wel) { f.fill(0xff, A & ~0xffff, (A & ~0xffff) + 0x10000); this.flashChanged(A & ~0xffff, 0x10000); } s.wel = false; break;
      case 0xc7: case 0x60: if (s.wel) { f.fill(0xff); this.flashChanged(0, f.length); } s.wel = false; break;
      case 0x5a: out.fill(0xff); break;                                                          // SFDP：没有
      case 0x4b: out.set([0x54, 0x61, 0x62, 0x6b, 0x69, 0x74, 0x43, 0x33].slice(0, readLen)); break;
      case 0xab: case 0xb9: case 0x66: case 0x99: case 0x50: case 0x7a: case 0x75: break;
      default: this.onUnknown?.('w', 0xf1a50000 | cmd, addr);
    }
    return out;
  }
  private spiExec(v: number) {
    const s = this.spi;
    if (v & (1 << 18)) {                                                                        // USR：按 USER / USER1 / USER2 描述的阶段走
      const cmd = s.user & (1 << 31) ? s.user2 & 0xff : 0, addrBits = s.user & (1 << 30) ? ((s.user1 >>> 26) & 63) + 1 : 0;
      const addr = addrBits >= 32 ? s.addr : addrBits ? s.addr & ((1 << addrBits) - 1) : 0;      // C3 上地址放在寄存器低位（不像老的 ESP32 那样左对齐）
      const mosi = s.user & (1 << 27) ? this.wBytes(Math.min(64, ((s.mosiDlen & 0x3ff) + 8) >> 3)) : new Uint8Array(0);
      const readLen = s.user & (1 << 28) ? Math.min(64, ((s.misoDlen & 0x3ff) + 8) >> 3) : 0;
      const out = this.flashCmd(cmd, addr & 0xffffff, mosi, readLen); if (readLen) this.setW(out);
    }
    if (v & (1 << 28)) this.setW(this.flashCmd(0x9f, 0, new Uint8Array(0), 3));                 // 老式命令位：读 ID、读状态、写使能、擦除、编程、读
    if (v & (1 << 27)) s.status = (s.status & ~0xff) | this.flashCmd(0x05, 0, new Uint8Array(0), 1)[0];
    if (v & (1 << 30)) s.wel = true; if (v & (1 << 29)) s.wel = false;
    if (v & (1 << 24)) this.flashCmd(0x20, s.addr & 0xffffff, new Uint8Array(0), 0);
    if (v & (1 << 23)) this.flashCmd(0xd8, s.addr & 0xffffff, new Uint8Array(0), 0);
    if (v & (1 << 22)) this.flashCmd(0xc7, 0, new Uint8Array(0), 0);
    if (v & (1 << 25)) this.flashCmd(0x02, s.addr & 0xffffff, this.wBytes(Math.min(64, ((s.mosiDlen & 0x3ff) + 8) >> 3)), 0);
    if (v & (1 << 31)) this.setW(this.flashCmd(0x03, s.addr & 0xffffff, new Uint8Array(0), Math.min(64, ((s.misoDlen & 0x3ff) + 8) >> 3)));
  }

  // ── 系统定时器 ──────────────────────────────────────────
  private unitNow(u: number) { return this.ticks() + this.st.unitOffset[u]; }
  private armTarget(i: number) {
    const c = this.st.tconf[i], unit = (c >>> 31) & 1, enabled = this.st.conf & (1 << (24 - i));
    if (!enabled) { this.st.next[i] = Infinity; return; }
    const now = this.unitNow(unit);
    if (c & (1 << 30)) { const period = c & 0x3ffffff; this.st.next[i] = period ? now + period : Infinity; (this.st as any)[`u${i}`] = unit; }
    else this.st.next[i] = this.st.target[i];
  }
  private pollTimers() {
    const st = this.st;
    for (let i = 0; i < 3; i++) {
      if (st.next[i] === Infinity) continue;
      const c = st.tconf[i], unit = (c >>> 31) & 1, now = this.unitNow(unit);
      if (now < st.next[i]) continue;
      st.intRaw |= 1 << i;
      if (c & (1 << 30)) { const period = c & 0x3ffffff; st.next[i] += period; if (st.next[i] <= now) st.next[i] = now + period; } else st.next[i] = Infinity;
    }
    for (let i = 0; i < 3; i++) this.raise(SRC.SYSTIMER0 + i, !!(st.intRaw & st.intEna & (1 << i)));
  }
  /** 离下一次定时器到点还有多少个 CPU 周期（WFI 时用来快进） */
  private cyclesToNextAlarm(): number {
    let best = Infinity;
    for (let i = 0; i < 3; i++) if (this.st.next[i] !== Infinity && this.st.intEna & (1 << i)) best = Math.min(best, (this.st.next[i] - this.unitNow((this.st.tconf[i] >>> 31) & 1)) * 10);
    return best;
  }

  // ── 串口 ────────────────────────────────────────────────
  /** 往串口 0 / USB 串口送字节（相当于电脑那头打字） */
  send(text: string | Uint8Array, port: 'uart0' | 'usb' = 'uart0') { const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text; this.rx[port].push(...bytes); this.updateSerialIrq(); }
  /** 接收 FIFO 还能放多少字节（真芯片的 UART FIFO 是 128 字节，超了会丢） */
  rxFree(port: 'uart0' | 'usb' = 'uart0') { return Math.max(0, 120 - this.rx[port].length); }
  private updateSerialIrq() {
    const thr = this.uart.conf1 & 0x1ff || 1;
    if (this.rx.uart0.length >= thr) this.uart.intRaw |= 1; if (this.rx.uart0.length) this.uart.intRaw |= 1 << 8;        // RXFIFO_FULL、RXFIFO_TOUT
    this.raise(SRC.UART0, !!(this.uart.intRaw & this.uart.intEna));
    if (this.rx.usb.length) this.usbj.intRaw |= 1 << 2;                                                                    // SERIAL_OUT_RECV_PKT
    this.raise(SRC.USB_SERIAL_JTAG, !!(this.usbj.intRaw & this.usbj.intEna));
  }

  // ── GPIO ────────────────────────────────────────────────
  /** LEDC（PWM）：某个脚如果经 GPIO 矩阵接到了 LEDC 的输出信号（45–50 号），算出它的占空比和频率。
   *  频率 = 时钟 ÷ (分频 ÷ 256) ÷ 2^分辨率；占空比 = (duty >> 4) ÷ 2^分辨率。时钟：1 = APB 80MHz，2 = RC 17.5MHz，3 = 晶振 40MHz。 */
  private ledcOf(gpio: number): { duty: number; freq: number } | undefined {
    const sig = this.gpio.funcOut[gpio] & 0xff; if (sig < 45 || sig > 50) return undefined;
    const base = 0x60019000, ch = sig - 45, conf0 = this.peek(base + ch * 0x14), tconf = this.peek(base + 0xa0 + (conf0 & 3) * 8);
    if (!(conf0 & 4)) return { duty: conf0 & 8 ? 1 : 0, freq: 0 };                               // 输出没使能：停在空闲电平
    const res = tconf & 15, div = (tconf >>> 4) & 0x3ffff, clk = [0, 80e6, 17.5e6, 40e6][this.peek(base + 0xd0) & 3];
    const duty = Math.min(1, (this.peek(base + ch * 0x14 + 8) >>> 4) / (1 << res));
    return { duty, freq: div && clk ? clk / (div / 256) / (1 << res) : 0 };
  }
  private pinChanged(mask: number) { for (let n = 0; n < 22; n++) if (mask & (1 << n)) { const mux = this.gpio.iomux[n], pwm = this.ledcOf(n), sig = this.gpio.funcOut[n] & 0xff, i2c = sig === 53 ? 'scl' as const : sig === 54 ? 'sda' as const : undefined; this.onPin({ gpio: n, i2c, output: !i2c && !!(this.gpio.enable & (1 << n)), level: pwm ? (pwm.duty > 0 ? 1 : 0) : ((this.gpio.out >> n) & 1) as 0 | 1, pullup: !!(mux & (1 << 8)), pulldown: !!(mux & (1 << 7)), drive: (mux >> 10) & 3, pwm }); } }
  /** 外面的电路把某个引脚拉高 / 拉低（输入） */
  setInput(gpio: number, level: 0 | 1) {
    const old = (this.gpio.in >> gpio) & 1; if (old === level) return;
    this.gpio.in = level ? this.gpio.in | (1 << gpio) : this.gpio.in & ~(1 << gpio);
    const type = (this.gpio.pin[gpio] >> 7) & 7, ena = (this.gpio.pin[gpio] >> 13) & 31;
    if (ena && ((type === 1 && level) || (type === 2 && !level) || type === 3 || (type === 4 && !level) || (type === 5 && level))) { this.gpio.intStatus |= 1 << gpio; this.raise(SRC.GPIO, true); }
  }

  // ── 外设寄存器 ──────────────────────────────────────────
  private mmio: Mmio = {
    read: (addr, size) => { const a = addr & ~3, v = this.read32(a); this.onTrace?.('r', a, v); return size === 4 ? v : (v >>> ((addr & 3) * 8)) & (size === 1 ? 0xff : 0xffff); },
    write: (addr, size, value) => { const a = addr & ~3; if (this.onTrace) this.onTrace('w', a, size === 4 ? value : (this.peek(a) & ~((size === 1 ? 0xff : 0xffff) << ((addr & 3) * 8))) | ((value << ((addr & 3) * 8)) & ((size === 1 ? 0xff : 0xffff) << ((addr & 3) * 8)))); if (size === 4) return this.write32(a, value); const sh = (addr & 3) * 8, mask = (size === 1 ? 0xff : 0xffff) << sh; this.write32(a, (this.peek(a) & ~mask) | ((value << sh) & mask)); },
  };
  private peek(a: number) { return this.reg.get(a) ?? 0; }
  private read32(a: number): number {
    const page = a >>> 12, o = a & 0xfff;
    switch (page) {
      case 0x60000: case 0x60010:                                                               // UART0 / UART1
        if (page === 0x60000) {
          if (o === 0x00) { const b = this.rx.uart0.shift() ?? 0; if (!this.rx.uart0.length) { this.uart.intRaw &= ~0x101; this.updateSerialIrq(); } return b; }
          if (o === 0x04) return this.uart.intRaw; if (o === 0x08) return this.uart.intRaw & this.uart.intEna; if (o === 0x0c) return this.uart.intEna;
          if (o === 0x1c) return Math.min(this.rx.uart0.length, 127);                            // STATUS：接收 FIFO 里有几个；发送 FIFO 永远是空的
          if (o === 0x24) return this.uart.conf1;
        }
        if (o === 0x1c) return 0; if (o === 0x7c) return 0x2008190; if (o === 0x6c) return 0;      // DATE；FSM 空闲
        break;
      case 0x60002: {                                                                           // SPI1：闪存控制器
        if (o === 0x00) return 0;                                                               // 命令瞬间完成
        if (o >= 0x58 && o < 0x98) return this.spi.w[(o - 0x58) >> 2];
        if (o === 0x04) return this.spi.addr; if (o === 0x18) return this.spi.user; if (o === 0x1c) return this.spi.user1; if (o === 0x20) return this.spi.user2;
        if (o === 0x24) return this.spi.mosiDlen; if (o === 0x28) return this.spi.misoDlen; if (o === 0x2c) return this.spi.status; if (o === 0x08) return this.spi.ctrl;
        if (o === 0x54) return 0;                                                               // FSM 空闲
        break;
      }
      case 0x60003: if (o === 0x54) return 0; break;                                            // SPI0（缓存取数用）：FSM 空闲
      case 0x60004:                                                                             // GPIO
        if (o === 0x04) return this.gpio.out; if (o === 0x20) return this.gpio.enable; if (o === 0x38) return 0xc;      // STRAP：GPIO9=1、GPIO8=1 → 从闪存启动
        if (o === 0x3c) return (this.gpio.in & ~this.gpio.enable) | (this.gpio.out & this.gpio.enable);
        if (o === 0x44) return this.gpio.intStatus; if (o === 0x5c) return this.gpio.intStatus;
        if (o >= 0x74 && o < 0x74 + 22 * 4) return this.gpio.pin[(o - 0x74) >> 2];
        if (o >= 0x554 && o < 0x554 + 22 * 4) return this.gpio.funcOut[(o - 0x554) >> 2];
        break;
      case 0x60013: {                                                                           // I2C0
        const c = this.i2c;
        if (o === 0x08) return (c.rx.length << 8) | (c.tx.length << 18) | (c.busy ? 1 << 4 : 0);  // SR：收发 FIFO 里各有几个字节
        if (o === 0x1c) return c.rx.shift() ?? 0;
        if (o === 0x20) return c.intRaw; if (o === 0x28) return c.intEna; if (o === 0x2c) return c.intRaw & c.intEna;
        if (o >= 0x58 && o < 0x78) return c.cmd[(o - 0x58) >> 2];
        if (o === 0x04) return this.peek(a) & ~((1 << 5) | (1 << 10) | (1 << 11));                // 启动、复位、更新配置这几位写完自己清掉
        if (o === 0x18) return this.peek(a) & ~(3 << 12);
        break;
      }
      case 0x60019: if (o < 0x78 && o % 0x14 === 0x10) return this.peek(a - 8); break;              // LEDC：「当前占空比」只读寄存器跟着设置值走（没有模拟渐变）
      case 0x60009: if (o >= 4 && o < 4 + 22 * 4) return this.gpio.iomux[(o - 4) >> 2]; break;  // IO_MUX
      case 0x60008:
        if (o < 0x800) {                                                                        // RTC_CNTL
          if (o === 0x38) return 0x1;                                                           // 复位原因：上电
          if (o === 0x10) return Math.floor(this.time * 136000) | 0; if (o === 0x14) return Math.floor(this.time * 136000 / 4294967296);
          break;
        }
        // eFuse：MAC 7C:DF:A1:A2:B3:C4，芯片版本 v0.3（和 rev3 的 ROM 对应），其余全 0（没有烧过）
        if (o === 0x844) return 0xa1a2b3c4 | 0; if (o === 0x848) return 0x7cdf; if (o === 0x850) return 3 << 18;
        if (o === 0x8d4 || o === 0x8cc) return 0;                                               // CMD：读写瞬间完成
        break;
      case 0x6000e: return a === 0x6000e050 ? this.peek(a) | (7 << 24) : (this.peek(a) | (1 << 24)) & ~(1 << 25);   // 模拟 I2C 主机：状态机空闲、不忙；PLL 校准已完成
      case 0x60033: if (o === 0xc3c) return this.wifi.intRaw; if (o === 0xcb0) return this.wifi.txDone; if (o === 0x08c) return this.wifi.rxNext; if (o === 0x090) return this.wifi.rxLast; if (o === 0xd14) { const v = this.peek(a); return v & 2 ? v | 1 : v; } break;   // Wi-Fi MAC：让它停就立刻「停好了」
      case 0x60006: { const d = RF_DONE[o]; if (d) return this.peek(a) | d; break; }              // 射频前端：各项校准的「完成」位立刻为 1
      case 0x6001f: case 0x60020: {                                                             // 定时器组 0 / 1
        const g = this.tg[page === 0x6001f ? 0 : 1];
        if (o === 0x68) return this.peek(a) | (1 << 15);                                        // RTC 校准：立即完成
        if (o === 0x6c) return g.cali << 7;
        if (o === 0x80) return 0;
        break;
      }
      case 0x60023: {                                                                           // 系统定时器
        const st = this.st;
        if (o === 0x00) return st.conf; if (o === 0x04 || o === 0x08) return 1 << 29;            // 锁存值有效
        if (o === 0x40) return Math.floor(st.latched[0] / 4294967296); if (o === 0x44) return st.latched[0] | 0;
        if (o === 0x48) return Math.floor(st.latched[1] / 4294967296); if (o === 0x4c) return st.latched[1] | 0;
        if (o === 0x64) return st.intEna; if (o === 0x68) return st.intRaw; if (o === 0x70) return st.intRaw & st.intEna;
        if (o >= 0x34 && o <= 0x3c) return st.tconf[(o - 0x34) >> 2];
        break;
      }
      case 0x60026: if (o === 0x0b0) { this.rng = (Math.imul(this.rng, 1664525) + 1013904223) | 0; return this.rng ^ (this.cpu.cycles | 0); } break;   // 随机数寄存器（伪随机，可复现）
      case 0x6003a: if (o === 0x4c) return this.aes.state; if (o >= 0x30 && o < 0x40) return this.aes.out[(o - 0x30) >> 2]; break;   // AES 加速器：状态、单块模式的结果
      case 0x6003b:                                                                             // SHA 加速器
        if (o === 0x00) return this.sha.mode; if (o === 0x18) return 0;                          // 不忙：一块瞬间算完
        if (o >= 0x40 && o < 0x60) return this.sha.h[(o - 0x40) >> 2]; if (o >= 0x80 && o < 0xc0) return this.sha.m[(o - 0x80) >> 2];
        break;
      case 0x60040:                                                                             // SAR ADC
        if (o === 0x44) return this.adc.intRaw; if (o === 0x4c) return this.adc.intRaw & this.adc.intEna; if (o === 0x40) return this.adc.intEna;
        if (o === 0x2c) return this.adc.data[0]; if (o === 0x30) return this.adc.data[1];
        break;
      case 0x60043:                                                                             // USB 串口 / JTAG
        if (o === 0x00) { const b = this.rx.usb.shift() ?? 0; if (!this.rx.usb.length) { this.usbj.intRaw &= ~4; this.updateSerialIrq(); } return b; }
        if (o === 0x04) return 2 | (this.rx.usb.length ? 4 : 0);                                 // 发送缓冲有空；有没有收到数据
        if (o === 0x08) return this.usbj.intRaw; if (o === 0x0c) return this.usbj.intRaw & this.usbj.intEna; if (o === 0x10) return this.usbj.intEna;
        break;
      case 0x600c2:                                                                             // 中断矩阵
        if (o < 0xf8) return this.srcMap[o >> 2];
        if (o === 0xf8) { let v = 0; for (let s = 0; s < 32; s++) if (this.srcLevel[s]) v |= 1 << s; return v; }
        if (o === 0xfc) { let v = 0; for (let s = 32; s < 62; s++) if (this.srcLevel[s]) v |= 1 << (s - 32); return v; }
        if (o === 0x104) return this.intEnable; if (o === 0x108) return this.intType; if (o === 0x110) return this.cpu.mip;
        if (o >= 0x114 && o < 0x194) return this.intPri[(o - 0x114) >> 2]; if (o === 0x194) return this.intThresh;
        break;
      case 0x600c4: {                                                                           // 缓存控制：各种「完成」位立刻为 1，状态机空闲
        const v = this.peek(a);
        if (o === 0x1c) return v | 4; if (o === 0x28) return v | 2; if (o === 0x34) return v | 2; if (o === 0x40) return v | 8; if (o === 0xb0) return 1;                                  // CACHE_STATE：空闲
        if (o === 0xcc) return v & 1 ? v | 4 : v & ~4;                                           // 冻结：「已冻结」位跟着使能位走
        return v;
      }
      case 0x600c5: if (o < 0x200) return this.mmu[o >> 2]; break;                               // MMU 表
    }
    if (this.onUnknown && !this.reg.has(a)) this.onUnknown('r', a, 0);
    return this.peek(a);
  }
  private write32(a: number, v: number) {
    const page = a >>> 12, o = a & 0xfff;
    switch (page) {
      case 0x60000:
        if (o === 0x00) { this.onUart(v & 0xff, 'uart0'); return; }
        if (o === 0x0c) { this.uart.intEna = v; this.updateSerialIrq(); return; } if (o === 0x10) { this.uart.intRaw &= ~v; this.updateSerialIrq(); return; }
        if (o === 0x24) { this.uart.conf1 = v; return; }
        break;
      case 0x60002: {
        const s = this.spi;
        if (o === 0x00) { this.spiExec(v); return; }
        if (o >= 0x58 && o < 0x98) { s.w[(o - 0x58) >> 2] = v; return; }
        if (o === 0x04) { s.addr = v; return; } if (o === 0x18) { s.user = v; return; } if (o === 0x1c) { s.user1 = v; return; } if (o === 0x20) { s.user2 = v; return; }
        if (o === 0x24) { s.mosiDlen = v; return; } if (o === 0x28) { s.misoDlen = v; return; } if (o === 0x2c) { s.status = (s.status & ~0xffff) | (v & 0xffff); return; } if (o === 0x08) { s.ctrl = v; return; }
        break;
      }
      case 0x60004: {
        const g = this.gpio, oldOut = g.out, oldEn = g.enable;
        if (o === 0x04) g.out = v; else if (o === 0x08) g.out |= v; else if (o === 0x0c) g.out &= ~v;
        else if (o === 0x20) g.enable = v; else if (o === 0x24) g.enable |= v; else if (o === 0x28) g.enable &= ~v;
        else if (o === 0x44) g.intStatus = v; else if (o === 0x48) g.intStatus |= v; else if (o === 0x4c) { g.intStatus &= ~v; this.raise(SRC.GPIO, g.intStatus !== 0); return; }
        else if (o >= 0x74 && o < 0x74 + 22 * 4) { g.pin[(o - 0x74) >> 2] = v; return; }
        else if (o >= 0x554 && o < 0x554 + 22 * 4) { const n = (o - 0x554) >> 2; if (g.funcOut[n] !== v) { g.funcOut[n] = v; this.pinChanged(1 << n); } return; }
        else break;
        const changed = (g.out ^ oldOut) | (g.enable ^ oldEn); if (changed) this.pinChanged(changed);
        return;
      }
      case 0x60013: {
        const c = this.i2c;
        if (o === 0x04) { this.reg.set(a, v); if (v & (1 << 10)) { c.tx.length = 0; c.rx.length = 0; c.dev = null; c.busy = false; } if (v & (1 << 5)) this.i2cRun(); return; }
        if (o === 0x18) { this.reg.set(a, v); if (v & (1 << 12)) c.rx.length = 0; if (v & (1 << 13)) c.tx.length = 0; return; }
        if (o === 0x1c) { if (c.tx.length < 32) c.tx.push(v & 0xff); else c.intRaw |= 1 << 11; return; }
        if (o === 0x24) { c.intRaw &= ~v; this.i2cIrq(); return; } if (o === 0x28) { c.intEna = v; this.i2cIrq(); return; }
        if (o >= 0x58 && o < 0x78) { c.cmd[(o - 0x58) >> 2] = v & 0x7fffffff; return; }
        break;
      }
      case 0x60019: {
        let val = v;
        if (o < 0x78 && o % 0x14 === 0) val &= ~(1 << 4); else if (o < 0x78 && o % 0x14 === 0x0c) val &= ~(1 << 31); else if (o >= 0xa0 && o < 0xc0 && o % 8 === 0) val &= ~(1 << 25);
        this.reg.set(a, val);
        let mask = 0; for (let n = 0; n < 22; n++) { const sig = this.gpio.funcOut[n] & 0xff; if (sig >= 45 && sig <= 50) mask |= 1 << n; }
        if (mask) this.pinChanged(mask);
        return;
      }
      case 0x60009: if (o >= 4 && o < 4 + 22 * 4) { const n = (o - 4) >> 2; if (this.gpio.iomux[n] !== v) { this.gpio.iomux[n] = v; this.pinChanged(1 << n); } return; } break;
      case 0x6001f: case 0x60020: if (o === 0x68) { this.tg[page === 0x6001f ? 0 : 1].cali = Math.round(((v >>> 16) & 0x7fff) * (40e6 / 136000)); } break;   // 校准值 = 慢时钟的若干个周期里数到多少个 40MHz 晶振周期
      case 0x60023: {
        const st = this.st;
        if (o === 0x00) { st.conf = v; for (let i = 0; i < 3; i++) this.armTarget(i); return; }
        if (o === 0x04 || o === 0x08) { if (v & (1 << 30)) { const u = o === 0x04 ? 0 : 1; st.latched[u] = this.unitNow(u); } return; }
        if (o === 0x0c || o === 0x14) { const u = o === 0x0c ? 0 : 1; st.unitLoad[u] = (v & 0xfffff) * 4294967296 + (st.unitLoad[u] % 4294967296); return; }
        if (o === 0x10 || o === 0x18) { const u = o === 0x10 ? 0 : 1; st.unitLoad[u] = Math.floor(st.unitLoad[u] / 4294967296) * 4294967296 + (v >>> 0); return; }
        if (o >= 0x1c && o <= 0x30) { const i = (o - 0x1c) >> 3, hi = ((o - 0x1c) & 4) === 0; st.target[i] = hi ? (v & 0xfffff) * 4294967296 + (st.target[i] % 4294967296) : Math.floor(st.target[i] / 4294967296) * 4294967296 + (v >>> 0); return; }
        if (o >= 0x34 && o <= 0x3c) { st.tconf[(o - 0x34) >> 2] = v; return; }
        if (o >= 0x50 && o <= 0x58) { this.armTarget((o - 0x50) >> 2); return; }
        if (o === 0x5c || o === 0x60) { const u = o === 0x5c ? 0 : 1; st.unitOffset[u] = st.unitLoad[u] - this.ticks(); return; }
        if (o === 0x64) { st.intEna = v; this.pollTimers(); return; } if (o === 0x6c) { st.intRaw &= ~v; this.pollTimers(); return; }
        break;
      }
      case 0x60040:
        if (o === 0x20) {                                                                       // 单次采样：bit29 启动，[28:25] 通道，[24:23] 衰减档，bit31 / bit30 选 ADC1 / ADC2
          this.reg.set(a, v);
          if (v & (1 << 29)) {
            const ch = (v >>> 25) & 15, atten = (v >>> 23) & 3, volts = this.adcVolts[ch] ?? 0;
            // 满量程是近似值（各衰减档下原始读数到 4095 时的输入电压）；固件再按 eFuse 里的校准值换算成毫伏，这里 eFuse 没有校准值，用的是固件的默认系数
            const raw = Math.max(0, Math.min(4095, Math.round((volts / [1.0, 1.35, 1.9, 3.1][atten]) * 4095)));
            if (v & (1 << 31)) { this.adc.data[0] = raw; this.adc.intRaw |= 1 << 31; }
            if (v & (1 << 30)) { this.adc.data[1] = raw; this.adc.intRaw |= 1 << 30; }
            if (!(v & (3 << 30))) this.adc.intRaw |= 3 << 30;
          }
          return;
        }
        if (o === 0x40) { this.adc.intEna = v; return; } if (o === 0x48) { this.adc.intRaw &= ~v; return; }
        break;
      case 0x6003a:
        if (o === 0x48 && (v & 1)) { this.aesRun(); return; }                                    // 触发：一瞬间算完
        if (o === 0xb8) { this.aes.state = 0; return; }                                          // DMA 用完了，回到空闲
        break;
      case 0x6003b:
        if (o === 0x00) { this.sha.mode = v & 7; return; }
        if (o === 0x10) { if (v & 1) this.shaRun(true); return; } if (o === 0x14) { if (v & 1) this.shaRun(false); return; }
        if (o >= 0x40 && o < 0x60) { this.sha.h[(o - 0x40) >> 2] = v; return; } if (o >= 0x80 && o < 0xc0) { this.sha.m[(o - 0x80) >> 2] = v; return; }
        break;
      case 0x60043:
        if (o === 0x00) { this.onUart(v & 0xff, 'usb'); return; }
        if (o === 0x04) return;
        if (o === 0x10) { this.usbj.intEna = v; this.updateSerialIrq(); return; } if (o === 0x14) { this.usbj.intRaw &= ~v; this.updateSerialIrq(); return; }
        break;
      case 0x60033:
        if (o === 0xcac) { this.wifi.txDone &= ~v; return; }
        if (o === 0xc40) { this.wifi.intRaw &= ~v; this.raise(SRC.WIFI_MAC, this.wifi.intRaw !== 0); return; }
        if (o === 0x084 && (v & 1)) { if (!this.wifi.rxNext && this.wifi.rxLast) this.wifi.rxNext = this.mem.read32(this.wifi.rxLast + 8) >>> 0; this.reg.set(a, v & ~1); return; }   // 固件往链表尾上接了新的缓冲区，让硬件重新看一眼；立刻完成
        if (o === 0x088) this.wifi.rxNext = v >>> 0;                                                // 接收描述符链表的头
        if (o >= 0xcc0 && o <= 0xd08 && (0xd08 - o) % 12 === 0 && (v >>> 30) === 3) { this.reg.set(a, v); this.wifiTx(v, (0xd08 - o) / 12); return; }   // 发送：每个发送槽一个寄存器，最高两位写 1 = 发
        break;
      case 0x600c0: if (o >= 0x28 && o <= 0x34) { this.reg.set(a, v); this.raise(SRC.FROM_CPU0 + ((o - 0x28) >> 2), !!(v & 1)); return; } break;   // 软件中断
      case 0x600c2:
        if (o < 0xf8) { this.srcMap[o >> 2] = v & 31; this.updateIrq(); return; }
        if (o === 0x104) { this.intEnable = v; this.updateIrq(); return; } if (o === 0x108) { this.intType = v; return; } if (o === 0x10c) return;
        if (o >= 0x114 && o < 0x194) { this.intPri[(o - 0x114) >> 2] = v & 15; this.updateIrq(); return; } if (o === 0x194) { this.intThresh = v & 15; this.updateIrq(); return; }
        break;
      case 0x600c5: if (o < 0x200) { const i = o >> 2; if (this.mmu[i] !== v) { this.mmu[i] = v; this.remap(i); } return; } break;
    }
    if (this.onUnknown && !this.reg.has(a)) this.onUnknown('w', a, v);
    this.reg.set(a, v);
  }

  /** 往前跑若干秒仿真时间（上限 maxInstructions 条指令） */
  run(seconds: number, slice = 4000) {
    const end = this.cpu.cycles + seconds * 160e6, cpu = this.cpu;
    while (cpu.cycles < end) {
      cpu.run(Math.min(slice, end - cpu.cycles));
      if (cpu.waiting) {                                                                       // 睡着了：直接快进到下一次定时器到点
        const skip = Math.min(this.cyclesToNextAlarm(), end - cpu.cycles);
        cpu.cycles += Number.isFinite(skip) && skip > 0 ? skip : end - cpu.cycles;
      } else if (this.delayLoop && cpu.pc >= this.delayLoop && cpu.pc <= this.delayLoop + 6) {
        // 在 ets_delay_us 的循环里：「读周期计数 → 减去起点 a4 → 还没到 a0 就再来」。循环体不碰别的状态，
        // 所以直接把周期计数拨到目标值，或者下一次定时器中断、这次 run 的终点，哪个先到算哪个；和一圈一圈跑的结果一样。
        const waited = ((cpu.cycles | 0) - cpu.x[14]) >>> 0, want = cpu.x[10] >>> 0;
        if (waited < want) { const skip = Math.min(want - waited, this.cyclesToNextAlarm(), end - cpu.cycles); if (skip > 8) { cpu.cycles += Math.floor(skip) - 4; this.skipped += Math.floor(skip) - 4; } }
      }
      this.pollTimers();
    }
  }
}
