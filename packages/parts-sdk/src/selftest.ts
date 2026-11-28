// 元件自检：把它放进一个 5V / 3.3V 的小测试电路里实际算一遍，把读数列出来给人核对。
// 这里只能说明「仿真里它是这么表现的」，说明不了这些数和实物一不一样。
import { Sim } from '../../sim-core/src/index.ts';
import { ohmsNow, type PartDef } from '../../board/src/index.ts';
import { fmt } from '../../circuit/src/index.ts';

export type Report = { rows: Array<{ when: string; reads: string }>; warnings: string[] };

export function selftest(def: PartDef): Report {
  const rows: Report['rows'] = [], warnings: string[] = [], m = def.model, bb = { breadboard: { columns: 30, rails: ['tp', 'tn', 'bp', 'bn'], groups: [['a', 'b', 'c', 'd', 'e'], ['f', 'g', 'h', 'i', 'j']] }, name: '面包板' };
  const supply = { id: 'supply', name: '测试电源', model: { kind: 'battery', pos: 'P', neg: 'N', volts: 5, rs: 0.5 }, pins: [{ id: 'P' }, { id: 'N', ground: true }] };
  const defs = { board: bb as any, supply: supply as any, [def.id]: def };
  const at = Object.fromEntries(def.pins.map((p: any) => [p.id, `bb:c${2 + p.col}`]));
  const col = (pin: string) => 2 + def.pins.find((p: any) => p.id === pin).col;
  /** 电源正极、负极分别接到哪只脚；extra 是再串的电阻 */
  const bench = (plus: string, minus: string, attrs: Record<string, any>, volts: number) => {
    const sim = new Sim({ defs, diagram: { parts: [{ id: 'bb', type: 'board' }, { id: 'dut', type: def.id, attrs, at }, { id: 'ps', type: 'supply', at: { P: 'bb:bp.1', N: 'bb:bn.1' } }], wires: [{ id: 'w1', from: 'bb:bp.5', to: `bb:a${col(plus)}` }, { id: 'w2', from: 'bb:bn.5', to: `bb:a${col(minus)}` }] } });
    (sim.circuit.comps.find((c) => c.id === 'ps') as any).volts = volts; sim.circuit.touch(); sim.run(0.005);
    return { sim, v: (pin: string) => sim.solution().v[sim.net.netOf(`bb:c${col(pin)}`)] ?? 0, i: () => Math.abs(sim.solution().i.ps ?? 0), on: () => sim.events.some((e) => e.kind === 'state' && e.on) };
  };
  const controlValues = (): Array<[any, string]> => {
    const c = def.controls?.[0]; if (!c) return [[undefined, '']];
    if (c.kind === 'choice') return c.options.map(([v, t]: any) => [v, `${c.label}：${t}`]);
    return [0, 0.25, 0.5, 0.75, 1].map((f) => { const v = +(c.min + (c.max - c.min) * f).toFixed(3); return [v, `${c.label} = ${v}${c.unit ?? ''}`]; });
  };
  if (m.kind === 'load') {
    for (const volts of [3.3, 5]) { const b = bench(m.a, m.b, {}, volts); rows.push({ when: `正着接 ${volts}V`, reads: `电流 ${fmt(b.i(), 'A')}${m.active ? (b.on() ? `，${m.active.says['zh-CN']}` : '，没动') : ''}` }); if (b.i() > 0.02 && volts === 3.3) warnings.push(`3.3V 时要 ${fmt(b.i(), 'A')}：超过单片机引脚建议的 20mA，直接接引脚带不动`); if (b.i() > 0.5) warnings.push(`电流 ${fmt(b.i(), 'A')} 很大，这类元件实物上要单独供电、用三极管或继电器控制`); }
    const r = bench(m.b, m.a, {}, 5); rows.push({ when: '反着接 5V', reads: `电流 ${fmt(r.i(), 'A')}${m.active ? (r.on() ? '，居然动了' : '，没动') : ''}` });
  } else if (m.kind === 'resistor') {
    for (const [value, label] of controlValues()) { const attrs = { [def.controls[0].attr]: value }, ohms = ohmsNow('dut', def, attrs).dut, b = bench(m.a, m.b, attrs, 5); rows.push({ when: label, reads: `阻值 ${fmt(ohms, 'Ω')}，直接接 5V 时电流 ${fmt(b.i(), 'A')}` }); if (b.i() > 0.1) warnings.push(`${label}时直接接 5V 有 ${fmt(b.i(), 'A')}：要串电阻用`); }
  } else if (m.kind === 'divider') {
    const outs: number[] = [];
    for (const [value, label] of controlValues()) { const b = bench(m.a, m.b, { [def.controls[0].attr]: value }, 3.3); outs.push(b.v(m.w)); rows.push({ when: `${label}（3.3V 供电）`, reads: `${m.w} 脚输出 ${fmt(b.v(m.w), 'V')}，耗电 ${fmt(b.i(), 'A')}` }); }
    if (Math.max(...outs) - Math.min(...outs) < 0.1) warnings.push('把能调的量从头调到尾，输出几乎没变：开发板读不出区别');
  } else if (m.kind === 'spdt') {
    for (const [value, label] of controlValues()) { const b = bench(m.c, m.t1, { pos: value }, 5), shorted = b.i() > 1; const c = bench(m.c, m.t2, { pos: value }, 5); rows.push({ when: label, reads: `${m.c}–${m.t1} ${shorted ? '通' : '不通'}，${m.c}–${m.t2} ${c.i() > 1 ? '通' : '不通'}` }); }
  } else if (m.kind === 'switch') {
    for (const pressed of [false, true]) { const b = bench(m.a, m.b, { pressed }, 5); rows.push({ when: pressed ? '按下' : '松开', reads: b.i() > 1 ? `${m.a}–${m.b} 通` : `${m.a}–${m.b} 不通` }); }
  }
  const used = new Set([m.a, m.b, m.w, m.c, m.t1, m.t2].filter(Boolean)), idle = def.pins.filter((p: any) => !used.has(p.id)).map((p: any) => p.id);
  if (idle.length) warnings.push(`${idle.join('、')} 这${idle.length > 1 ? '几' : ''}只脚在仿真里什么都不接`);
  return { rows, warnings: [...new Set(warnings)] };
}
