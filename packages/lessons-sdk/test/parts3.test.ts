// 第三批元件：共阴 RGB 灯（三颗芯片共用负极）、继电器模块（线圈控制一组转换触点）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Sim } from '../../sim-core/src/index.ts';
import { runScenario } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const bat = { id: 'bat', type: 'battery-3aa', at: { POS: 'bb:bp.1', NEG: 'bb:bn.1' } }, bb = { id: 'bb', type: 'breadboard-half' };
const R = (id: string, a: string, b: string, ohms = 220) => ({ id, type: 'resistor', attrs: { ohms }, at: { 1: a, 2: b } });
const run = (sim: Sim, seconds: number) => { for (let k = 0; k < seconds * 1000; k++) sim.step(); return sim; };

test('RGB 灯：三路各自亮；只接红和绿时蓝不亮；不串电阻直接接电池，那一路烧断，别的还好', () => {
  // 灯在 c10–c13（红、负极、蓝、绿）；负极接地；红、绿各经 220Ω 接正极
  const rgb = { id: 'rgb1', type: 'led-rgb', at: { R: 'bb:c10', K: 'bb:c11', B: 'bb:c12', G: 'bb:c13' } };
  const base = [{ id: 'w0', from: 'bb:a11', to: 'bb:bn.11' }, { id: 'w1', from: 'bb:bp.3', to: 'bb:a3' }, { id: 'w2', from: 'bb:bp.20', to: 'bb:a20' }];
  const sim = run(new Sim({ defs, diagram: { parts: [bb, bat, rgb, R('r1', 'bb:b3', 'bb:b7'), R('r2', 'bb:b16', 'bb:b20')], wires: [...base, { id: 'w3', from: 'bb:c7', to: 'bb:a10' }, { id: 'w4', from: 'bb:c16', to: 'bb:a13' }] } }), 0.05);
  const [r, g, b] = ['r', 'g', 'b'].map((k) => sim.light('rgb1#' + k)), i = sim.solution().i;
  assert.ok(r > 0.4 && g > 0.12 && g < r && b === 0, `亮度 红 ${r} 绿 ${g} 蓝 ${b}`); assert.ok(i['rgb1#r'] > i['rgb1#g'], '红的正向电压低，同样的电阻下电流更大');
  console.log(`   红 ${(i['rgb1#r'] * 1000).toFixed(1)}mA，绿 ${(i['rgb1#g'] * 1000).toFixed(1)}mA，蓝 ${(i['rgb1#b'] * 1000).toFixed(1)}mA`);
  const burn = run(new Sim({ defs, diagram: { parts: [bb, bat, rgb, R('r2', 'bb:b16', 'bb:b20')], wires: [...base, { id: 'w3', from: 'bb:bp.9', to: 'bb:a10' }, { id: 'w4', from: 'bb:c16', to: 'bb:a13' }] } }), 0.2);
  assert.equal(burn.circuit.state['rgb1#r'], 'open'); assert.ok(!burn.circuit.state['rgb1#g'] || burn.circuit.state['rgb1#g'] === 'ok'); assert.ok(burn.light('rgb1#g') > 0.12);
  assert.match((burn.events.find((e) => e.kind === 'damage') as any).text, /烧断/);
});

