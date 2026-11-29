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
  if (bb.isolated) return m && bb.rows.includes(m[1]) && +m[2] >= 1 && +m[2] <= bb.columns ? `h${hole}` : null;      // 洞洞板：每个孔是自己一个焊盘，和谁都不通
  if (rail && bb.rails.includes(rail[1])) return rail[1];
  if (!m || +m[2] < 1 || +m[2] > bb.columns) return null;
  const g = bb.groups.findIndex((rows: string[]) => rows.includes(m[1]));
  return g < 0 ? null : `g${g}c${m[2]}`;
}

/** 一张「x → y」的表里查值：两点之间插值。scale 是 'log' 时在对数坐标里插（电阻随光照、温度变化跨好几个数量级） */
export function lookup(points: number[][], x: number, scale: 'lin' | 'log' = 'lin'): number {
  const p = [...points].sort((a, b) => a[0] - b[0]); if (x <= p[0][0]) return p[0][1]; if (x >= p[p.length - 1][0]) return p[p.length - 1][1];
  const k = p.findIndex((q) => q[0] >= x), [x0, y0] = p[k - 1], [x1, y1] = p[k];
  const fx = scale === 'log' && x0 > 0 ? (Math.log(x) - Math.log(x0)) / (Math.log(x1) - Math.log(x0)) : (x - x0) / (x1 - x0);
  return scale === 'log' ? Math.exp(Math.log(y0) + fx * (Math.log(y1) - Math.log(y0))) : y0 + fx * (y1 - y0);
}
/** 元件现在的属性：定义里的默认值，被接线图里写的盖过 */
export const attrsOf = (def: PartDef, p: { attrs?: Record<string, any> }): Record<string, any> => ({ ...Object.fromEntries(Object.entries(def.attrs ?? {}).map(([k, v]: any) => [k, v.default])), ...(def.variants?.default ?? {}), ...(p.attrs ?? {}) });
/** 这个元件在求解器里的各个电阻现在该是多少欧（属性变了就重算一遍）：求解器元件 id → 阻值。只管阻值随属性变的那几种 */
export function ohmsNow(id: string, def: PartDef, attrs: Record<string, any>): Record<string, number> {
  const m = def.model ?? {}, num = (v: any) => (typeof v === 'string' && v[0] === '$' ? +attrs[v.slice(1)] : +v);
  if (m.kind === 'resistor' && m.ohms_by) return { [id]: lookup(m.ohms_by.points, +attrs[m.ohms_by.attr], m.ohms_by.scale ?? 'log') };
  if (m.kind === 'divider') {                                           // 三只脚：两头 A、B，中间抽头 W。pos = 0 时 W 贴着 B，1 时贴着 A
    const pos = Math.max(0, Math.min(1, m.pos_by ? lookup(m.pos_by.points, +attrs[m.pos_by.attr]) : +attrs[m.pos_attr ?? 'pos'])), total = num(m.params.ohms), min = m.min_ohms ?? 1;
    return { [id]: Math.max(min, (1 - pos) * total), [id + '#b']: Math.max(min, pos * total) };
  }
  if (m.kind === 'spdt') { const one = String(attrs[m.attr ?? 'pos']) === '1'; return { [id]: one ? SWITCH_ON : SWITCH_OFF, [id + '#2']: one ? SWITCH_OFF : SWITCH_ON }; }
  return {};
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
    if (def.breadboard) { if (/^g\d+c\d+$/.test(pin) || def.breadboard.rails.includes(pin) || (def.breadboard.isolated && /^h[a-z]\d+$/.test(pin))) return t;                    // 已经是金属片的名字
      const s = strip(def, pin); if (!s) { problems.push({ kind: 'bad-hole', part, text: `${t} 不是面包板上的孔` }); return t; } return `${part}:${s}`; }
    return t;
  };
  for (const p of diagram.parts) for (const [pin, hole] of Object.entries(p.at ?? {})) union(`${p.id}:${pin}`, canon(hole));
  for (const w of diagram.wires) { if ((w as any).broken) { canon(w.from); canon(w.to); continue; }      // 里面断了的导线：两头都插着，但是不通（外表看不出来，要用万用表量）
    union(canon(w.from), canon(w.to)); }
  // 元件内部本来就连在一起的脚：按键同一侧的两只脚、开发板上同一路电源的几根针
  for (const p of diagram.parts) {
    const def = defs[p.type]; if (!def) continue;
    for (const [a, b] of def.model?.internal ?? []) union(`${p.id}:${a}`, `${p.id}:${b}`);
    const rails = new Map<string, string>();
    for (const pin of def.pins ?? []) if (pin.power?.rail) { const first = rails.get(pin.power.rail); if (first) union(`${p.id}:${first}`, `${p.id}:${pin.id}`); else rails.set(pin.power.rail, pin.id); }
  }
  // 地：带 ground 标记的引脚所在的节点是 '0'。有开发板时只认开发板的地——电池盒的负极要和板子「共地」，得自己接一根线；
  // 只有电池没有开发板时，电池的负极当地
  const grounds = new Set<string>(), boards = diagram.parts.filter((p) => defs[p.type]?.mcu);
  for (const p of boards.length ? boards : diagram.parts) for (const pin of defs[p.type]?.pins ?? []) if (pin.ground) grounds.add(find(`${p.id}:${pin.id}`));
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
    else if (m?.kind === 'resistor') { comps.push({ id: p.id, kind: 'resistor', a: netOf(`${p.id}:${m.a}`), b: netOf(`${p.id}:${m.b}`), ohms: m.ohms_by ? ohmsNow(p.id, def, attrs)[p.id] : +param(m.params.ohms), ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'i2c') {
      const n = (k: string) => netOf(`${p.id}:${m.pins[k]}`);
      comps.push({ id: p.id, kind: 'resistor', a: n('vcc'), b: n('gnd'), ohms: m.supply?.load_ohms ?? 1000, label: text(def.name) }); owner[p.id] = { part: p.id };
      if (m.pullups) for (const line of ['scl', 'sda']) { const id = `${p.id}#pull-${line}`; comps.push({ id, kind: 'resistor', a: n('vcc'), b: n(line), ohms: m.pullups.ohms, label: `${text(def.name)} 上的上拉电阻` }); owner[id] = { part: p.id }; }
    }
    else if (m?.kind === 'load') { comps.push({ id: p.id, kind: 'resistor', a: netOf(`${p.id}:${m.a}`), b: netOf(`${p.id}:${m.b}`), ohms: +param(m.params.ohms), ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'divider') { const o = ohmsNow(p.id, def, attrs), n = (k: string) => netOf(`${p.id}:${m[k]}`);
      comps.push({ id: p.id, kind: 'resistor', a: n('a'), b: n('w'), ohms: o[p.id], label: text(def.name) }, { id: p.id + '#b', kind: 'resistor', a: n('w'), b: n('b'), ohms: o[p.id + '#b'], label: text(def.name) }); owner[p.id] = owner[p.id + '#b'] = { part: p.id }; }
    else if (m?.kind === 'spdt') { const o = ohmsNow(p.id, def, attrs), n = (k: string) => netOf(`${p.id}:${m[k]}`);
      comps.push({ id: p.id, kind: 'resistor', a: n('c'), b: n('t1'), ohms: o[p.id], label: text(def.name) }, { id: p.id + '#2', kind: 'resistor', a: n('c'), b: n('t2'), ohms: o[p.id + '#2'], label: text(def.name) }); owner[p.id] = owner[p.id + '#2'] = { part: p.id }; }
    else if (m?.kind === 'timed') {                                       // 靠精确时间工作的模块（舵机、超声波、DHT11）：电路里只是一个耗电的负载，外加数据线上的上拉；它怎么和板子说话在 sim-core 里
      const n = (k: string) => netOf(`${p.id}:${m.pins[k]}`);
      comps.push({ id: p.id, kind: 'resistor', a: n('vcc'), b: n('gnd'), ohms: m.supply.load_ohms, label: text(def.name) }); owner[p.id] = { part: p.id };
      if (m.pullup) { const id = `${p.id}#pull`; comps.push({ id, kind: 'resistor', a: n('vcc'), b: n(m.pullup.pin), ohms: m.pullup.ohms, label: `${text(def.name)} 上的上拉电阻` }); owner[id] = { part: p.id }; }
    }
    else if (m?.kind === 'capacitor') { comps.push({ id: p.id, kind: 'capacitor', a: netOf(`${p.id}:${m.a}`), b: netOf(`${p.id}:${m.b}`), farads: +param(m.params.farads), ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'npn') { comps.push({ id: p.id, kind: 'npn', c: netOf(`${p.id}:${m.c}`), b: netOf(`${p.id}:${m.b}`), e: netOf(`${p.id}:${m.e}`), beta: +param(m.params.beta), bv: m.params.bv != null ? +param(m.params.bv) : undefined, ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'motor') { comps.push({ id: p.id, kind: 'motor', a: netOf(`${p.id}:${m.a}`), b: netOf(`${p.id}:${m.b}`), ohms: +param(m.params.ohms), kv: +param(m.params.kv), j: +param(m.params.j), drag: +param(m.params.drag), friction: +param(m.params.friction ?? 0), l: +param(m.params.l ?? 0), ratings, damage: localize(def.damage), label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'rgb') {                                         // 一个壳里三颗发光芯片，共用负极：三只二极管，id 是「元件#通道」
      for (const ch of m.channels as Array<{ id: string; a: string; vf: number; n: number }>) { const id = `${p.id}#${ch.id}`; comps.push({ id, kind: 'diode', a: netOf(`${p.id}:${ch.a}`), k: netOf(`${p.id}:${m.k}`), vf: ch.vf, n: ch.n, ifRef: m.params.ifRef, rs: m.params.rs, ratings, damage: localize(def.damage), label: `${text(def.name)}的${ch.label ?? ch.id}` }); owner[id] = { part: p.id }; }
    }
    else if (m?.kind === 'relay') {                                       // 继电器模块：线圈（吸合时才耗电）、输入脚的负担、一组转换触点（平时公共端接常闭，吸合后接常开）
      const n = (k: string) => netOf(`${p.id}:${m[k]}`), low = String(attrs.trigger ?? 'high') === 'low';
      comps.push({ id: p.id, kind: 'resistor', a: n('vcc'), b: n('gnd'), ohms: m.params.idle_ohms, label: text(def.name) },
        { id: p.id + '#in', kind: 'resistor', a: n('in'), b: low ? n('vcc') : n('gnd'), ohms: m.params.in_ohms, label: `${text(def.name)}的输入脚` },
        { id: p.id + '#nc', kind: 'resistor', a: n('com'), b: n('nc'), ohms: SWITCH_ON, ratings, label: `${text(def.name)}的常闭触点` },
        { id: p.id + '#no', kind: 'resistor', a: n('com'), b: n('no'), ohms: SWITCH_OFF, ratings, label: `${text(def.name)}的常开触点` });
      for (const k of ['', '#in', '#nc', '#no']) owner[p.id + k] = { part: p.id };
    }
    else if (m?.kind === 'hbridge') {                                     // 电机驱动（H 桥）：两个输出各是一个推挽输出（接到模块电源或者地，带内阻）；往哪边接、占空比多少由 sim-core 按输入脚决定。
      // 输出的电是从模块电源来的：用 VCC–GND 之间的那只电阻把这份电流记在电源头上（阻值由 sim-core 跟着输出电流改）
      const n = (k: string) => netOf(`${p.id}:${m[k]}`), P = m.params, name = text(def.name), rout = (P.high_ohms + P.low_ohms) / 2;
      comps.push({ id: p.id, kind: 'resistor', a: n('vcc'), b: n('gnd'), ohms: P.idle_ohms, label: name },
        { id: p.id + '#ia', kind: 'resistor', a: n('ia'), b: n('gnd'), ohms: P.in_ohms, label: `${name}的输入 A` }, { id: p.id + '#ib', kind: 'resistor', a: n('ib'), b: n('gnd'), ohms: P.in_ohms, label: `${name}的输入 B` },
        { id: p.id + '#oa', kind: 'pin', node: n('oa'), gnd: n('gnd'), mode: 'in', level: 0, vhigh: 0, rout, label: `${name}的输出 A` }, { id: p.id + '#ob', kind: 'pin', node: n('ob'), gnd: n('gnd'), mode: 'in', level: 0, vhigh: 0, rout, label: `${name}的输出 B` });
      for (const k of ['', '#ia', '#ib', '#oa', '#ob']) owner[p.id + k] = { part: p.id };
    }
    else if (m?.kind === 'battery') { comps.push({ id: p.id, kind: 'vsource', a: netOf(`${p.id}:${m.pos}`), b: netOf(`${p.id}:${m.neg}`), volts: m.volts, rs: m.rs, label: text(def.name) }); owner[p.id] = { part: p.id }; }
    else if (m?.kind === 'keypad') {                                      // 矩阵键盘：16 个键只有 8 根线，每个键按下去把它所在的行线和列线接通
      (m.keys as string[][]).forEach((row, r) => row.forEach((key, c) => { const id = `${p.id}#${key}`; comps.push({ id, kind: 'resistor', a: netOf(`${p.id}:${m.rows[r]}`), b: netOf(`${p.id}:${m.cols[c]}`), ohms: SWITCH_OFF, label: `${text(def.name)}的 ${key} 键` }); owner[id] = { part: p.id }; }));
    }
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
