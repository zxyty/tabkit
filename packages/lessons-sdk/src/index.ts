// 任务：跑情景、检查承诺、整理证据链、应用改动。
// 承诺 = 这个电路 / 系统该做到的事；情景 = 拿什么去考验它；证据链 = 没做到时从源头到后果的每一环。
import { Sim, type SimEvent } from '../../sim-core/src/index.ts';
import { fmt } from '../../circuit/src/index.ts';
import type { Diagram, PartDef } from '../../board/src/index.ts';

const text = (x: any) => (x && typeof x === 'object' ? x['zh-CN'] ?? Object.values(x)[0] : x);
export type Check = { promise: string; pass: boolean; detail: string; [k: string]: any };
export type Step = { t: number; lane: string; kind: 'trigger' | 'path' | 'reading' | 'broken' | 'end' | 'note'; text: string; data?: string; file?: string; line?: number; broken?: boolean; end?: boolean; part?: string };
export type Chain = { promise: string; steps: Step[] };
export type Run = { pass: boolean; checks: Check[]; events: SimEvent[]; chains: Chain[]; seconds: number; lights: Record<string, Array<[number, number]>>; state: Record<string, string>; preflight: ReturnType<Sim['circuit']['preflight']> };

export type Op =
  | { op: 'move_wire'; wire: string; end: 'from' | 'to'; to: string }
  | { op: 'add_part'; part: Diagram['parts'][number] }
  | { op: 'remove_part'; id: string }
  | { op: 'add_wire'; wire: Diagram['wires'][number] }
  | { op: 'remove_wire'; id: string }
  | { op: 'set_attr'; id: string; attr: string; value: any };

/** 把改动应用到接线图上，返回新的接线图（不改原来的） */
export function applyOps(diagram: Diagram, ops: Op[]): Diagram {
  const d: Diagram = JSON.parse(JSON.stringify(diagram));
  for (const o of ops) {
    if (o.op === 'move_wire') { const w = d.wires.find((x) => x.id === o.wire); if (!w) throw new Error(`没有导线 ${o.wire}`); w[o.end] = o.to; }
    else if (o.op === 'add_part') { if (d.parts.some((p) => p.id === o.part.id)) throw new Error(`已经有元件 ${o.part.id}`); d.parts.push(o.part); }
    else if (o.op === 'remove_part') d.parts = d.parts.filter((p) => p.id !== o.id);
    else if (o.op === 'add_wire') d.wires.push(o.wire);
    else if (o.op === 'remove_wire') d.wires = d.wires.filter((w) => w.id !== o.id);
    else if (o.op === 'set_attr') { const p = d.parts.find((x) => x.id === o.id); if (!p) throw new Error(`没有元件 ${o.id}`); (p.attrs ??= {})[o.attr] = o.value; }
  }
  return d;
}

