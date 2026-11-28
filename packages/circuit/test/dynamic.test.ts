// 随时间变的元件和三极管：电容充放电、PWM 经过 RC 变平、NPN 当开关、直流电机起动。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, type Comp } from '../src/index.ts';

const between = (x: number, lo: number, hi: number, what: string) => assert.ok(x >= lo && x <= hi, `${what} = ${x}，应在 ${lo}–${hi}`);
const run = (c: Circuit, seconds: number, dt = 0.001) => { for (let k = 0; k < Math.round(seconds / dt); k++) c.step(dt); return c.solve(); };

test('电容充电：5V 经 10kΩ 给 100µF 充电，时间常数 1 秒；1 秒到 63%，5 秒基本充满；断电后经电阻放掉', () => {
  const src: Comp = { id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 5, rs: 0.1 };
  const c = new Circuit([src, { id: 'R1', kind: 'resistor', a: 'p', b: 'm', ohms: 10000 }, { id: 'C1', kind: 'capacitor', a: 'm', b: '0', farads: 100e-6 }]);
  between(c.solve().i.C1, 0.00049, 0.00051, '刚接通时的充电电流（电容像短路：5V ÷ 10kΩ）');
  run(c, 1); between(c.vc.C1, 5 * 0.630, 5 * 0.634, '1 秒后电容上的电压');
  run(c, 4); between(c.vc.C1, 4.96, 5, '5 秒后'); between(Math.abs(c.solve().i.C1), 0, 5e-6, '充满以后几乎没有电流');
  (src as any).volts = 0; c.touch(); run(c, 1); between(c.vc.C1, 4.96 * 0.36, 5 * 0.372, '电源变成 0V 以后 1 秒，放到 37%');
});

test('PWM 经过 RC 滤波：占空比 30% 的 5V 方波，经 10kΩ 和 100µF 以后稳在 1.5V 左右', () => {
  const c = new Circuit([{ id: 'D9', kind: 'pin', node: 'p', mode: 'out', level: 1, vhigh: 5, rout: 25, duty: 0.3 }, { id: 'R1', kind: 'resistor', a: 'p', b: 'm', ohms: 10000 }, { id: 'C1', kind: 'capacitor', a: 'm', b: '0', farads: 100e-6 }]);
  run(c, 6); between(c.vc.C1, 1.45, 1.55, '滤波后的电压'); between(c.solve().v.p, 1.49, 1.51, '引脚上的平均电压');
});

test('电容能撑住一小会儿：断开电源后，LED 靠 1000µF 里的电慢慢暗下去，而不是立刻灭', () => {
  const sw: Comp = { id: 'S1', kind: 'resistor', a: 'p', b: 'm', ohms: 0.05 };
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 5, rs: 0.3 }, sw, { id: 'C1', kind: 'capacitor', a: 'm', b: '0', farads: 1000e-6 }, { id: 'R1', kind: 'resistor', a: 'm', b: 'a', ohms: 470 }, { id: 'D1', kind: 'diode', a: 'a', k: '0', vf: 2.0, n: 1.9, rs: 10 }]);
  run(c, 0.5); const on = c.solve().i.D1; between(on, 0.005, 0.007, '通着电时 LED 的电流');
  (sw as any).ohms = 1e12; c.touch();
  const i1 = run(c, 0.2).i.D1, i2 = run(c, 0.6).i.D1, i3 = run(c, 3).i.D1;
  assert.ok(i1 < on && i1 > on * 0.4 && i2 < i1 && i2 > 0.0003 && i3 < 0.0002, `断电后 0.2 秒 ${i1}、0.8 秒 ${i2}、3.8 秒 ${i3}`);
});

test('电解电容反着接：超过反向耐压一会儿就坏成短路', () => {
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 5, rs: 1 }, { id: 'C1', kind: 'capacitor', a: '0', b: 'p', farads: 100e-6, ratings: { vr_max: { value: 1 }, v_max: { value: 16 } }, damage: [{ over: 'vr_max', after: 0.5, becomes: 'short', explain: '反向电压 {v}' }] }]);
  run(c, 0.3); assert.equal(c.state.C1, 'ok'); run(c, 0.4); assert.equal(c.state.C1, 'short'); between(Math.abs(c.solve().i.V1), 4, 5, '短路后电源输出的电流');
});

