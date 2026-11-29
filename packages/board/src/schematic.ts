// 从接线图画出原理图：只看「谁和谁连着」，不看它们插在面包板的哪个孔。
// 画法：开发板是左边一个方框；从它的每只信号脚出发，沿着两只脚的元件（电阻、LED、按键…）一个接一个往右画成一行，
// 走到地或者电源就画上地 / 电源的符号；多只脚的模块画成方框，每只脚旁边写它接到哪（网络标号）。
// 这里只算位置和连接，怎么画成 SVG 在网页那边。
import { buildNetlist, attrsOf, type Diagram, type PartDef } from './index.ts';

export type SchShape = 'mcu' | 'resistor' | 'led' | 'diode' | 'switch' | 'cap' | 'motor' | 'battery' | 'load' | 'box';
export type SchPin = { id: string; label: string; net: string; x: number; y: number; side: 'l' | 'r' };
export type SchSym = { id: string; type: string; shape: SchShape; name: string; value: string; x: number; y: number; w: number; h: number; flip?: boolean; polar?: boolean; pins: SchPin[] };
export type SchEnd = { net: string; text: string; kind: 'gnd' | 'power' | 'label' | 'open'; x: number; y: number; side: 'l' | 'r' };
export type Schematic = { syms: SchSym[]; wires: Array<{ net: string; from: [number, number]; to: [number, number] }>; ends: SchEnd[]; names: Record<string, string>; w: number; h: number };

const text = (v: any) => (v && typeof v === 'object' ? String(Object.values(v)[0]) : String(v ?? ''));
const eng = (v: number, unit: string) => { const a = Math.abs(v); const [k, s] = a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 || a === 0 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : a >= 1e-9 ? [1e-9, 'n'] : [1e-12, 'p']; return `${+(v / k).toPrecision(3)}${s}${unit}`; };
const COLOR: Record<string, string> = { red: '红', green: '绿', yellow: '黄', blue: '蓝', white: '白' };

