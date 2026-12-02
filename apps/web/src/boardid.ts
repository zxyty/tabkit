// 认板子：从三处能问到的信息里，各认出一点。这个文件不碰页面也不碰串口，全是查表和判断，自动测试直接测。
//   1. 浏览器告诉我们的 USB 编号（厂商号 + 产品号）：是哪种 USB 转串口芯片，还是某块 Arduino，还是 ESP 芯片自带的 USB 口。
//   2. ESP 芯片的引导程序报的型号（esptool 读出来的那一行）：是哪一族，固件该从哪个地址写起。
//   3. 板子上的 MicroPython 自己报的（os.uname）：哪个版本，给哪种芯片编的。

export type UsbKind = 'esp-native' | 'bridge' | 'arduino' | 'unknown';
export interface UsbGuess { kind: UsbKind; name: string; /** Arduino：是不是 Uno 这一类（ATmega328P + Optiboot） */ uno?: boolean; id: string }
const h4 = (n: number) => n.toString(16).padStart(4, '0');

// 厂商号 → 产品号 → 名字。只收常见的；没收的照实说「没认出来」
const BRIDGES: Record<number, { vendor: string; products: Record<number, string> }> = {
  0x10c4: { vendor: 'Silicon Labs', products: { 0xea60: 'CP2102 / CP2104', 0xea70: 'CP2105', 0xea71: 'CP2108' } },
  0x1a86: { vendor: '沁恒 WCH', products: { 0x7523: 'CH340', 0x7522: 'CH340K', 0x5523: 'CH341', 0x55d3: 'CH343', 0x55d4: 'CH9102', 0x55d2: 'CH9102' } },
  0x0403: { vendor: 'FTDI', products: { 0x6001: 'FT232R', 0x6010: 'FT2232', 0x6014: 'FT232H', 0x6015: 'FT231X' } },
  0x067b: { vendor: 'Prolific', products: { 0x2303: 'PL2303', 0x23a3: 'PL2303' } },
};
const ARDUINO: Record<number, Record<number, [string, boolean]>> = {
  0x2341: { 0x0043: ['Arduino Uno R3', true], 0x0001: ['Arduino Uno', true], 0x0243: ['Arduino Uno R3', true], 0x0010: ['Arduino Mega 2560', false], 0x0042: ['Arduino Mega 2560 R3', false], 0x8036: ['Arduino Leonardo', false], 0x0036: ['Arduino Leonardo（引导程序）', false], 0x0058: ['Arduino Nano Every', false], 0x0069: ['Arduino Uno R4 Minima', false], 0x1002: ['Arduino Uno R4 WiFi', false], 0x8037: ['Arduino Micro', false] },
  0x2a03: { 0x0043: ['Arduino Uno R3', true], 0x0001: ['Arduino Uno', true], 0x0042: ['Arduino Mega 2560 R3', false], 0x8036: ['Arduino Leonardo', false] },
};

/** 浏览器给的 USB 编号 → 这是什么 */
export function describeUsb(info: { usbVendorId?: number; usbProductId?: number } | null | undefined): UsbGuess {
  const v = info?.usbVendorId, p = info?.usbProductId;
  if (v == null || p == null) return { kind: 'unknown', name: '不是 USB 串口（可能是蓝牙串口，或者电脑主板上的串口）', id: '' };
  const id = `${h4(v)}:${h4(p)}`;
  if (v === 0x303a) return { kind: 'esp-native', name: p === 0x1001 ? 'ESP32 芯片自带的 USB 口（USB-Serial-JTAG）' : '乐鑫（Espressif）的 USB 设备：ESP32 芯片自带的 USB 口', id };
  if (ARDUINO[v]) { const hit = ARDUINO[v][p]; return { kind: 'arduino', name: hit ? hit[0] : 'Arduino 的板子（具体型号没认出来）', uno: hit ? hit[1] : undefined, id }; }
  const b = BRIDGES[v];
  if (b) return { kind: 'bridge', name: `${b.products[p] ?? b.vendor + ' 的转接芯片'}（USB 转串口芯片）`, id };
  return { kind: 'unknown', name: '没认出来的 USB 串口设备', id };
}

