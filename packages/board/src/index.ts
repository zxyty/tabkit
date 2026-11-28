// 接线图 → 网表。接线图说的是「哪个元件的哪只脚插在面包板哪个孔、哪根线从哪到哪」，
// 这里按面包板内部的连通关系把它们并成电气节点，再按元件定义生成求解器用的元件。
import type { Comp, DamageRule, Rating } from '../../circuit/src/index.ts';

export type Diagram = {
  parts: Array<{ id: string; type: string; attrs?: Record<string, any>; at?: Record<string, string> }>;
  wires: Array<{ id: string; from: string; to: string; color?: string }>;
};
export type PartDef = Record<string, any>;
export type Netlist = {
  comps: Comp[];
  /** 端点（'uno:D13'、'bb:e12'、'led1:A'）→ 节点名 */
  netOf: (terminal: string) => string;
  /** 节点名 → 这个节点上的所有端点 */
  nets: Record<string, string[]>;
  /** 求解器元件 id → 接线图里的元件 id 和引脚（'uno:D13' 这个引脚元件属于 uno） */
  owner: Record<string, { part: string; pin?: string; gpio?: number }>;
  problems: Array<{ kind: string; part?: string; text: string }>;
};

const text = (x: any, lang = 'zh-CN') => (x && typeof x === 'object' ? x[lang] ?? x.en ?? Object.values(x)[0] : x);
const localize = (rules: any[] = []): DamageRule[] => rules.map((r) => ({ ...r, explain: text(r.explain) }));

/** 面包板上一个孔属于哪条连通的金属片：'e12' → 'top12'，'g12' → 'bot12'，'tp.5' → 'tp' */
export function strip(def: PartDef, hole: string): string | null {
  const bb = def.breadboard, m = /^([a-z])(\d+)$/.exec(hole), rail = /^([a-z]{2})\.(\d+)$/.exec(hole);
  if (rail && bb.rails.includes(rail[1])) return rail[1];
  if (!m || +m[2] < 1 || +m[2] > bb.columns) return null;
  const g = bb.groups.findIndex((rows: string[]) => rows.includes(m[1]));
  return g < 0 ? null : `g${g}c${m[2]}`;
}

/** 按键：按下是触点电阻，松开是开路（阻值大到求解器把两边当成不通） */
export const SWITCH_ON = 0.05, SWITCH_OFF = 1e12;

