// 一次仿真：一块开发板（真固件）+ 电路求解器，按同一个仿真时钟一步步往前走。
// 每一步：芯片跑到 t+dt → 引脚变化写进电路 → 求解 → 累积损伤 → 记录事件。
// 记录下来的事件（引脚翻转、读数变化、损坏）就是时间轴、证据链和录像回放的数据。
import { Circuit, type Pin, type DamageEvent, type Solution } from '../../circuit/src/index.ts';
import { buildNetlist, type Diagram, type PartDef, type Netlist } from '../../board/src/index.ts';
import { Uno } from '../../mcu-avr/src/index.ts';

export type SimEvent =
  | { t: number; kind: 'pin'; id: string; mode: 'out' | 'in'; level: 0 | 1 }
  | { t: number; kind: 'reading'; i: Record<string, number>; v: Record<string, number> }
  | { t: number; kind: 'damage'; id: string; becomes: string; text: string; value: number; limit: number; over: string };

export class Sim {
  t = 0;
  dt = 0.001;
  diagram: Diagram;
  defs: Record<string, PartDef>;
  net: Netlist;
  circuit: Circuit;
  board: Uno | null = null;
  boardId: string | null = null;
  events: SimEvent[] = [];
  private lastReading = '';

  constructor({ diagram, defs, firmware }: { diagram: Diagram; defs: Record<string, PartDef>; firmware?: { hex: string } }) {
    this.diagram = diagram; this.defs = defs;
    this.net = buildNetlist(diagram, defs);
    this.circuit = new Circuit(this.net.comps);
    const b = diagram.parts.find((p) => defs[p.type]?.mcu?.core === 'avr');
    if (b && firmware) {
      this.boardId = b.id; this.board = new Uno(firmware.hex);
      const apply = (pin: string, mode: 'out' | 'in', level: 0 | 1) => { const c = this.circuit.comps.find((x) => x.id === `${b.id}:${pin}`) as Pin | undefined; if (!c) return; c.mode = mode; c.level = level; this.circuit.touch(); this.events.push({ t: this.t, kind: 'pin', id: c.id, mode, level }); };
      for (const p of Object.values(this.board.pins)) if (p.mode === 'out') apply(p.pin, p.mode, p.level);
      this.board.onPin = (p) => apply(p.pin, p.mode, p.level);
    }
  }

  solution(): Solution { return this.circuit.solve(); }
  /** 发光元件现在的亮度 0–1（由电流算，坏了就是 0） */
  light(id: string): number {
    const part = this.diagram.parts.find((p) => p.id === id), full = part && this.defs[part.type]?.model?.light?.full;
    if (!full || this.circuit.state[id] === 'open' || this.circuit.state[id] === 'short') return 0;
    return Math.max(0, Math.min(1, this.solution().i[id] / full));
  }

  step(): DamageEvent[] {
    this.board?.runUntil(this.t + this.dt);
    const s = this.circuit.solve();
    const key = Object.values(s.i).map((x) => x.toFixed(5)).join(',');
    if (key !== this.lastReading) { this.lastReading = key; this.events.push({ t: this.t, kind: 'reading', i: { ...s.i }, v: { ...s.v } }); }
    const broke = this.circuit.step(this.dt);
    this.t += this.dt;
    for (const e of broke) this.events.push({ t: e.t, kind: 'damage', id: e.id, becomes: e.becomes, text: e.text, value: e.value, limit: e.limit, over: e.rule.over });
    return broke;
  }
  run(seconds: number) { const end = this.t + seconds; while (this.t < end - 1e-9) this.step(); }
}
