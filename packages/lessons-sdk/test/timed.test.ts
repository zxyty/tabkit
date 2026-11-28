// 靠精确时间工作的器件接在 Uno 上：舵机（Servo 库的脉冲）、HC-SR04（pulseIn 量回波）、DHT11（40 位、微秒级）。
// 需要 Arduino 工具链；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Sim } from '../../sim-core/src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const build = async (source: string) => { const r = await compile(source); assert.equal(r.ok, true, r.text); return { hex: r.hex, source, file: 'sketch.ino' }; };
const uno = { id: 'uno', type: 'arduino-uno' }, bb = { id: 'bb', type: 'breadboard-half' };
const power = [{ id: 'p1', from: 'uno:5V', to: 'bb:tp.1' }, { id: 'p2', from: 'uno:GND', to: 'bb:tn.1' }];
const run = (fw: any, diagram: any, seconds: number, mid?: (sim: Sim) => void) => { const sim = new Sim({ diagram, defs, firmware: fw }); for (let k = 0; k < seconds * 1000; k++) { if (k === Math.round(seconds * 500)) mid?.(sim); sim.step(); } return sim; };
const serial = (sim: Sim) => sim.events.filter((e: any) => e.kind === 'serial').map((e: any) => e.text as string);

test('舵机：Servo 库让它转到 0、90、180 度，摇臂跟着转，转要时间；信号线没接对就不动', { skip }, async () => {
  const fw = await build('#include <Servo.h>\nServo arm;\nvoid setup() { arm.attach(9); arm.write(0); delay(700); arm.write(90); delay(700); arm.write(180); }\nvoid loop() {}\n');
  const diagram = (sig = 'uno:D9') => ({ parts: [uno, bb, { id: 'sv1', type: 'servo-sg90', at: { GND: 'bb:a10', VCC: 'bb:a11', SIG: 'bb:a12' } }], wires: [...power, { id: 'w1', from: 'bb:tn.10', to: 'bb:c10' }, { id: 'w2', from: 'bb:tp.11', to: 'bb:c11' }, { id: 'w3', from: sig, to: 'bb:c12' }] });
  const sim = run(fw, diagram(), 2.2), ev = sim.events.filter((e: any) => e.kind === 'servo') as any[], at = (t: number) => ev.filter((e) => e.t <= t).at(-1);
  assert.equal(at(0.6).angle, 0); assert.equal(at(1.3).angle, 90); assert.equal(at(2.1).angle, 180);
  assert.ok(Math.abs(at(0.6).us - 544) < 8 && Math.abs(at(1.3).us - 1472) < 8 && Math.abs(at(2.1).us - 2400) < 8, `脉冲宽度 ${at(0.6).us} / ${at(1.3).us} / ${at(2.1).us} 微秒`);
  const mid = ev.find((e) => e.angle > 20 && e.angle < 70 && e.t > 0.7); assert.ok(mid && mid.t < 0.9, '从 0 转到 90 中途经过中间角度：' + JSON.stringify(mid));
  const amps = (sim.events.filter((e: any) => e.kind === 'reading') as any[]).map((e) => Math.abs(e.i.sv1)); assert.ok(Math.max(...amps) > 0.1 && amps.at(-1)! < 0.02, `转的时候 ${Math.max(...amps)}A，停下以后 ${amps.at(-1)}A`);
  console.log(`   脉冲 ${at(0.6).us} / ${at(1.3).us} / ${at(2.1).us} 微秒 → 0 / 90 / 180 度；转动时 ${(Math.max(...amps) * 1000).toFixed(0)}mA`);
  assert.equal(run(fw, diagram('uno:D8'), 1).events.filter((e: any) => e.kind === 'servo').length, 0, '信号线接在别的脚上：不动');
});