test('NPN 三极管当开关：基极给一点电流，集电极那边的灯就亮（饱和）；基极接地就不通', () => {
  const base: Comp = { id: 'D7', kind: 'pin', node: 'g', mode: 'out', level: 1, vhigh: 5, rout: 25 };
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 5, rs: 0.1 }, base, { id: 'RB', kind: 'resistor', a: 'g', b: 'b', ohms: 10000 }, { id: 'RL', kind: 'resistor', a: 'p', b: 'c', ohms: 220 }, { id: 'Q1', kind: 'npn', c: 'c', b: 'b', e: '0', beta: 200 }]);
  let s = c.solve(); assert.ok(s.converged, '应收敛');
  between(s.i['Q1#b'], 0.00040, 0.00045, '基极电流（(5 − 0.7) ÷ 10kΩ）'); between(s.i.Q1, 0.021, 0.0227, '集电极电流（被 220Ω 限住，饱和）'); between(s.v.c, 0.0, 0.25, '饱和时集电极的电压'); between(s.v.b, 0.6, 0.8, '基极电压');
  (base as any).level = 0; c.touch(); s = c.solve(); between(Math.abs(s.i.Q1), 0, 1e-6, '截止时的集电极电流'); between(s.v.c, 4.99, 5, '截止时集电极被负载拉到电源电压');
  // 放大区：基极电阻换成 1MΩ，基极电流约 4.3µA，集电极电流约是它的 200 倍，没有饱和
  (base as any).level = 1; (c.comp('RB') as any).ohms = 1e6; c.touch(); s = c.solve();
  between(s.i.Q1 / s.i['Q1#b'], 190, 201, '放大倍数'); between(s.v.c, 4.7, 4.9, '没饱和：集电极电压还很高');
});

test('直流电机：刚通电是堵转电流，转起来以后反电动势顶回去，电流降到空载电流；断电后慢慢停', () => {
  // 130 小马达的量级：电枢 3Ω，3V 空载约 0.15A、每分钟 1.2 万转
  const sw: Comp = { id: 'S1', kind: 'resistor', a: 'p', b: 'm', ohms: 0.05 };
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 3, rs: 0.05 }, sw, { id: 'M1', kind: 'motor', a: 'm', b: '0', ohms: 3, kv: 0.00203, j: 1.5e-7, drag: 2.4e-7, friction: 2e-5 }]);
  between(c.solve().i.M1, 0.93, 0.99, '起动瞬间的电流（3V ÷ 3.1Ω）');
  const s = run(c, 1.5), rpm = c.omega.M1 * 60 / (2 * Math.PI);
  between(s.i.M1, 0.12, 0.2, '转稳以后的电流'); between(rpm, 10500, 12800, '转速（转每分）');
  (sw as any).ohms = 1e12; c.touch(); run(c, 0.2); const coast = c.omega.M1; assert.ok(coast > 0 && coast < 0.9 * 1257, '断电 0.2 秒还在转，但慢下来了：' + coast);
  run(c, 6); assert.equal(c.omega.M1, 0, '最后停住');
  // 电压太低，力矩克服不了静摩擦：转不起来，一直是堵转电流
  const weak = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 0.02, rs: 0.05 }, { id: 'M1', kind: 'motor', a: 'p', b: '0', ohms: 3, kv: 0.00203, j: 1.5e-7, drag: 2.4e-7, friction: 2e-5 }]);
  run(weak, 0.5); assert.equal(weak.omega.M1, 0);
});

test('PWM 开关三极管带马达：每一步都解得出数（原来结电压一步掉很多时限幅公式对负数取对数，算出 NaN）', () => {
  const pin: Comp = { id: 'D9', kind: 'pin', node: 'g', mode: 'out', level: 1, vhigh: 5, rout: 25, duty: 0.55 };
  const c = new Circuit([{ id: 'V1', kind: 'vsource', a: 'p', b: '0', volts: 5, rs: 0.1 }, pin, { id: 'RB', kind: 'resistor', a: 'g', b: 'b', ohms: 1000 }, { id: 'M1', kind: 'motor', a: 'p', b: 'c', ohms: 1.43, kv: 0.00216, j: 1.5e-7, drag: 1.35e-7, friction: 0.00015 }, { id: 'Q1', kind: 'npn', c: 'c', b: 'b', e: '0', beta: 200 }]);
  const all = (what: string) => { const s = c.solve(); for (const [k, v] of [...Object.entries(s.v), ...Object.entries(s.i)]) assert.ok(Number.isFinite(v), `${what}：${k} = ${v}`); assert.ok(s.converged, what + ' 没收敛'); return s; };
  for (let k = 0; k < 1500; k++) { all('第 ' + k + ' 毫秒'); c.step(0.001); }
  all('转稳以后'); assert.ok(c.omega.M1 > 600, '转速 ' + c.omega.M1);
  // 注意：没有电感和续流二极管，这套模型里空载马达的转速几乎不随占空比降低，实物的 PWM 调速在这里不能如实表现
  for (const duty of [0, 1, 0.05, 0.95, 0]) { (pin as any).duty = duty; c.touch(); for (let k = 0; k < 200; k++) { all('占空比 ' + duty); c.step(0.001); } }
});
