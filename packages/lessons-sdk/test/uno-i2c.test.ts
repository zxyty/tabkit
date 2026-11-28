// Uno 上的 I2C：用 Wire 库（Arduino 自带）和 Tabkit 的两个小驱动，读温湿度传感器、往 OLED 屏上写字；串口能收字。
// 需要 Arduino 工具链（见 apps/server/arduino.mjs）；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Sim } from '../../sim-core/src/index.ts';
import { compile, available, libraries } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const build = async (source: string) => { const r = await compile(source); assert.equal(r.ok, true, r.text); return { hex: r.hex, source, file: 'sketch.ino' }; };
// 传感器插在 a10–a13（VIN GND SCL SDA），屏插在 a20–a23（GND VCC SCL SDA）；电源走上面的电源轨
const diagram = (swap = false) => {
  const oled = defs['oled-ssd1306'].pins.map((p: any) => p.id as string), aht = defs['aht20'].pins.map((p: any) => p.id as string);
  const at = (ids: string[], c0: number) => Object.fromEntries(ids.map((id, k) => [id, `bb:a${c0 + k}`])), col = (ids: string[], c0: number, id: string) => `bb:c${c0 + ids.indexOf(id)}`;
  return { parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' }, { id: 's1', type: 'aht20', attrs: { temp: 26.5, humidity: 61 }, at: at(aht, 10) }, { id: 'o1', type: 'oled-ssd1306', at: at(oled, 20) }],
    wires: [{ id: 'w1', from: 'uno:5V', to: 'bb:tp.1' }, { id: 'w2', from: 'uno:GND', to: 'bb:tn.1' },
      { id: 'w3', from: 'bb:tp.10', to: col(aht, 10, 'VIN') }, { id: 'w4', from: 'bb:tn.10', to: col(aht, 10, 'GND') }, { id: 'w5', from: 'bb:tp.20', to: col(oled, 20, 'VCC') }, { id: 'w6', from: 'bb:tn.20', to: col(oled, 20, 'GND') },
      { id: 'w7', from: swap ? 'uno:A4' : 'uno:A5', to: col(aht, 10, 'SCL') }, { id: 'w8', from: swap ? 'uno:A5' : 'uno:A4', to: col(aht, 10, 'SDA') },
      { id: 'w9', from: col(aht, 10, 'SCL').replace(':c', ':d'), to: col(oled, 20, 'SCL') }, { id: 'w10', from: col(aht, 10, 'SDA').replace(':c', ':d'), to: col(oled, 20, 'SDA') }] };
};
const run = (fw: any, d: any, seconds: number, mid?: (sim: Sim) => void) => { const sim = new Sim({ diagram: d, defs, firmware: fw }); for (let k = 0; k < seconds * 1000; k++) { if (k === Math.round(seconds * 500)) mid?.(sim); sim.step(); } return sim; };
const SKETCH = `#include <Tabkit_AHT20.h>
#include <Tabkit_OLED.h>
TabkitAHT20 sensor; TabkitOLED oled;
void setup() {
  Serial.begin(9600);
  if (!sensor.begin()) Serial.println("no sensor");
  if (!oled.begin()) Serial.println("no oled");
}
void loop() {
  float t, h;
  if (sensor.read(t, h)) { Serial.print("T="); Serial.print(t, 1); Serial.print(" H="); Serial.println(h, 0); oled.clear(); oled.text(0, 0, "Temp"); oled.text(0, 16, t, 2); oled.show(); }
  delay(300);
}
`;

test('编译服务认得 Wire 和 Tabkit 的小驱动', { skip }, () => { for (const h of ['Wire.h', 'SPI.h', 'EEPROM.h', 'Tabkit_OLED.h', 'Tabkit_AHT20.h']) assert.ok(libraries().includes(h), h + ' 不在 ' + libraries().join(' ')); });

test('Uno 读温湿度传感器、往屏上写字：读数就是给传感器设的环境，屏上有点亮的点', { skip }, async () => {
  const sim = run(await build(SKETCH), diagram(), 1.6), serial = sim.events.filter((e: any) => e.kind === 'serial').map((e: any) => e.text);
  assert.ok(serial.some((s: string) => /^T=26\.5 H=61$/.test(s)), '串口：' + serial.join(' | '));
  const acks = sim.events.filter((e: any) => e.kind === 'i2c' && e.ok).map((e: any) => e.part); assert.ok(acks.includes('s1') && acks.includes('o1'), JSON.stringify(acks));
  const frames = sim.events.filter((e: any) => e.kind === 'screen' && e.id === 'o1') as any[]; assert.ok(frames.length > 0, '屏没有收到画面'); const last = frames.at(-1);
  assert.equal(last.on, true); assert.ok(last.lit > 60 && last.lit < 1500, '点亮的点数 ' + last.lit);
  console.log(`   串口：${serial.slice(0, 2).join(' | ')}；屏上点亮 ${last.lit} 个点`);
});

test('SDA 和 SCL 接反：传感器不应答，程序报找不到，并且说得出原因', { skip }, async () => {
  const sim = run(await build(SKETCH), diagram(true), 0.6), serial = sim.events.filter((e: any) => e.kind === 'serial').map((e: any) => e.text);
  assert.ok(serial.includes('no sensor'), serial.join(' | '));
  const why = sim.events.find((e: any) => e.kind === 'i2c' && !e.ok) as any; assert.ok(why && /接反了/.test(why.why) && /A5/.test(why.why), JSON.stringify(why));
});

test('串口能收字：发一行过去，程序原样回一行', { skip }, async () => {
  const fw = await build('void setup() { Serial.begin(9600); }\nvoid loop() { if (Serial.available()) { String s = Serial.readStringUntil(\'\\n\'); Serial.print("got "); Serial.println(s); } }\n');
  const sim = run(fw, diagram(), 1.0, (s) => s.sendSerial('hello 42\n')), serial = sim.events.filter((e: any) => e.kind === 'serial').map((e: any) => e.text);
  assert.deepEqual(serial.filter((s: string) => s.startsWith('got')), ['got hello 42']);
});

test('自己定的检查：串口里出现过某段字、屏上有画面', { skip }, async () => {
  const { runScenario } = await import('../src/index.ts');
  const lesson = { promises: [{ id: 'a', text: 'a' }, { id: 'b', text: 'b' }, { id: 'c', text: 'c' }] };
  const r = runScenario({ lesson, scenario: { run: 1.2, steps: [], expect: [{ promise: 'a', says: 'T=26.5' }, { promise: 'b', says: 'T=99' }, { promise: 'c', screen: 'o1', lit: [1, 8192] }] }, diagram: diagram(), defs, firmware: await build(SKETCH) });
  assert.deepEqual(r.checks.map((c) => c.pass), [true, false, true], r.checks.map((c) => c.detail).join(' | '));
  assert.match(r.checks[1].detail, /没有出现过「T=99」/);
});