const whole = (d: Diagram): Diagram => ({ ...d, wires: d.wires.map((w: any) => { const { broken, ...rest } = w; return rest; }) });
export function schematic(shown: Diagram, defs: Record<string, PartDef>): Schematic {
  const diagram = whole(shown), net = buildNetlist(diagram, defs), board = diagram.parts.find((p) => defs[p.type]?.mcu), bdef = board ? defs[board.type] : null;
  const pinName = (pin: any) => String(pin.label ?? pin.id).replace(/^GND\d+$/, 'GND');
  // ── 每个网络叫什么 ──
  const names: Record<string, string> = {}, kind: Record<string, 'gnd' | 'power' | 'signal'> = {}; let auto = 0;
  const bpin = new Map<string, any>(); if (board && bdef) for (const pin of bdef.pins) bpin.set(`${board.id}:${pin.id}`, pin);
  const batPos = new Set<string>(), batNeg = new Set<string>();
  for (const p of diagram.parts) { const m = defs[p.type]?.model; if (m?.kind === 'battery') { batPos.add(net.netOf(`${p.id}:${m.pos}`)); batNeg.add(net.netOf(`${p.id}:${m.neg}`)); } }
  const nameOf = (n: string): string => {
    if (names[n]) return names[n];
    const pins = (net.nets[n] ?? []).map((t) => bpin.get(t)).filter(Boolean);
    const g = n === '0' || pins.some((q) => q.ground) || (!pins.length && batNeg.has(n)), pw = pins.find((q) => q.power);
    if (g) { kind[n] = 'gnd'; return (names[n] = 'GND'); }
    if (pw) { kind[n] = 'power'; return (names[n] = pinName(pw)); }
    if (batPos.has(n)) { kind[n] = 'power'; return (names[n] = '电池+'); }
    kind[n] = 'signal'; return (names[n] = pins.length ? pinName(pins[0]) : `N${++auto}`);
  };
  // ── 元件：两只脚的排成行，别的画方框 ──
  type Two = { p: Diagram['parts'][number]; def: PartDef; a: string; b: string; na: string; nb: string; shape: SchShape; polar: boolean };
  const twos: Two[] = [], boxes: Array<{ p: Diagram['parts'][number]; def: PartDef }> = [];
  for (const p of diagram.parts) {
    const def = defs[p.type], m = def?.model; if (!def || def.mcu || def.breadboard || !def.pins?.length || !m) continue;
    const a = m.kind === 'battery' ? m.pos : typeof m.a === 'string' && !m.w ? m.a : null, b = m.kind === 'battery' ? m.neg : !m.w ? m.b ?? m.k : null;
    if (a && typeof b === 'string' && ['resistor', 'diode', 'switch', 'capacitor', 'motor', 'load', 'battery'].includes(m.kind)) {
      const shape: SchShape = m.kind === 'diode' ? (def.variants?.color ? 'led' : 'diode') : m.kind === 'capacitor' ? 'cap' : m.kind === 'resistor' ? 'resistor' : (m.kind as SchShape);
      twos.push({ p, def, a, b, na: net.netOf(`${p.id}:${a}`), nb: net.netOf(`${p.id}:${b}`), shape, polar: m.kind === 'diode' || m.kind === 'battery' || (m.kind === 'capacitor' && a === 'POS') });
    } else boxes.push({ p, def });
  }
  const value = (t: Two): string => { const at = attrsOf(t.def, t.p) as any, m = t.def.model;
    if (t.shape === 'resistor') return m.ohms_by ? text(t.def.short ?? t.def.name) : eng(+(at.ohms ?? m.params?.ohms ?? 0), 'Ω');
    if (t.shape === 'led') return (COLOR[at.color] ?? '') + ' LED';
    if (t.shape === 'cap') { const f = +(at.farads ?? (typeof m.params?.farads === 'number' ? m.params.farads : NaN)); return Number.isFinite(f) ? eng(f, 'F') : text(t.def.short ?? t.def.name); }
    if (t.shape === 'battery') return `${m.volts}V`;
    if (t.shape === 'switch') return '';
    return text(t.def.short ?? t.def.name); };
  const syms: SchSym[] = [], wires: Schematic['wires'] = [], ends: SchEnd[] = [], placed = new Set<string>();
  const MW = Math.max(108, Math.ceil([...text(bdef?.short ?? bdef?.name ?? '')].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 11.5 : 7.2), 0)) + 14), ROW = 68, X0 = MW + 78, STEP = 104, HALF = 30, MX = 24;
  const endAt = (n: string, x: number, y: number, side: 'l' | 'r', open = false) => { const k = kind[n] ?? 'signal'; ends.push({ net: n, text: nameOf(n), kind: open ? 'open' : k === 'signal' ? 'label' : k, x, y, side }); };
  /** 这个网络上除了开发板和面包板的孔，还接着几只元件脚 */
  const loadOn = (n: string) => (net.nets[n] ?? []).filter((t) => !bpin.has(t) && !defs[diagram.parts.find((q) => q.id === t.split(':')[0])?.type ?? '']?.breadboard).length;
  /** 从网络 n、坐标 (x, y) 开始往右接一串两只脚的元件；返回接了几个 */
  const chain = (n: string, x: number, y: number): number => {
    let cur = n, cx = x, count = 0;
    for (;;) {
      const t = twos.find((q) => !placed.has(q.p.id) && (q.na === cur || q.nb === cur)); if (!t) break;
      placed.add(t.p.id); const flip = t.nb === cur && t.na !== cur, mid = cx + (count ? STEP - 2 * HALF : X0 - x) + HALF, other = flip ? t.na : t.nb;
      wires.push({ net: cur, from: [cx, y], to: [mid - HALF, y] });
      syms.push({ id: t.p.id, type: t.p.type, shape: t.shape, name: t.p.id, value: value(t), x: mid, y, w: 2 * HALF, h: 24, flip, polar: t.polar, pins: [{ id: flip ? t.b : t.a, label: '', net: cur, x: mid - HALF, y, side: 'l' }, { id: flip ? t.a : t.b, label: '', net: other, x: mid + HALF, y, side: 'r' }] });
      cx = mid + HALF; cur = other; count++; nameOf(cur);
      if (kind[cur] !== 'signal' || (net.nets[cur] ?? []).some((q) => bpin.has(q))) break;                    // 到了地、电源，或者另一只开发板的脚：这一行到此为止
    }
    if (count) { wires.push({ net: cur, from: [cx, y], to: [cx + 22, y] }); endAt(cur, cx + 22, y, 'r', kind[cur] === 'signal' && loadOn(cur) < 2 && !(net.nets[cur] ?? []).some((q) => bpin.has(q))); }
    return count;
  };
  // ── 开发板：接了东西的脚按顺序排在右边 ──
  let row = 0; const mpins: SchPin[] = [];
  if (board && bdef) {
    const seen = new Set<string>();
    for (const pin of bdef.pins) {
      const n = net.netOf(`${board.id}:${pin.id}`); nameOf(n); if (kind[n] !== 'signal' || !loadOn(n) || seen.has(n)) continue; seen.add(n);
      const y = 44 + row * ROW; mpins.push({ id: pin.id, label: pinName(pin), net: n, x: MX + MW, y, side: 'r' });
      if (!chain(n, MX + MW, y)) { wires.push({ net: n, from: [MX + MW, y], to: [MX + MW + 18, y] }); endAt(n, MX + MW + 18, y, 'r'); }
      row++;
    }
    for (const want of ['power', 'gnd'] as const) { const pin = bdef.pins.find((q: any) => { const n = net.netOf(`${board.id}:${q.id}`); nameOf(n); return kind[n] === want && loadOn(n) > 0; }); if (!pin) continue;
      const n = net.netOf(`${board.id}:${pin.id}`), y = 44 + row * ROW; mpins.push({ id: pin.id, label: pinName(pin), net: n, x: MX + MW, y, side: 'r' }); wires.push({ net: n, from: [MX + MW, y], to: [MX + MW + 18, y] }); endAt(n, MX + MW + 18, y, 'r'); row++; }
    syms.unshift({ id: board.id, type: board.type, shape: 'mcu', name: text(bdef.short ?? bdef.name), value: '', x: MX, y: 14, w: MW, h: Math.max(60, 30 + row * ROW - 12), pins: mpins });
  }
  // ── 没有从开发板的脚走到的两脚元件：各起一行，左边写它接在哪 ──
  for (const t of twos) { if (placed.has(t.p.id)) continue; nameOf(t.na); nameOf(t.nb); const start = batPos.has(t.na) || kind[t.na] === 'signal' ? t.na : kind[t.nb] === 'signal' ? t.nb : t.na;
    const y = 44 + row * ROW; nameOf(start); endAt(start, X0 - 46, y, 'l', kind[start] === 'signal' && loadOn(start) < 2 && !(net.nets[start] ?? []).some((q) => bpin.has(q))); wires.push({ net: start, from: [X0 - 46, y], to: [X0 - 30, y] }); chain(start, X0 - 30, y); row++; }
  // ── 多只脚的模块：方框，每只脚左边一截线加网络标号 ──
  let bx = X0 - 10, by = 44 + row * ROW + 6, lineH = 0, maxX = Math.max(X0 + 200, ...syms.map((s) => s.x + s.w), ...ends.map((e) => e.x + 70));
  for (const { p, def } of boxes) {
    const pins = def.pins as any[], h = 26 + pins.length * 20, w = 112; if (bx + w + 20 > Math.max(maxX, 560)) { bx = X0 - 10; by += lineH + 30; lineH = 0; }
    const sp: SchPin[] = pins.map((q, k) => { const n = net.netOf(`${p.id}:${q.id}`), y = by + 30 + k * 20; nameOf(n); wires.push({ net: n, from: [bx - 16, y], to: [bx, y] }); endAt(n, bx - 16, y, 'l', kind[n] === 'signal' && loadOn(n) < 2 && !(net.nets[n] ?? []).some((t) => bpin.has(t))); return { id: q.id, label: q.id, net: n, x: bx, y, side: 'l' as const }; });
    syms.push({ id: p.id, type: p.type, shape: 'box', name: p.id, value: text(def.short ?? def.name), x: bx, y: by, w, h, pins: sp }); bx += w + 96; lineH = Math.max(lineH, h);
  }
  const w = Math.max(...syms.map((s) => s.x + s.w + 20), ...ends.map((e) => e.x + 76), 320), h = Math.max(...syms.map((s) => s.y + s.h + 30), ...ends.map((e) => e.y + 40), 120);
  return { syms, wires, ends, names, w, h };
}

