// 第一批新元件的电气行为：电位器分压、光敏 / 热敏电阻随环境变、拨动开关换路、蜂鸣器响不响、人体感应模块的输出；通电中途改属性。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Sim } from '../../sim-core/src/index.ts';
import { runScenario } from '../src/index.ts';
import { lookup } from '../../board/src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const bat = { id: 'bat', type: 'battery-3aa', at: { POS: 'bb:bp.1', NEG: 'bb:bn.1' } }, bb = { id: 'bb', type: 'breadboard-half' };
const near = (x: number, want: number, tol: number, what: string) => assert.ok(Math.abs(x - want) <= tol, `${what} = ${x}，应该是 ${want} ± ${tol}`);
const volts = (sim: Sim, hole: string) => sim.solution().v[sim.net.netOf(hole)] ?? 0;

test('查表插值：对数坐标里两点之间取中间', () => {
  near(lookup([[10, 14000], [100, 2800]], 31.6, 'log'), Math.sqrt(14000 * 2800), 30, '10 和 100 lux 的几何中点');
  assert.equal(lookup([[0, 5], [10, 15]], -3), 5); assert.equal(lookup([[0, 5], [10, 15]], 4), 9);
});

test('电位器：两头接 4.5V 和地，中间脚的电压跟着旋钮走；通电中途拧也行', () => {
  const sim = new Sim({ defs, diagram: { parts: [bb, bat, { id: 'pot1', type: 'pot-10k', attrs: { pos: 0.25 }, at: { A: 'bb:c10', W: 'bb:c11', B: 'bb:c12' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a10' }, { id: 'w2', from: 'bb:bn.5', to: 'bb:a12' }] } });
  const full = volts(sim, 'bb:a10'); near(full, 4.5, 0.01, '电池电压');
  near(volts(sim, 'bb:a11'), full * 0.25, 0.01, '旋到 25%');
  sim.setAttr('pot1', 'pos', 0.8); near(volts(sim, 'bb:a11'), full * 0.8, 0.01, '旋到 80%');
  sim.setAttr('pot1', 'pos', 0); near(volts(sim, 'bb:a11'), 0, 0.01, '旋到头');
  near(sim.solution().i.bat, 4.5 / 10000, 0.00002, '从电池取的电流（4.5V ÷ 10kΩ）');
});

test('光敏电阻、热敏电阻：和 10kΩ 串起来分压，光越强 / 温度越高，中点电压越高', () => {
  const circuit = (type: string, attrs: any) => new Sim({ defs, diagram: { parts: [bb, bat, { id: 's1', type, attrs, at: { 1: 'bb:c10', 2: 'bb:c11' } }, { id: 'r1', type: 'resistor', attrs: { ohms: 10000 }, at: { 1: 'bb:d11', 2: 'bb:d15' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a10' }, { id: 'w2', from: 'bb:bn.10', to: 'bb:a15' }] } });
  const ldr = circuit('ldr-gl5528', { light: 10 });
  near(volts(ldr, 'bb:a11'), 4.5 * 10000 / 25000, 0.02, '10 lux（手册 10–20kΩ，取 15kΩ）时的中点');
  ldr.setAttr('s1', 'light', 1000); const bright = volts(ldr, 'bb:a11'); ldr.setAttr('s1', 'light', 0); const dark = volts(ldr, 'bb:a11');
  near(bright, 4.5 * 10000 / (10000 + 946), 0.02, '1000 lux（按 γ = 0.6 推出 946Ω）'); assert.ok(dark < 0.06, `暗 ${dark.toFixed(3)}V`);
  const ntc = circuit('ntc-10k', { temp: 25 });
  near(volts(ntc, 'bb:a11'), 2.25, 0.01, '25℃（正好 10kΩ）时的中点');
  ntc.setAttr('s1', 'temp', 0); near(volts(ntc, 'bb:a11'), 4.5 * 10000 / (10000 + 32040), 0.03, '0℃（手册表里是 32.04kΩ）');
  ntc.setAttr('s1', 'temp', 50); near(volts(ntc, 'bb:a11'), 4.5 * 10000 / (10000 + 3590), 0.03, '50℃（手册表里是 3.59kΩ）');
});

test('拨动开关换路，蜂鸣器只在正着接、电压够的时候响；情景里可以安排中途拨开关', () => {
  // 电池 + → 开关中间脚；开关右脚 → 蜂鸣器 → 电池 −
  const diagram = (buzzerAt: any, pos = 1) => ({ parts: [bb, bat, { id: 'sw1', type: 'switch-slide', attrs: { pos }, at: { 1: 'bb:c10', C: 'bb:c11', 2: 'bb:c12' } }, { id: 'bz1', type: 'buzzer-active', at: buzzerAt }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a11' }, { id: 'w2', from: 'bb:a12', to: 'bb:a20' }, { id: 'w3', from: 'bb:a23', to: 'bb:bn.20' }] });
  const lesson = { promises: [{ id: 'safe', text: '不损坏' }] }, right = { POS: 'bb:c20', NEG: 'bb:c23' };
  const r = runScenario({ lesson, scenario: { run: 1, steps: [{ at: 0.3, set: 'sw1', attr: 'pos', value: 2 }, { at: 0.7, set: 'sw1', attr: 'pos', value: 1 }], expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram(right), defs });
  const states = r.events.filter((e) => e.kind === 'state') as any[];
  assert.deepEqual(states.map((e) => [+e.t.toFixed(2), e.on]), [[0.3, true], [0.7, false]]);
  const amps = (r.events.filter((e) => e.kind === 'reading' && e.t > 0.4 && e.t < 0.6) as any[])[0]?.i.bz1 ?? (r.events.filter((e) => e.kind === 'reading') as any[]).find((e) => e.i.bz1 > 0.001).i.bz1;
  near(amps, 4.5 / 170.5, 0.0015, '响的时候的电流');
  const reversed = runScenario({ lesson, scenario: { run: 0.2, expect: [{ promise: 'safe', damaged: [] }] }, diagram: diagram({ POS: 'bb:c23', NEG: 'bb:c20' }, 2), defs });
  assert.equal(reversed.events.filter((e) => e.kind === 'state').length, 0, '接反了不响');
  // 3.3V、内阻 66Ω 的引脚带不动 5V 的蜂鸣器（两端只有约 2.4V），换成 3V 的就响
  const weak = (rated: string) => { const sim = new Sim({ defs, diagram: { parts: [bb, { id: 'bz', type: 'buzzer-active', attrs: { rated }, at: right }, { id: 'rs', type: 'resistor', attrs: { ohms: 66 }, at: { 1: 'bb:d16', 2: 'bb:d20' } }, { id: 'src', type: 'battery-3aa', at: { POS: 'bb:bp.1', NEG: 'bb:bn.1' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a16' }, { id: 'w3', from: 'bb:a23', to: 'bb:bn.20' }] } }); (sim.circuit.comps.find((x) => x.id === 'src') as any).volts = 3.3; sim.circuit.touch(); sim.run(0.01); return { on: sim.events.some((e) => e.kind === 'state' && e.on), v: volts(sim, 'bb:a20') }; };
  assert.equal(weak('5').on, false); assert.equal(weak('3').on, true); near(weak('5').v, 3.3 * 170 / 236.45, 0.02, '5V 蜂鸣器两端');
  console.log(`   拨到右边：蜂鸣器在第 0.3 秒开始响，${(amps * 1000).toFixed(1)}mA；拨回去第 0.7 秒停`);
});

test('只有电压变、电流不变时也记新读数：拧电位器，记录里中间脚的电压跟着变', () => {
  const diagram = { parts: [bb, bat, { id: 'pot1', type: 'pot-10k', attrs: { pos: 0.5 }, at: { A: 'bb:c10', W: 'bb:c11', B: 'bb:c12' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a10' }, { id: 'w2', from: 'bb:bn.5', to: 'bb:a12' }] };
  const r = runScenario({ lesson: { promises: [{ id: 'safe', text: '不损坏' }] }, scenario: { run: 1, steps: [{ at: 0.5, set: 'pot1', attr: 'pos', value: 1 }], expect: [{ promise: 'safe', damaged: [] }] }, diagram, defs });
  const sim = new Sim({ diagram, defs }), node = sim.net.netOf('bb:a11'), seen = (r.events.filter((e) => e.kind === 'reading') as any[]).map((e) => [e.t, e.v[node]]);
  assert.ok(seen.length >= 2, JSON.stringify(seen)); near(seen[0][1], 2.25, 0.02, '拧之前'); near(seen.at(-1)![1], 4.5, 0.02, '拧到头之后'); near(seen.at(-1)![0], 0.5, 0.005, '记录的时刻');
});

test('人体感应模块：有人时输出接近电源电压，没人时接近 0', () => {
  const sim = new Sim({ defs, diagram: { parts: [bb, bat, { id: 'pir1', type: 'pir-am312', at: { VCC: 'bb:c10', OUT: 'bb:c11', GND: 'bb:c12' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a10' }, { id: 'w2', from: 'bb:bn.5', to: 'bb:a12' }] } });
  assert.ok(volts(sim, 'bb:a11') < 0.06, `没人：${volts(sim, 'bb:a11')}`);
  sim.setAttr('pir1', 'motion', 1); assert.ok(volts(sim, 'bb:a11') > 4.4, `有人：${volts(sim, 'bb:a11')}`);
  assert.ok(sim.solution().i.bat < 0.0001, `待机电流 ${sim.solution().i.bat}`);
});

test('自己定的检查：某一刻某个元件在不在工作；板上没有这个元件、时间超出通电时长都说得清', () => {
  const diagram = { parts: [bb, bat, { id: 'sw1', type: 'switch-slide', attrs: { pos: 1 }, at: { 1: 'bb:c10', C: 'bb:c11', 2: 'bb:c12' } }, { id: 'bz1', type: 'buzzer-active', at: { POS: 'bb:c20', NEG: 'bb:c23' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a11' }, { id: 'w2', from: 'bb:a12', to: 'bb:a20' }, { id: 'w3', from: 'bb:a23', to: 'bb:bn.20' }] };
  const lesson = { promises: [{ id: 'a', text: 'a' }, { id: 'b', text: 'b' }, { id: 'c', text: 'c' }, { id: 'd', text: 'd' }, { id: 'e', text: 'e' }] };
  const r = runScenario({ lesson, scenario: { run: 1, steps: [{ at: 0.5, set: 'sw1', attr: 'pos', value: 2 }], expect: [{ promise: 'a', active: 'bz1', at: 0.3, is: false }, { promise: 'b', active: 'bz1', at: 0.8, is: true }, { promise: 'c', active: 'bz1', at: 0.3, is: true }, { promise: 'd', active: 'nope', at: 0.3 }, { promise: 'e', active: 'bz1', at: 9 }] }, diagram, defs });
  assert.deepEqual(r.checks.map((c) => c.pass), [true, true, false, false, false], r.checks.map((c) => c.detail).join(' | '));
  assert.match(r.checks[2].detail, /第 0.3 秒时.*没有动/); assert.match(r.checks[3].detail, /没有 nope/); assert.match(r.checks[4].detail, /到不了第 9 秒/);
  console.log('   ' + r.checks.map((c) => c.detail).join('；'));
});

test('摆放：电位器的中间脚落在隔壁一排（实物是三角形排布），碰到中间的槽就偏向另一边；电气上和一字排开一样', async () => {
  const { footprint } = await import('../../../apps/web/src/bench.ts');
  assert.deepEqual(footprint(defs['pot-10k'], 'bb:c20'), { A: 'bb:c20', W: 'bb:d21', B: 'bb:c22' });
  assert.deepEqual(footprint(defs['pot-10k'], 'bb:e20'), { A: 'bb:e20', W: 'bb:d21', B: 'bb:e22' });
  assert.deepEqual(footprint(defs['pot-10k'], 'bb:j20'), { A: 'bb:j20', W: 'bb:i21', B: 'bb:j22' });
});

test('情景中途改旋钮、光照，不会改到传进去的接线图：连跑两次结果一样', () => {
  const diagram = { parts: [bb, bat, { id: 'pot1', type: 'pot-10k', attrs: { pos: 0.5 }, at: { A: 'bb:c10', W: 'bb:c11', B: 'bb:c12' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: 'bb:a10' }, { id: 'w2', from: 'bb:bn.5', to: 'bb:a12' }] };
  const before = JSON.stringify(diagram), go = () => runScenario({ lesson: { promises: [{ id: 'safe', text: '不损坏' }] }, scenario: { run: 0.4, steps: [{ at: 0.2, set: 'pot1', attr: 'pos', value: 0.9 }], expect: [{ promise: 'safe', damaged: [] }] }, diagram, defs });
  const a = go(); assert.equal(JSON.stringify(diagram), before, '接线图被改了'); const b = go();
  assert.deepEqual(b.events.filter((e) => e.kind === 'reading'), a.events.filter((e) => e.kind === 'reading'));
});
