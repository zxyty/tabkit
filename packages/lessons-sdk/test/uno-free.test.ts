// Uno 上自己写的程序（现编的固件）：按键输入带内部上拉、analogRead、Serial、analogWrite 调光，都接到了电路上。
// 需要 Arduino 工具链（见 apps/server/arduino.mjs）；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const lesson = { promises: [{ id: 'safe', text: '不损坏' }] };
const build = async (source: string) => { const r = await compile(source); assert.equal(r.ok, true, r.text); return { hex: r.hex, source, file: 'sketch.ino' }; };
// Uno + 面包板：D9 → 220Ω → 红色 LED → GND；D2 → 按键 → GND；A0 接在 5V 和 GND 之间两个电阻的中点
const diagram = (r1 = 10000, r2 = 10000) => ({
  parts: [
    { id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' },
    { id: 'r1', type: 'resistor', attrs: { ohms: 220 }, at: { 1: 'bb:c5', 2: 'bb:c9' } }, { id: 'led1', type: 'led-5mm', attrs: { color: 'red' }, at: { A: 'bb:d9', K: 'bb:d10' } },
    { id: 'btn1', type: 'button-6mm', at: { '1a': 'bb:e14', '1b': 'bb:f14', '2a': 'bb:e16', '2b': 'bb:f16' } },
    { id: 'ra', type: 'resistor', attrs: { ohms: r1 }, at: { 1: 'bb:c20', 2: 'bb:c24' } }, { id: 'rb', type: 'resistor', attrs: { ohms: r2 }, at: { 1: 'bb:d24', 2: 'bb:d28' } },
  ],
  wires: [
    { id: 'w1', from: 'uno:D9', to: 'bb:a5' }, { id: 'w2', from: 'bb:a10', to: 'uno:GND' }, { id: 'w3', from: 'uno:D2', to: 'bb:a14' }, { id: 'w4', from: 'bb:a16', to: 'uno:GND2' },
    { id: 'w5', from: 'uno:5V', to: 'bb:a20' }, { id: 'w6', from: 'bb:a28', to: 'uno:GND3' }, { id: 'w7', from: 'uno:A0', to: 'bb:a24' },
  ],
});

test('按键（内部上拉）控制灯：按下才亮；松开时读到的是稳定的高电平，不是悬空', { skip }, async () => {
  const fw = await build('void setup() { pinMode(9, OUTPUT); pinMode(2, INPUT_PULLUP); }\nvoid loop() { digitalWrite(9, digitalRead(2) == LOW ? HIGH : LOW); }\n');
  const r = runScenario({ lesson, scenario: { run: 1.2, steps: [{ at: 0.4, press: 'btn1', for: 0.4 }], expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram(), defs, firmware: fw });
  const on = r.lights.led1.filter(([, b]) => b > 0.05).map(([t]) => t), off = r.lights.led1.filter(([t, b]) => b <= 0.05 && t > 0.5).map(([t]) => t);
  assert.ok(on.length && Math.abs(on[0] - 0.4) < 0.01, `亮起的时刻 ${on[0]}`); assert.ok(off.length && Math.abs(off[0] - 0.8) < 0.01, `熄灭的时刻 ${off[0]}`);
  assert.ok(!r.events.some((e) => e.kind === 'floating' && e.floating), '开了内部上拉，不应该悬空');
  const input = r.events.filter((e) => e.kind === 'input') as any[]; assert.deepEqual(input.map((e) => e.level), [1, 0, 1]); assert.ok(input[0].volts > 4.9);
  console.log(`   按下 0.4–0.8 秒：灯在 ${on[0].toFixed(3)} 秒亮、${off[0].toFixed(3)} 秒灭；松开时 D2 上 ${input[0].volts}V`);
});

test('analogRead 读到分压点的电压，Serial.println 的内容出现在串口输出里', { skip }, async () => {
  const fw = await build('void setup() { Serial.begin(9600); }\nvoid loop() { Serial.print("A0="); Serial.println(analogRead(A0)); delay(200); }\n');
  for (const [r1, r2, want] of [[10000, 10000, 511], [10000, 30000, 767], [30000, 10000, 255]] as const) {
    const r = runScenario({ lesson, scenario: { run: 0.5, expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram(r1, r2), defs, firmware: fw });
    const got = r.serial.map((s) => +s.text.replace('A0=', '')); assert.ok(got.length >= 2, JSON.stringify(r.serial));
    assert.ok(Math.abs(got.at(-1)! - want) <= 3, `上 ${r1}Ω 下 ${r2}Ω：读到 ${got.at(-1)}，应该约 ${want}`);
  }
});

test('analogWrite 调光：占空比 25% 时 LED 的平均电流约是全亮的四分之一，事件里记的是占空比而不是成千上万次翻转', { skip }, async () => {
  const amps = async (v: number) => {
    const fw = await build(`void setup() { pinMode(9, OUTPUT); analogWrite(9, ${v}); }\nvoid loop() {}\n`);
    const r = runScenario({ lesson, scenario: { run: 0.3, expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram(), defs, firmware: fw });
    return { i: (r.events.filter((e) => e.kind === 'reading') as any[]).at(-1).i.led1 as number, pins: r.events.filter((e) => e.kind === 'pin' && e.id === 'uno:D9') as any[] };
  };
  const full = await amps(255), quarter = await amps(64), half = await amps(128);
  assert.ok(full.i > 0.011 && full.i < 0.0135, `全亮 ${full.i}`);
  assert.ok(Math.abs(quarter.i / full.i - 0.25) < 0.03, `25%：${(quarter.i / full.i).toFixed(3)}`); assert.ok(Math.abs(half.i / full.i - 0.5) < 0.03, `50%：${(half.i / full.i).toFixed(3)}`);
  assert.ok(quarter.pins.length < 12, `记了 ${quarter.pins.length} 条引脚事件`); assert.ok(Math.abs(quarter.pins.at(-1).pwm.duty - 0.25) < 0.02 && Math.abs(quarter.pins.at(-1).pwm.freq - 490) < 15, JSON.stringify(quarter.pins.at(-1).pwm));
  console.log(`   全亮 ${(full.i * 1000).toFixed(1)}mA；analogWrite(64) → ${(quarter.i * 1000).toFixed(2)}mA，占空比 ${quarter.pins.at(-1).pwm.duty}，${quarter.pins.at(-1).pwm.freq}Hz`);
});