export type WiringDiff = { ok: boolean; items: string[] };
/** 桌上现在的接法和目标接法差在哪。只比谁和谁连在一起：插在哪个孔、用了几根线、走不走电源轨都不管；电阻、按键、瓷片电容两头对调不算错 */
export function compareWiring(now: Diagram, target: Diagram, defs: Record<string, PartDef>): WiringDiff {
  const groups = (d: Diagram) => {
    const net = buildNetlist(whole(d), defs), out: string[][] = [];
    for (const terms of Object.values(net.nets)) {
      const keys: string[] = [];
      for (const t of terms) { const [id, pin] = t.split(':'), p = d.parts.find((q) => q.id === id), def = p && defs[p.type]; if (!p || !def || def.breadboard) continue; const q = (def.pins ?? []).find((x: any) => x.id === pin); if (!q) continue;
        if (def.mcu) { const k = q.ground ? 'GND' : q.power ? String(q.label ?? q.id) : `${id}:${pin}`; if (!(q.ground || q.power) || !keys.includes(k)) keys.push(k); continue; }
        const m = def.model, same = m && (m.kind === 'resistor' || m.kind === 'switch' || (m.kind === 'capacitor' && m.a !== 'POS')); keys.push(same ? `${id}:*` : `${id}:${pin}`); }
      if (keys.length > 1) out.push(keys.sort());
    }
    return out;
  };
  const board = target.parts.find((p) => defs[p.type]?.mcu), bdef = board && defs[board.type];
  const one = (k: string) => { if (k === 'GND') return '地（GND）'; const [id, pin] = k.split(':'); if (pin == null) return k; if (board && id === board.id) return String(bdef!.pins.find((q: any) => q.id === pin)?.label ?? pin); return pin === '*' ? `${id} 的一头` : `${id} 的 ${pin} 脚`; };
  const say = (keys: string[]) => { const n = new Map<string, number>(); for (const k of keys) n.set(k, (n.get(k) ?? 0) + 1); return [...n].map(([k, c]) => (k.endsWith(':*') && c >= (defs[target.parts.find((p) => p.id === k.split(':')[0])?.type ?? '']?.pins?.length ?? 2) ? `${k.split(':')[0]} 的两头` : one(k))).join('、'); };
  const minus = (a: string[], b: string[]) => { const left = [...b]; return a.filter((k) => { const i = left.indexOf(k); if (i < 0) return true; left.splice(i, 1); return false; }); };
  const items: string[] = [], have = groups(now), want = groups(target);
  for (const p of target.parts) if (!defs[p.type]?.breadboard && !now.parts.some((q) => q.id === p.id)) items.push(`桌上没有 ${p.id} 这个元件`);
  const pinsOf = (k: string) => defs[target.parts.find((p) => p.id === k.split(':')[0])?.type ?? '']?.pins?.length ?? 2;
  const shorted = (N: string[]) => [...new Set(N.filter((k) => k.endsWith(':*')))].filter((k) => N.filter((x) => x === k).length >= pinsOf(k));
  const okShort = new Set(want.flatMap(shorted));
  for (const N of have) for (const k of shorted(N)) if (!okShort.has(k)) items.push(`桌上 ${k.split(':')[0]} 的两头被直接连在了一起（它被短路了，等于不存在），图上不是这样`);
  for (const T of want) {
    let best: string[] = [], hit = 0; for (const N of have) { const n = T.length - minus(T, N).length; if (n > hit) { hit = n; best = N; } }
    const anchor = hit ? T.filter((k) => best.includes(k)) : [], missing = hit ? minus(T, best) : T, extra = (hit > 1 || (hit === 1 && T.length === 1)) && !shorted(best).some((k) => !okShort.has(k)) ? minus(best, T) : [];
    if (hit < 2 && T.length > 1) items.push(`图上 ${say(T)} 是连在一起的，桌上还没有连起来`);
    else { if (missing.length) items.push(`图上 ${say(T)} 是连在一起的，桌上 ${say(missing)} 还没接上`); if (extra.length) items.push(`桌上 ${say(extra)} 也和 ${say(anchor)} 连在了一起，图上没有这条线`); }
  }
  return { ok: items.length === 0, items };
}
