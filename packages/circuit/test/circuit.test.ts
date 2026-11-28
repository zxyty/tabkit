import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, fmt, type Comp, type DamageRule } from '../src/index.ts';

const between = (x: number, lo: number, hi: number, what: string) => assert.ok(x >= lo && x <= hi, `${what} = ${x}，应在 ${lo}–${hi}`);
const ledRatings = { if_max: { value: 0.02 }, if_peak: { value: 0.1 }, vr_max: { value: 5 } };
const ledDamage: DamageRule[] = [
  { over: 'if_peak', after: 0.02, becomes: 'open' },
  { over: 'if_max', times: 3, after: 0.3, becomes: 'open', explain: '电流 {i} 是额定 {if_max} 的好几倍，芯片过热烧断' },
  { over: 'vr_max', after: 0.01, becomes: 'short' },
];
const led = (id: string, a: string, k: string): Comp => ({ id, kind: 'diode', a, k, vf: 2.0, n: 1.9, rs: 10, ratings: ledRatings, damage: ledDamage });

test('分压：10V 接两个 1k，中点 5V', () => {
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'n1', b: '0', volts: 10 }, { id: 'R1', kind: 'resistor', a: 'n1', b: 'm', ohms: 1000 }, { id: 'R2', kind: 'resistor', a: 'm', b: '0', ohms: 1000 }]);
  const s = c.solve();
  between(s.v.m, 4.999, 5.001, '中点电压'); between(s.i.R1, 0.004999, 0.005001, '电流');
});

test('红色 LED 串 220Ω 接 5V：约 13mA，不损坏', () => {
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'n1', b: '0', volts: 5 }, { id: 'R1', kind: 'resistor', a: 'n1', b: 'a', ohms: 220 }, led('D1', 'a', '0')]);
  const s = c.solve();
  assert.ok(s.converged, '应收敛'); between(s.i.D1, 0.0125, 0.0145, 'LED 电流');
  for (let k = 0; k < 1000; k++) c.step(0.001);
  assert.equal(c.state.D1, 'ok');
});

test('不串电阻接 Uno 引脚（5V、25Ω）：约 80–90mA，0.3 秒后烧断，之后没有电流', () => {
  const c = new Circuit([{ id: 'D13', kind: 'pin', node: 'n1', mode: 'out', level: 1, vhigh: 5, rout: 25 }, led('D1', 'n1', '0')]);
  between(c.solve().i.D1, 0.075, 0.095, 'LED 电流');
  let at = 0; for (let k = 0; k < 1000 && !at; k++) if (c.step(0.001).length) at = c.t;
  between(at, 0.25, 0.4, '损坏时刻'); assert.equal(c.state.D1, 'open');
  assert.match(c.events[0].text, /mA.*额定 20mA/);
  assert.ok(Math.abs(c.solve().i.D1) < 1e-6, '烧断后不导通');
  c.repair('D1'); between(c.solve().i.D1, 0.075, 0.095, '修好后的电流');
});

test('LED 反接 3.3V：不导通、不损坏；反接 9V：击穿', () => {
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'n1', b: '0', volts: 3.3 }, led('D1', '0', 'n1')]);
  assert.ok(Math.abs(c.solve().i.D1) < 1e-6); for (let k = 0; k < 100; k++) c.step(0.001); assert.equal(c.state.D1, 'ok');
  c.comp<any>('V1').volts = 9; c.touch(); for (let k = 0; k < 100; k++) c.step(0.001);
  assert.equal(c.state.D1, 'short');
});

test('预检：不上电就能说出谁会超额定值', () => {
  const pin: Comp = { id: 'D13', kind: 'pin', node: 'n1', mode: 'out', level: 0, vhigh: 5, rout: 25, ratings: { i_max: { value: 0.04 } }, damage: [{ over: 'i_max', times: 2, after: 5, becomes: 'stuck' }] };
  const bad = new Circuit([pin, led('D1', 'n1', '0')]).preflight();
  assert.deepEqual(bad.map((b) => `${b.id}:${b.over}`).sort(), ['D13:i_max', 'D1:if_max']);
  const good = new Circuit([{ ...pin }, { id: 'R1', kind: 'resistor', a: 'n1', b: 'a', ohms: 220 }, led('D1', 'a', '0')]).preflight();
  assert.equal(good.length, 0);
});

test('PWM：25% 占空比驱动 LED，平均电流是全亮时的四分之一，峰值不变', () => {
  const mk = (duty?: number): Comp[] => [{ id: 'P', kind: 'pin', node: 'n1', mode: 'out', level: 1, vhigh: 3.3, rout: 33, duty }, { id: 'R1', kind: 'resistor', a: 'n1', b: 'a', ohms: 220 }, led('D1', 'a', '0')];
  const full = new Circuit(mk()).solve().i.D1, s = new Circuit(mk(0.25)).solve();
  between(s.i.D1 / full, 0.249, 0.251, '平均电流 ÷ 全亮电流'); between(s.ipeak!.D1 / full, 0.999, 1.001, '峰值 ÷ 全亮电流');
  between(new Circuit(mk(0)).solve().i.D1, -1e-9, 1e-9, '0% 时的电流'); between(new Circuit(mk(1)).solve().i.D1 / full, 0.999, 1.001, '100%');
});

test('读数格式', () => { assert.equal(fmt(0.0123, 'A'), '12.3mA'); assert.equal(fmt(220, 'Ω'), '220Ω'); assert.equal(fmt(4700, 'Ω'), '4.7kΩ'); assert.equal(fmt(2.046, 'V'), '2.05V'); });