export function buildNetlist(diagram: Diagram, defs: Record<string, PartDef>): Netlist {
  const parent = new Map<string, string>(), problems: Netlist['problems'] = [];
  const find = (x: string): string => { if (!parent.has(x)) parent.set(x, x); const p = parent.get(x)!; if (p === x) return x; const r = find(p); parent.set(x, r); return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const byId = new Map(diagram.parts.map((p) => [p.id, p]));
  const defOf = (id: string) => { const p = byId.get(id); const d = p && defs[p.type]; if (!d) throw new Error(`接线图里的 ${id} 没有对应的元件定义`); return d; };
  // 端点的规范名：面包板孔换成它所在的金属片
  const canon = (t: string): string => {
    const [part, pin] = t.split(':'); const def = defOf(part);
    if (def.breadboard) { if (/^g\d+c\d+$/.test(pin) || def.breadboard.rails.includes(pin)) return t;                    // 已经是金属片的名字
      const s = strip(def, pin); if (!s) { problems.push({ kind: 'bad-hole', part, text: `${t} 不是面包板上的孔` }); return t; } return `${part}:${s}`; }
    return t;
  };
  for (const p of diagram.parts) for (const [pin, hole] of Object.entries(p.at ?? {})) union(`${p.id}:${pin}`, canon(hole));
  for (const w of diagram.wires) union(canon(w.from), canon(w.to));
  // 元件内部本来就连在一起的脚：按键同一侧的两只脚、开发板上同一路电源的几根针
  for (const p of diagram.parts) {
    const def = defs[p.type]; if (!def) continue;
    for (const [a, b] of def.model?.internal ?? []) union(`${p.id}:${a}`, `${p.id}:${b}`);
    const rails = new Map<string, string>();
    for (const pin of def.pins ?? []) if (pin.power?.rail) { const first = rails.get(pin.power.rail); if (first) union(`${p.id}:${first}`, `${p.id}:${pin.id}`); else rails.set(pin.power.rail, pin.id); }
  }
  // 地：任何带 ground 标记的引脚所在的节点都是 '0'
  const grounds = new Set<string>();
  for (const p of diagram.parts) for (const pin of defs[p.type]?.pins ?? []) if (pin.ground) grounds.add(find(`${p.id}:${pin.id}`));
  const names = new Map<string, string>();
  const netOf = (t: string) => { const r = find(canon(t)); if (grounds.has(r)) return '0'; if (!names.has(r)) names.set(r, `n${names.size + 1}`); return names.get(r)!; };

  const comps: Comp[] = [], owner: Netlist['owner'] = {};
  for (const p of diagram.parts) {
    const def = defs[p.type]; if (!def) continue;
    const attrs: Record<string, any> = { ...Object.fromEntries(Object.entries(def.attrs ?? {}).map(([k, v]: any) => [k, v.default])), ...(def.variants?.default ?? {}), ...(p.attrs ?? {}) };
    // "$ohms" 取属性；"$color.vf" 取所选变体里的值
    const param = (v: any) => { if (typeof v !== 'string' || v[0] !== '$') return v; const [a, b] = v.slice(1).split('.'); return b ? def.variants?.[a]?.[attrs[a]]?.[b] : attrs[a]; };
    const ratings = def.ratings as Record<string, Rating> | undefined;
    const m = def.model;
    if (m?.kind === 'diode') { comps.push({ id: p.id, kind: 'diode', a: netOf(`${p.id}:${m.a}`), k: netOf(`${p.id}:${m.k}`), vf: param(m.params.vf), n: param(m.params.n), ifRef: param(m.params.ifRef), rs: param(m.params.rs), ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'resistor') { comps.push({ id: p.id, kind: 'resistor', a: netOf(`${p.id}:${m.a}`), b: netOf(`${p.id}:${m.b}`), ohms: +param(m.params.ohms), ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'i2c') {
      const n = (k: string) => netOf(`${p.id}:${m.pins[k]}`);
      comps.push({ id: p.id, kind: 'resistor', a: n('vcc'), b: n('gnd'), ohms: m.supply?.load_ohms ?? 1000, label: text(def.name) }); owner[p.id] = { part: p.id };
      if (m.pullups) for (const line of ['scl', 'sda']) { const id = `${p.id}#pull-${line}`; comps.push({ id, kind: 'resistor', a: n('vcc'), b: n(line), ohms: m.pullups.ohms, label: `${text(def.name)} 上的上拉电阻` }); owner[id] = { part: p.id }; }
    }
    else if (m?.kind === 'battery') { comps.push({ id: p.id, kind: 'vsource', a: netOf(`${p.id}:${m.pos}`), b: netOf(`${p.id}:${m.neg}`), volts: m.volts, rs: m.rs, label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'switch') { comps.push({ id: p.id, kind: 'resistor', a: netOf(`${p.id}:${m.a}`), b: netOf(`${p.id}:${m.b}`), ohms: attrs.pressed ? SWITCH_ON : SWITCH_OFF, label: text(def.name) }); owner[p.id] = { part: p.id }; }
    if (def.mcu) {
      const railsDone = new Set<string>();
      for (const pin of def.pins) {
        const t = `${p.id}:${pin.id}`, id = t, label = pin.label ?? pin.id;
        if (pin.gpio != null && pin.gpio !== false) {
          const rout = def.gpio.rout ?? def.gpio.rout_by_drive_ma?.[String(pin.drive_ma ?? 20)] ?? 33;
          comps.push({ id, kind: 'pin', node: netOf(t), mode: 'in', level: 0, vhigh: def.gpio.vhigh, rout, pullOhms: def.gpio.pull?.up_ohms, ratings: def.gpio.ratings, damage: localize(def.gpio.damage), label: `${text(def.name)} 的 ${label}` });
          owner[id] = { part: p.id, pin: label, gpio: typeof pin.gpio === 'number' ? pin.gpio : undefined };
        } else if (pin.power) {
          if (pin.power.rail) { if (railsDone.has(pin.power.rail)) continue; railsDone.add(pin.power.rail); }
          const rs = pin.power.rs ?? (pin.power.rail === '3V3' ? def.power?.regulator?.rs : def.power?.rail_5v?.rs) ?? 0.3;
          comps.push({ id, kind: 'vsource', a: netOf(t), b: '0', volts: pin.power.volts, rs, label: `${label} 电源` }); owner[id] = { part: p.id, pin: label };
        }
      }
    }
  }
  const nets: Record<string, string[]> = {};
  for (const t of parent.keys()) (nets[netOf(t)] ??= []).push(t);
  return { comps, netOf, nets, owner, problems };
}