test('超声波测距：pulseIn 量到的回波时间换算出来就是设的距离；中途把东西挪远，读数跟着变；太远量不到', { skip }, async () => {
  const fw = await build('void setup() { Serial.begin(9600); pinMode(7, OUTPUT); pinMode(6, INPUT); }\nvoid loop() { digitalWrite(7, LOW); delayMicroseconds(2); digitalWrite(7, HIGH); delayMicroseconds(10); digitalWrite(7, LOW);\n  unsigned long us = pulseIn(6, HIGH, 30000UL); Serial.println(us ? (long)((us + 29) / 58) : -1L); delay(100); }\n');
  const diagram = (distance: number) => ({ parts: [uno, bb, { id: 'us1', type: 'hcsr04', attrs: { distance }, at: { VCC: 'bb:a10', TRIG: 'bb:a11', ECHO: 'bb:a12', GND: 'bb:a13' } }], wires: [...power, { id: 'w1', from: 'bb:tp.10', to: 'bb:c10' }, { id: 'w2', from: 'uno:D7', to: 'bb:c11' }, { id: 'w3', from: 'uno:D6', to: 'bb:c12' }, { id: 'w4', from: 'bb:tn.13', to: 'bb:c13' }] });
  const sim = run(fw, diagram(20), 1.2, (s) => s.setAttr('us1', 'distance', 137)), out = serial(sim).map(Number);
  assert.ok(out.length >= 8, '读了 ' + out.length + ' 次'); assert.ok(out.slice(0, 4).every((v) => Math.abs(v - 20) <= 1), '前半段：' + out.join(' ')); assert.ok(out.slice(-3).every((v) => Math.abs(v - 137) <= 1), '后半段：' + out.join(' '));
  const far = serial(run(fw, diagram(450), 0.5)).map(Number); assert.ok(far.length > 1 && far.every((v) => v === -1), '4.5 米：超时，量不到：' + far.join(' '));
  console.log('   读数（厘米）：' + out.join(' '));
});

test('DHT11：40 位数据读回来就是给它设的温湿度；读到的是上一次测量的结果（两次测量隔 2 秒以上）；数据线没接，驱动报读不到', { skip }, async () => {
  const fw = await build('#include <Tabkit_DHT11.h>\nTabkitDHT11 dht(2);\nvoid setup() { Serial.begin(9600); delay(100); }\nvoid loop() { float t, h; if (dht.read(t, h)) { Serial.print(t, 0); Serial.print(" "); Serial.println(h, 0); } else Serial.println("fail"); delay(400); }\n');
  const diagram = (wired = true) => ({ parts: [uno, bb, { id: 'd1', type: 'dht11', attrs: { temp: 23, humidity: 61 }, at: { VCC: 'bb:a10', DATA: 'bb:a11', GND: 'bb:a12' } }], wires: [...power, { id: 'w1', from: 'bb:tp.10', to: 'bb:c10' }, { id: 'w3', from: 'bb:tn.12', to: 'bb:c12' }, ...(wired ? [{ id: 'w2', from: 'uno:D2', to: 'bb:c11' }] : [])] });
  const sim = run(fw, diagram(), 3, (s) => s.setAttr('d1', 'temp', 31)), out = serial(sim);
  assert.ok(out.length >= 5 && !out.includes('fail'), out.join(' | ')); assert.equal(out[0], '23 61'); assert.equal(out.at(-1), '31 61');
  // 1.5 秒时温度变了：要等距上次测量满 2 秒才会再测一次，而且那一次读到的还是旧结果，下一次读才是新的
  { const changed = (sim.events.filter((e: any) => e.kind === 'dht') as any[]).find((e) => e.temp === 31)!; assert.ok(changed.t >= 2.4, '新温度最早在第 ' + changed.t.toFixed(2) + ' 秒才读得到'); }
  const reads = sim.events.filter((e: any) => e.kind === 'dht') as any[]; assert.ok(reads.length >= 5); const firstNew = out.indexOf('31 61'); assert.ok(firstNew > 0 && out.slice(0, firstNew).every((s) => s === '23 61'));
  console.log('   读数：' + out.join(' | '));
  assert.ok(serial(run(fw, diagram(false), 1)).every((s) => s === 'fail'), '数据线没接');
});
