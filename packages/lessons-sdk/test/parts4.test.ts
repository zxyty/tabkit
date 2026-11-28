// 第四批元件：电容（充放电要时间）、NPN 三极管（小电流控制大电流）、直流小马达（起动电流大，引脚带不动）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Sim } from '../../sim-core/src/index.ts';
import { runScenario } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const bat = { id: 'bat', type: 'battery-3aa', at: { POS: 'bb:bp.1', NEG: 'bb:bn.1' } }, bb = { id: 'bb', type: 'breadboard-half' };
const R = (id: string, a: string, b: string, ohms: number) => ({ id, type: 'resistor', attrs: { ohms }, at: { 1: a, 2: b } });
const lesson = { promises: [{ id: 'safe', text: '不损坏' }] };

test('电容：拨开关接通以后，经 10kΩ 给 100µF 充电，1 秒到电池电压的 63% 左右；反着插的电解电容会坏', () => {
  // 电池 + → 开关 → 10kΩ → 电容正极；电容负极 → 电池 −
  const diagram = (flip = false) => ({ parts: [bb, bat, { id: 'sw1', type: 'switch-slide', attrs: { pos: 1 }, at: { 1: 'bb:h3', C: 'bb:h4', 2: 'bb:h5' } }, R('r1', 'bb:f5', 'bb:f9', flip ? 100 : 10000),
    { id: 'c1', type: 'cap-electrolytic', attrs: { value: '100u' }, at: flip ? { POS: 'bb:g10', NEG: 'bb:g9' } : { POS: 'bb:g9', NEG: 'bb:g10' } }],
    wires: [{ id: 'w1', from: 'bb:bp.4', to: 'bb:j4' }, { id: 'w2', from: 'bb:j10', to: 'bb:bn.10' }] });
  const r = runScenario({ lesson, scenario: { run: 2, steps: [{ at: 0.5, set: 'sw1', attr: 'pos', value: 2 }], expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram(), defs });
  assert.equal(r.pass, true, r.checks.map((c) => c.detail).join());
  const vAt = (t: number) => { const e = (r.events.filter((x) => x.kind === 'reading' && x.t <= t) as any[]).at(-1), s = new Sim({ diagram: diagram(), defs }); return e.v[s.net.netOf('c1:POS')] ?? 0; };
  const v0 = vAt(0.4), v1 = vAt(1.5), v2 = vAt(1.99);
  assert.ok(v0 < 0.05, '开关没合上时电容是空的：' + v0); assert.ok(v1 > 4.5 * 0.60 && v1 < 4.5 * 0.66, '合上 1 秒后 ' + v1); assert.ok(v2 > v1 && v2 < 4.5, '还在往上充：' + v2);
  console.log(`   合上开关前 ${v0.toFixed(2)}V，1 秒后 ${v1.toFixed(2)}V，1.5 秒后 ${v2.toFixed(2)}V；这次通电记了 ${r.events.filter((e) => e.kind === 'reading').length} 条读数`);
  const bad = runScenario({ lesson, scenario: { run: 2, steps: [{ at: 0.2, set: 'sw1', attr: 'pos', value: 2 }], expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram(true), defs });
  assert.equal(bad.pass, false); assert.match(bad.checks[0].detail, /损坏.*电解电容/); assert.match((bad.events.find((e) => e.kind === 'damage') as any).text, /接反了/);
});

test('三极管带马达：基极给电，马达转起来，电流走电池不走控制那一路；基极断开，马达慢慢停', () => {
  // 马达一头接电池 +，另一头接三极管的 C；E 接电池 −；开关把电池 + 经 1kΩ 接到 B
  const diagram = { parts: [bb, bat, { id: 'sw1', type: 'switch-slide', attrs: { pos: 1 }, at: { 1: 'bb:h3', C: 'bb:h4', 2: 'bb:h5' } }, R('rb', 'bb:f5', 'bb:f9', 1000),
    { id: 'q1', type: 'npn-s8050', at: { E: 'bb:c8', B: 'bb:c9', C: 'bb:c10' } }, { id: 'm1', type: 'motor-130', at: { POS: 'bb:c20', NEG: 'bb:c21' } }],
    wires: [{ id: 'w1', from: 'bb:bp.4', to: 'bb:j4' }, { id: 'w2', from: 'bb:g9', to: 'bb:e9' }, { id: 'w3', from: 'bb:a8', to: 'bb:bn.8' }, { id: 'w4', from: 'bb:bp.20', to: 'bb:a20' }, { id: 'w5', from: 'bb:a21', to: 'bb:a10' }] };
  const r = runScenario({ lesson, scenario: { run: 3, steps: [{ at: 0.5, set: 'sw1', attr: 'pos', value: 2 }, { at: 1.8, set: 'sw1', attr: 'pos', value: 1 }], expect: [{ promise: 'safe', damaged: [] }, { promise: 'safe', active: 'm1', at: 1.5, is: true }, { promise: 'safe', active: 'm1', at: 0.3, is: false }] }, diagram, defs });
  assert.equal(r.pass, true, r.checks.map((c) => c.detail).join(' | '));
  const at = (t: number) => (r.events.filter((x) => x.kind === 'reading' && x.t <= t) as any[]).at(-1), spin = at(1.7), start = (r.events.filter((x) => x.kind === 'reading' && x.t >= 0.5) as any[])[0];
  assert.ok(start.i.m1 > 0.6, '起动那一下的电流 ' + start.i.m1); assert.ok(spin.i.m1 > 0.1 && spin.i.m1 < 0.3, '转稳以后的电流 ' + spin.i.m1);
  assert.ok(spin.i['q1#b'] > 0.003 && spin.i['q1#b'] < 0.0045, '基极电流 ' + spin.i['q1#b']); assert.ok(spin.w.m1 > 800, '转速 ' + spin.w.m1);
  const states = (r.events.filter((e) => e.kind === 'state' && e.id === 'm1') as any[]).map((e) => e.on); assert.deepEqual(states, [true, false], '转起来，断电后停下');
  console.log(`   起动 ${(start.i.m1 * 1000).toFixed(0)}mA → 转稳 ${(spin.i.m1 * 1000).toFixed(0)}mA、每分钟 ${Math.round(spin.w.m1 * 60 / 6.283 / 100) * 100} 转；基极只要 ${(spin.i['q1#b'] * 1000).toFixed(1)}mA`);
});

test('马达直接接 Uno 的引脚：起动电流远超引脚上限，引脚损坏', { skip: !available() && '没有 Arduino 工具链' }, async () => {
  const c = await compile('void setup() { pinMode(7, OUTPUT); digitalWrite(7, HIGH); }\nvoid loop() {}\n'); assert.equal(c.ok, true, c.text);
  const diagram = { parts: [{ id: 'uno', type: 'arduino-uno' }, bb, { id: 'm1', type: 'motor-130', at: { POS: 'bb:c20', NEG: 'bb:c21' } }], wires: [{ id: 'w1', from: 'uno:D7', to: 'bb:a20' }, { id: 'w2', from: 'bb:a21', to: 'uno:GND' }] };
  const r = runScenario({ lesson, scenario: { run: 7, steps: [], expect: [{ promise: 'safe', damaged: [] }] }, diagram, defs, firmware: { hex: c.hex, source: '', file: 'sketch.ino' } });
  assert.equal(r.pass, false); const d = r.events.find((e) => e.kind === 'damage') as any; assert.ok(d && /uno:D7/.test(d.id), JSON.stringify(d));
  console.log('   ' + d.text);
});

test('小马达对照手册（FA-130RA-18100，3V 恒压）：堵转约 2.1A，空载约 12300 转、0.15A', async () => {
  const { Circuit } = await import('../../circuit/src/index.ts');
  const m = defs['motor-130'].model.params, c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 3, rs: 0.001 }, { id: 'M1', kind: 'motor', a: 'p', b: '0', ...m }]);
  // 堵转电流是转子卡住时稳下来的电流：给一个重到几乎不动的转子，等线圈电流爬上去（有电感，通电那一瞬间是 0）
  const held = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 3, rs: 0.001 }, { id: 'M1', kind: 'motor', a: 'p', b: '0', ...m, j: 1000 }]); for (let k = 0; k < 20; k++) held.step(0.001);
  const stall = held.solve().i.M1; for (let k = 0; k < 2000; k++) c.step(0.001);
  const i0 = c.solve().i.M1, rpm = c.omega.M1 * 60 / (2 * Math.PI);
  assert.ok(Math.abs(stall - 2.10) < 0.05, '堵转电流 ' + stall); assert.ok(Math.abs(rpm - 12300) < 400, '空载转速 ' + rpm); assert.ok(Math.abs(i0 - 0.15) < 0.015, '空载电流 ' + i0);
  console.log(`   算出来：堵转 ${stall.toFixed(2)}A，空载 ${Math.round(rpm)} 转、${(i0 * 1000).toFixed(0)}mA（手册 2.10A、12300 转、150mA）`);
});
