// 实物才有的脾气（scenario.real）：按键触点弹跳、模拟读数在跳、板子电源脚带不动。默认关着，打开才有。
// 用编译出来的真固件在 Uno 上跑；没有 Arduino 工具链就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const lesson = { promises: [{ id: 'p', text: 'p' }] };
async function run(diagram: any, code: string, scenario: any) {
  const c = await compile(code); assert.equal(c.ok, true, c.text);
  return runScenario({ lesson, scenario: { expect: [], ...scenario }, diagram, defs, firmware: { hex: c.hex, source: code, file: 'sketch.ino' } });
}
const lastNumber = (r: any) => +(r.serial.filter((s: any) => /^\d+$/.test(s.text)).at(-1)?.text ?? 0);

// Uno 的 D2 经按键接地
const BUTTON = { parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' }, { id: 'btn1', type: 'button-6mm', at: { '1a': 'bb:e10', '2a': 'bb:e12', '1b': 'bb:f10', '2b': 'bb:f12' } }],
  wires: [{ id: 'w1', from: 'uno:D2', to: 'bb:a10' }, { id: 'w2', from: 'uno:GND', to: 'bb:a12' }] };
const COUNT = (debounce: boolean) => `int n = 0; bool last = HIGH;
void setup() { pinMode(2, INPUT_PULLUP); Serial.begin(9600); }
void loop() {
  bool now = digitalRead(2);
  if (now != last) {
    ${debounce ? 'delay(20); now = digitalRead(2);' : ''}
    if (last == HIGH && now == LOW) { n++; Serial.println(n); }
    last = now;
  }
}`;
const THREE = { run: 2, steps: [{ at: 0.3, press: 'btn1', for: 0.2 }, { at: 0.9, press: 'btn1', for: 0.2 }, { at: 1.5, press: 'btn1', for: 0.2 }] };

test('按键弹跳：不处理时按 3 下数出不止 3 次；等 20 毫秒再读一次就正好 3 次；不开弹跳时本来就是 3 次', { skip }, async () => {
  const diagram = BUTTON;
  const clean = await run(diagram, COUNT(false), THREE), raw = await run(diagram, COUNT(false), { ...THREE, real: { bounce: true } }), fixed = await run(diagram, COUNT(true), { ...THREE, real: { bounce: true } });
  assert.equal(lastNumber(clean), 3, '不开弹跳：' + lastNumber(clean));
  assert.ok(lastNumber(raw) > 3, '开了弹跳、不消抖应该多数：' + lastNumber(raw));
  assert.equal(lastNumber(fixed), 3, '消抖以后：' + lastNumber(fixed));
  const b = raw.events.filter((e: any) => e.kind === 'bounce') as any[];
  assert.equal(b.length, 6); assert.ok(b.every((e) => e.flips >= 1 && e.flips <= 2 && e.ms <= 5), '弹跳不超过手册的 5 毫秒');
  const again = await run(diagram, COUNT(false), { ...THREE, real: { bounce: true } }); assert.equal(lastNumber(again), lastNumber(raw), '同样的情景每次结果一样');
  console.log(`   干净的按键 ${lastNumber(clean)} 次；有弹跳不处理 ${lastNumber(raw)} 次；消抖后 ${lastNumber(fixed)} 次`);
});

// 电位器停在一半，A0 读它
const KNOB = { parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' }, { id: 'pot1', type: 'pot-10k', attrs: { pos: 0.5 }, at: { A: 'bb:c22', W: 'bb:d23', B: 'bb:c24' } }],
  wires: [{ id: 'pw', from: 'uno:5V', to: 'bb:bp.1' }, { id: 'gw', from: 'uno:GND', to: 'bb:bn.1' }, { id: 'p1', from: 'bb:bp.20', to: 'bb:a22' }, { id: 'p2', from: 'uno:A0', to: 'bb:a23' }, { id: 'p3', from: 'bb:bn.22', to: 'bb:a24' }] };
const READ = `void setup() { Serial.begin(115200); }
void loop() { Serial.println(analogRead(A0)); delay(20); }`;

test('读数噪声：旋钮不动，不开噪声时读数一个样；开了以后在几个数之间跳，平均值不变', { skip }, async () => {
  const nums = (r: any) => r.serial.map((s: any) => +s.text).filter((v: number) => Number.isFinite(v)).slice(2);
  const a = nums(await run(KNOB, READ, { run: 1 })), b = nums(await run(KNOB, READ, { run: 1, real: { noise: true } }));
  const span = (v: number[]) => Math.max(...v) - Math.min(...v), mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
  assert.ok(a.length > 20 && b.length > 20); assert.equal(span(a), 0, '不开噪声：' + a.slice(0, 8).join());
  assert.ok(span(b) >= 2 && span(b) <= 6, '开了噪声，跳的幅度：' + span(b)); assert.ok(Math.abs(mean(a) - mean(b)) < 1.5, `平均值 ${mean(a)} / ${mean(b)}`);
  console.log(`   不开：一直是 ${a[0]}；开了：${Math.min(...b)}–${Math.max(...b)}，平均 ${mean(b).toFixed(1)}`);
});

test('供电：5V 脚上挂 4.7Ω（约 1A）超过 USB 的 500mA，检查没过并说出电流；挂 100Ω 没事；不开这一项时不查', { skip }, async () => {
  const load = (ohms: number) => ({ parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' }, { id: 'r1', type: 'resistor', attrs: { ohms }, at: { '1': 'bb:c8', '2': 'bb:c12' } }],
    wires: [{ id: 'pw', from: 'uno:5V', to: 'bb:a8' }, { id: 'gw', from: 'uno:GND', to: 'bb:a12' }] });
  const BLANK = 'void setup() {} void loop() {}', expect = [{ promise: 'p', supply: true }];
  const heavy = await run(load(4.7), BLANK, { run: 0.3, real: { supply: true }, expect }), light = await run(load(100), BLANK, { run: 0.3, real: { supply: true }, expect }), off = await run(load(4.7), BLANK, { run: 0.3, expect });
  assert.equal(heavy.checks[0].pass, false, heavy.checks[0].detail); assert.match(heavy.checks[0].detail, /超过了 USB 能给的 500mA/);
  assert.equal(light.checks[0].pass, true, light.checks[0].detail); assert.equal(off.checks[0].pass, true);
  console.log('   ' + heavy.checks[0].detail);
});