/** 选中的串口明显不是要烧的那种板子时，说出来；看不出问题返回 null。
 *  CH340、CP2102 这类转接芯片在 Uno 兼容板和 ESP32 开发板上都用，光看它分不出来：不拦，交给后面的握手去认 */
export function usbMismatch(g: UsbGuess, want: 'uno' | 'esp'): string | null {
  if (want === 'esp' && g.kind === 'arduino') return `选中的是 ${g.name}，不是 ESP32 开发板。重新选一次串口。`;
  if (want === 'uno' && g.kind === 'esp-native') return '选中的是一块 ESP32 开发板（芯片自带的 USB 口），不是 Arduino Uno。重新选一次串口。';
  if (want === 'uno' && g.kind === 'arduino' && g.uno === false) return `选中的是 ${g.name}。它的芯片和引导程序跟 Uno 不一样，这份给 Uno 编的程序烧不进去。`;
  return null;
}

export interface EspFamily { family: string; /** 固件从 Flash 的哪个地址写起 */ offset: number; /** MicroPython 官网上对应的固件名字 */ firmware: string }
/** esptool 报的芯片名（比如「ESP32-C3 (QFN32) (revision v0.4)」）→ 哪一族。认不出来返回 null */
export function espFamily(chip: string): EspFamily | null {
  const s = chip.toUpperCase().replace(/\s+/g, '');
  const T: Array<[RegExp, EspFamily]> = [
    [/ESP32-?C3|ESP8685/, { family: 'ESP32-C3', offset: 0x0, firmware: 'ESP32_GENERIC_C3' }],
    [/ESP32-?C6/, { family: 'ESP32-C6', offset: 0x0, firmware: 'ESP32_GENERIC_C6' }],
    [/ESP32-?C2|ESP8684/, { family: 'ESP32-C2', offset: 0x0, firmware: 'ESP32_GENERIC_C2' }],
    [/ESP32-?H2/, { family: 'ESP32-H2', offset: 0x0, firmware: '（MicroPython 官网上暂时没有）' }],
    [/ESP32-?S3/, { family: 'ESP32-S3', offset: 0x0, firmware: 'ESP32_GENERIC_S3' }],
    [/ESP32-?S2/, { family: 'ESP32-S2', offset: 0x1000, firmware: 'ESP32_GENERIC_S2' }],
    [/ESP8266|ESP8285/, { family: 'ESP8266', offset: 0x0, firmware: 'ESP8266_GENERIC' }],
    [/ESP32/, { family: 'ESP32', offset: 0x1000, firmware: 'ESP32_GENERIC' }],      // 放最后：前面几种的名字里也带 ESP32
  ];
  for (const [re, f] of T) if (re.test(s)) return f;
  return null;
}

/** 「4MB」「16MB」「512KB」→ 字节数；看不懂返回 null */
export function sizeBytes(s: string | null | undefined): number | null {
  const m = /^(\d+)\s*(KB|MB)$/i.exec(String(s ?? '').trim());
  return m ? +m[1] * (m[2].toUpperCase() === 'MB' ? 1024 * 1024 : 1024) : null;
}

/** 这个文件像不像 ESP 的固件：第一个字节是 0xE9（镜像头的记号），而且不太小 */
export const looksLikeEspImage = (data: Uint8Array) => data.length > 4096 && data[0] === 0xe9;

import type { PyBoard } from '../../../packages/mcu-esp32c3/src/upload.ts';
export type { PyBoard };
/** 板子上 MicroPython 报的 machine（比如「ESP32C3 module with ESP32C3」）是不是 ESP32-C3。Tabkit 课程里的引脚号是按它写的 */
export const isC3Machine = (machine: string) => /ESP32-?C3/i.test(machine);
/** 给人看的一句话 */
export const pyBoardText = (b: PyBoard) => `板子上是 ${b.impl === 'micropython' ? 'MicroPython' : b.impl} ${b.release}，${b.machine}；文件系统还空着 ${Math.round(b.free / 1024)}KB`;