export function runScenario({ lesson, scenario, diagram, defs, firmware }: { lesson: any; scenario: any; diagram: Diagram; defs: Record<string, PartDef>; firmware?: { hex: string; source?: string; file?: string } }): Run {
  const sim = new Sim({ diagram, defs, firmware });
  const preflight = sim.circuit.preflight();
  const lit = diagram.parts.filter((p) => defs[p.type]?.model?.light).map((p) => p.id);
  const lights: Run['lights'] = Object.fromEntries(lit.map((id) => [id, []])), last: Record<string, number> = {};
  const steps = Math.round(scenario.run / sim.dt);
  for (let k = 0; k < steps; k++) {
    sim.step();
    for (const id of lit) { const b = +sim.light(id).toFixed(2); if (b !== last[id]) { last[id] = b; lights[id].push([+sim.t.toFixed(4), b]); } }
  }
  const state = { ...sim.circuit.state };
  const nameOf = (id: string) => { const o = sim.net.owner[id]; const p = diagram.parts.find((x) => x.id === (o?.part ?? id)); return o?.pin ? `${text(defs[p!.type].name)} 的 ${o.pin} 引脚` : p ? `${text(defs[p.type].name)}（${p.id}）` : id; };
  const checks: Check[] = scenario.expect.map((x: any): Check => {
    if (x.light) {
      const ons = lights[x.light]?.filter(([, b], i, a) => b > 0.05 && (i === 0 || a[i - 1][1] <= 0.05)).length ?? 0;
      return { ...x, pass: ons >= x.toggles[0] && ons <= x.toggles[1], count: ons, detail: `亮了 ${ons} 次（要求 ${x.toggles[0]}–${x.toggles[1]} 次）` };
    }
    if (x.damaged) { const bad = Object.entries(state).filter(([, s]) => s !== 'ok').map(([id]) => id); return { ...x, pass: bad.length === 0, bad, detail: bad.length ? `损坏：${bad.map(nameOf).join('、')}` : '没有元件损坏' }; }
    return { ...x, pass: false, detail: '不认识的检查' };
  });

  // 证据链：每个损坏事件，从「哪个引脚输出了什么」到「后果」
  const chains: Chain[] = [];
  const damages = sim.events.filter((e): e is Extract<SimEvent, { kind: 'damage' }> => e.kind === 'damage');
  for (const c of checks.filter((x) => !x.pass)) {
    const stepsOut: Step[] = [], d = damages[0];
    if (d) {
      const reading = [...sim.events].reverse().find((e): e is Extract<SimEvent, { kind: 'reading' }> => e.kind === 'reading' && e.t < d.t - 1e-9)!;
      // 源头：损坏前电流最大的那个输出脚
      const src = sim.circuit.comps.filter((x) => x.kind === 'pin').sort((a, b) => Math.abs(reading.i[b.id] ?? 0) - Math.abs(reading.i[a.id] ?? 0))[0];
      const went = [...sim.events].reverse().find((e) => e.kind === 'pin' && e.id === src?.id && e.t <= d.t && e.level === 1);
      if (src && went) {
        const pin = sim.net.owner[src.id].pin!, num = pin.replace(/^D/, '');
        const lines = firmware?.source?.split('\n') ?? [], line = lines.findIndex((l) => new RegExp(`digitalWrite\\(\\s*(${num}|LED_BUILTIN)\\s*,\\s*HIGH`).test(l)) + 1;
        stepsOut.push({ t: went.t, lane: 'code', kind: 'trigger', text: `程序让 ${pin} 输出高电平`, data: `${pin} = ${fmt((src as any).vhigh, 'V')}`, file: line ? firmware?.file : undefined, line: line || undefined, part: src.id });
        // 路径：从这个脚出来，电流经过了谁
        const onPath = sim.circuit.comps.filter((x) => x.id !== src.id && x.kind !== 'pin' && Math.abs(reading.i[x.id] ?? 0) > 1e-3);
        const hasR = onPath.some((x) => x.kind === 'resistor');
        stepsOut.push({ t: went.t, lane: 'circuit', kind: 'path', broken: !hasR, text: hasR ? `电流从 ${pin} 经过 ${onPath.map((x) => nameOf(x.id)).join(' → ')} 回到地` : `电流从 ${pin} 直接进了 ${onPath.map((x) => nameOf(x.id)).join('、')} 再回到地，路上没有限流电阻`, data: `回路里只有引脚内阻 ${fmt((src as any).rout, 'Ω')}`, part: onPath[0]?.id });
        const comp = sim.circuit.comp(d.id), rated = comp.ratings?.[d.over]?.value ?? d.limit;
        stepsOut.push({ t: went.t, lane: 'circuit', kind: 'reading', text: `${nameOf(d.id)} 上的电流是额定值的 ${(d.value / rated).toFixed(1)} 倍`, data: `实际 ${fmt(d.value, 'A')}，额定 ${fmt(rated, 'A')}`, part: d.id });
        const over = preflight.find((p) => p.id === src.id);
        if (over) stepsOut.push({ t: went.t, lane: 'board', kind: 'note', text: `${pin} 自己也超了：输出 ${fmt(over.value, 'A')}，单脚上限 ${fmt(over.rated, 'A')}。时间长了引脚也会坏`, part: src.id });
      }
      stepsOut.push({ t: d.t, lane: 'circuit', kind: 'broken', text: d.text, data: `通电 ${((d.t - (went?.t ?? 0)) * 1000).toFixed(0)} 毫秒后`, part: d.id });
    }
    stepsOut.push({ t: scenario.run, lane: 'result', kind: 'end', end: true, text: `${text(lesson.promises.find((p: any) => p.id === c.promise)?.text) ?? c.promise}：没做到`, data: c.detail });
    chains.push({ promise: c.promise, steps: stepsOut });
  }
  return { pass: checks.every((c) => c.pass), checks, events: sim.events, chains, seconds: scenario.run, lights, state, preflight };
}