test('继电器：控制脚到了触发电平才吸合，公共端从常闭换到常开；线圈的电走 VCC 不走控制脚；电源不够吸不动', () => {
  // 继电器在 a10–a16（VCC GND IN 空 NC COM NO）；拨动开关把 IN 接到触发电平或者悬空；COM 接正极，常开那路串电阻和绿灯，常闭那路串电阻和红灯
  const diagram = (trigger: string) => ({ parts: [bb, bat, { id: 'k1', type: 'relay-5v', attrs: { trigger }, at: { VCC: 'bb:a10', GND: 'bb:a11', IN: 'bb:a12', NC: 'bb:a14', COM: 'bb:a15', NO: 'bb:a16' } },
    { id: 'sw1', type: 'switch-slide', attrs: { pos: 1 }, at: { 1: 'bb:h3', C: 'bb:h4', 2: 'bb:h5' } },
    R('rg', 'bb:c16', 'bb:c20'), { id: 'ledg', type: 'led-5mm', attrs: { color: 'green' }, at: { A: 'bb:d20', K: 'bb:d21' } }, R('rr', 'bb:d14', 'bb:d18', 330), { id: 'ledr', type: 'led-5mm', attrs: { color: 'red' }, at: { A: 'bb:e18', K: 'bb:e19' } }] as any[],
    wires: [{ id: 'w1', from: 'bb:bp.10', to: 'bb:b10' }, { id: 'w2', from: 'bb:bn.11', to: 'bb:b11' }, { id: 'w3', from: 'bb:bp.15', to: 'bb:b15' }, { id: 'w4', from: 'bb:b21', to: 'bb:bn.21' }, { id: 'w5', from: 'bb:b19', to: 'bb:bn.19' },
      { id: 'w6', from: trigger === 'low' ? 'bb:bn.4' : 'bb:bp.4', to: 'bb:j4' }, { id: 'w7', from: 'bb:j5', to: 'bb:b12' }] });
  const lesson = { promises: [{ id: 'safe', text: '不损坏' }] }, scenario = { run: 1, steps: [{ at: 0.3, set: 'sw1', attr: 'pos', value: 2 }, { at: 0.7, set: 'sw1', attr: 'pos', value: 1 }], expect: [{ promise: 'safe', damaged: [] }] };
  for (const trigger of ['high', 'low']) {
    const r = runScenario({ lesson, scenario, diagram: diagram(trigger), defs });
    assert.equal(r.pass, true, r.checks.map((c) => c.detail).join());
    assert.deepEqual((r.events.filter((e) => e.kind === 'state' && e.id === 'k1') as any[]).map((e) => [+e.t.toFixed(2), e.on]), [[0.3, true], [0.7, false]], trigger);
    const at = (id: string, t: number) => (r.lights[id].filter(([tt]) => tt <= t).at(-1)?.[1] ?? 0) > 0.05;
    assert.deepEqual([at('ledr', 0.2), at('ledg', 0.2), at('ledr', 0.5), at('ledg', 0.5), at('ledr', 0.9), at('ledg', 0.9)], [true, false, false, true, true, false], trigger + '：平时红灯亮，吸合后换成绿灯');
    const mid = (r.events.filter((e) => e.kind === 'reading' && e.t > 0.3 && e.t < 0.65) as any[]).at(-1);
    assert.ok(Math.abs(mid.i.k1) > 0.05 && Math.abs(mid.i.k1) < 0.07, '线圈电流 ' + mid.i.k1); assert.ok(Math.abs(mid.i['k1#in']) < 0.001, '控制脚电流 ' + mid.i['k1#in']);
    if (trigger === 'high') console.log(`   吸合时线圈 ${(Math.abs(mid.i.k1) * 1000).toFixed(0)}mA，控制脚 ${(Math.abs(mid.i['k1#in']) * 1e6).toFixed(0)}µA`);
  }
  // 电源经过一个 1kΩ 才到模块：到不了吸合电压，拨开关也没用
  const weak = diagram('high'); weak.wires = weak.wires.filter((w) => w.id !== 'w1'); weak.parts.push(R('rs', 'bb:f25', 'bb:f29', 1000)); weak.wires.push({ id: 'x1', from: 'bb:bp.25', to: 'bb:j25' }, { id: 'x2', from: 'bb:j29', to: 'bb:b10' });
  const w = runScenario({ lesson, scenario, diagram: weak, defs }); assert.equal(w.events.filter((e) => e.kind === 'state' && e.id === 'k1').length, 0, '吸不动');
});
