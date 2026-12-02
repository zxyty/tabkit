// 认板子的那些判断：USB 编号是什么芯片、选错了板子说不说、ESP 芯片是哪一族和固件写到哪、固件文件像不像
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeUsb, usbMismatch, espFamily, sizeBytes, looksLikeEspImage, isC3Machine, pyBoardText } from '../src/boardid.ts';

test('USB 编号：常见的转接芯片、Arduino、ESP 自带的 USB 口都认得出；不认识的照实说', () => {
  assert.deepEqual(describeUsb({ usbVendorId: 0x10c4, usbProductId: 0xea60 }), { kind: 'bridge', name: 'CP2102 / CP2104（USB 转串口芯片）', id: '10c4:ea60' });
  assert.equal(describeUsb({ usbVendorId: 0x1a86, usbProductId: 0x7523 }).name, 'CH340（USB 转串口芯片）');
  assert.equal(describeUsb({ usbVendorId: 0x1a86, usbProductId: 0x55d4 }).name, 'CH9102（USB 转串口芯片）');
  assert.equal(describeUsb({ usbVendorId: 0x1a86, usbProductId: 0x0001 }).name, '沁恒 WCH 的转接芯片（USB 转串口芯片）', '厂商认识、型号不认识');
  const uno = describeUsb({ usbVendorId: 0x2341, usbProductId: 0x0043 }); assert.equal(uno.kind, 'arduino'); assert.equal(uno.name, 'Arduino Uno R3'); assert.equal(uno.uno, true);
  assert.equal(describeUsb({ usbVendorId: 0x2341, usbProductId: 0x0042 }).uno, false);
  assert.equal(describeUsb({ usbVendorId: 0x2341, usbProductId: 0x9999 }).uno, undefined, 'Arduino 的没见过的型号：不下结论');
  assert.equal(describeUsb({ usbVendorId: 0x303a, usbProductId: 0x1001 }).kind, 'esp-native');
  assert.equal(describeUsb({ usbVendorId: 0x1234, usbProductId: 0x5678 }).kind, 'unknown');
  assert.equal(describeUsb({}).kind, 'unknown'); assert.equal(describeUsb(undefined).id, '');
});

test('选错板子：明显不对的拦下来；转接芯片两边都用，不拦', () => {
  const g = (v: number, p: number) => describeUsb({ usbVendorId: v, usbProductId: p });
  assert.match(usbMismatch(g(0x2341, 0x0043), 'esp')!, /Arduino Uno R3.*不是 ESP32/);
  assert.match(usbMismatch(g(0x303a, 0x1001), 'uno')!, /ESP32.*不是 Arduino Uno/);
  assert.match(usbMismatch(g(0x2341, 0x0042), 'uno')!, /Mega 2560.*烧不进去/);
  assert.equal(usbMismatch(g(0x2341, 0x0043), 'uno'), null);
  assert.equal(usbMismatch(g(0x2341, 0x9999), 'uno'), null, '没见过的 Arduino 型号：让握手去认');
  assert.equal(usbMismatch(g(0x1a86, 0x7523), 'uno'), null); assert.equal(usbMismatch(g(0x1a86, 0x7523), 'esp'), null);
  assert.equal(usbMismatch(g(0x303a, 0x1001), 'esp'), null); assert.equal(usbMismatch(describeUsb({}), 'esp'), null);
});

test('ESP 芯片型号：认出是哪一族，固件从哪个地址写起；ESP32 和 ESP32-S2 是 0x1000，其余是 0', () => {
  const f = (s: string) => { const r = espFamily(s); return r ? `${r.family}@${r.offset}` : null; };
  assert.equal(f('ESP32-C3 (QFN32) (revision v0.4)'), 'ESP32-C3@0');
  assert.equal(f('ESP32-C3'), 'ESP32-C3@0'); assert.equal(f('ESP8685'), 'ESP32-C3@0');
  assert.equal(f('ESP32-S3 (QFN56) (revision v0.2)'), 'ESP32-S3@0');
  assert.equal(f('ESP32-S2FH4'), 'ESP32-S2@4096');
  assert.equal(f('ESP32-D0WD-V3 (revision v3.1)'), 'ESP32@4096');
  assert.equal(f('ESP32-PICO-D4'), 'ESP32@4096');
  assert.equal(f('ESP32-C6 (QFN40)'), 'ESP32-C6@0'); assert.equal(f('ESP32-C2'), 'ESP32-C2@0'); assert.equal(f('ESP32-H2'), 'ESP32-H2@0');
  assert.equal(f('ESP8266EX'), 'ESP8266@0');
  assert.equal(f('STM32F103'), null); assert.equal(f(''), null);
  assert.equal(espFamily('ESP32-S3')!.firmware, 'ESP32_GENERIC_S3');
});

test('存储大小、固件文件的样子、板上的 MicroPython 是不是给 ESP32-C3 的', () => {
  assert.equal(sizeBytes('4MB'), 4 * 1024 * 1024); assert.equal(sizeBytes('512KB'), 512 * 1024); assert.equal(sizeBytes('detect'), null); assert.equal(sizeBytes(null), null);
  const img = new Uint8Array(8192); img[0] = 0xe9; assert.ok(looksLikeEspImage(img));
  assert.ok(!looksLikeEspImage(new Uint8Array(8192)), '开头不是 0xE9'); assert.ok(!looksLikeEspImage(Uint8Array.of(0xe9, 1, 2)), '太小');
  assert.ok(isC3Machine('ESP32C3 module with ESP32C3')); assert.ok(isC3Machine('Generic ESP32-C3')); assert.ok(!isC3Machine('ESP32S3 module (spiram) with ESP32S3')); assert.ok(!isC3Machine('Generic ESP32 module with ESP32'));
  assert.equal(pyBoardText({ impl: 'micropython', release: '1.29.0', machine: 'ESP32C3 module with ESP32C3', free: 2048 * 1024 }), '板子上是 MicroPython 1.29.0，ESP32C3 module with ESP32C3；文件系统还空着 2048KB');
});
