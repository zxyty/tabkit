// 烧录：页面用的 STK500 客户端，对着跑在仿真里的真 Optiboot 引导程序走完整个流程。
// 需要 Arduino AVR 核心（里面有 Optiboot 的 hex 和编译器）；没有就跳过。真板子上的 USB 转串口、DTR 自动复位这里验证不了。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { flashUno, parseHex, FlashError, type SerialLink } from '../src/stk500.ts';
import { VirtualUno } from '../src/bootloader.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const OPTI = process.env.OPTIBOOT_HEX ?? '/usr/share/arduino/hardware/arduino/avr/bootloaders/optiboot/optiboot_atmega328.hex';
const skip = (!available() || !existsSync(OPTI)) && '没有 Arduino AVR 核心（编译器和 Optiboot）';
const sketch = (word: string, ms: number) => `void setup() { Serial.begin(9600); pinMode(13, OUTPUT); }\nvoid loop() { Serial.println("${word}"); digitalWrite(13, !digitalRead(13)); delay(${ms}); }\n`;
const build = async (src: string) => { const c = await compile(src); assert.equal(c.ok, true, c.text); return c.hex as string; };
const rejects = async (p: Promise<unknown>, stage: string) => { try { await p; } catch (e: any) { assert.ok(e instanceof FlashError, String(e)); assert.equal(e.stage, stage, e.message); return e.message as string; } assert.fail('应该失败在 ' + stage); };

test('烧进虚拟 Uno：真的 Optiboot 擦写每一页，读回一致，重启以后跑的是新程序；再烧一份别的会盖掉旧的', { skip }, async () => {
  const uno = new VirtualUno(readFileSync(OPTI, 'utf8')), hex = await build(sketch('tabkit ok', 200)), image = parseHex(hex), stages: string[] = [];
  const r = await flashUno(uno, hex, (p) => { if (stages.at(-1) !== p.stage) stages.push(p.stage); });
  assert.deepEqual(stages, ['reset', 'sync', 'check', 'write', 'verify', 'run']);
  assert.equal(r.bytes, image.length); assert.equal(uno.erased, r.pages); assert.equal(uno.written, r.pages);
  assert.deepEqual([...uno.flash.subarray(0, image.length)], [...image], '存储器里的内容和固件一致');
  assert.equal(uno.flash[0x7e00] !== 0xff, true, '引导程序自己还在');
  uno.serial = ''; uno.blinks = 0; uno.run(1.5); assert.match(uno.serial, /tabkit ok\r\ntabkit ok/); assert.ok(uno.blinks >= 4, '板上的灯在闪：' + uno.blinks);
  // 不烧，只按一下复位：引导程序等一秒没人说话，自己去跑原来的程序
  await uno.reset(); uno.run(0.5); assert.equal(uno.serial.includes('tabkit'), false, '头半秒还在引导程序里'); uno.run(1.5); assert.match(uno.serial, /tabkit ok/);
  const hex2 = await build(sketch('second', 100)); await flashUno(uno, hex2); uno.serial = ''; uno.run(1); assert.match(uno.serial, /second\r\nsecond/); assert.equal(uno.serial.includes('tabkit'), false);
  console.log(`   ${r.bytes} 字节，${r.pages} 页；重启后串口：${JSON.stringify(uno.serial.slice(0, 24))}`);
});

test('烧不进去的几种情况都说得出原因：读回来不一致、线那头没人、芯片不对、固件坏了或太大', { skip }, async () => {
  const hex = await build(sketch('x', 500));
  const uno = new VirtualUno(readFileSync(OPTI, 'utf8')); const m1 = await rejects(flashUno(uno, hex, (p) => { if (p.stage === 'verify' && uno.corrupt < 0) uno.corrupt = uno.sent + 40; }), 'verify'); assert.match(m1, /核对不上/);
  const dead: SerialLink = { write: async () => {}, read: async () => new Uint8Array(0), reset: async () => {} }; assert.match(await rejects(flashUno(dead, hex), 'sync'), /没有回应/);
  // 一块签名不是 Uno 的板子（比如 Mega 的 1e 98 01）：协议都通，但不该往里烧
  let q: number[] = []; const mega: SerialLink = { reset: async () => {}, write: async (d) => { q = d[0] === 0x75 ? [0x14, 0x1e, 0x98, 0x01, 0x10] : [0x14, 0x10]; }, read: async (n) => Uint8Array.from(q.splice(0, n)) };
  assert.match(await rejects(flashUno(mega, hex), 'check'), /不是 Uno/);
  const lines = hex.split('\n'); lines[1] = lines[1].slice(0, -3) + (lines[1].slice(-3, -2) === '0' ? '1' : '0') + lines[1].slice(-2);
  assert.throws(() => parseHex(lines.join('\n')), /校验和/);
  const big = ':020000040000FA\n' + Array.from({ length: 2100 }, (_, k) => { const b = [16, (k * 16) >> 8, (k * 16) & 255, 0, ...Array(16).fill(k & 255)]; return ':' + [...b, (256 - (b.reduce((s, x) => s + x, 0) & 255)) & 255].map((x) => x.toString(16).padStart(2, '0')).join(''); }).join('\n') + '\n:00000001FF\n';
  assert.match(await rejects(flashUno(dead, big), 'hex'), /最多装/);
});
