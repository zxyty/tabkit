// 外形模板：人手工做好的几种常见外形（带排针的小电路板、圆壳、圆片、小珠子、TO-92、卧式管、小风扇），
// 自做元件只挑一种、填尺寸颜色和丝印，页面照着画（apps/web/src/models/templates.ts）。这里只校验数据，没有任何代码进来。
export const TEMPLATES = ['board', 'can', 'disc', 'bead', 'to92', 'axial', 'fan'] as const;
export const BOARD_ITEMS = ['chip', 'trimpot', 'led', 'r', 'c', 'can', 'dome', 'ldr', 'mic', 'block', 'terminal', 'led5'] as const;
export const TEMPLATE_LIMITS = { items: 14, board: 40, probe: 45 };
const COLOR = /^#[0-9a-fA-F]{6}$/, P = 2.54;

type Tools = { num: (v: unknown, lo: number, hi: number, what: string, dflt?: number) => number; bad: (m: string) => void; clean: (s: unknown, max: number) => string };
const isObj = (x: any): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);

/** 校验 visual.template。pins 是已经查过的引脚（要用它们占的列数判断放不放得下）。不合格的往 bad 里报，返回清洗过的模板 */
export function checkTemplate(raw: unknown, pins: Array<{ id: string; col: number }>, { num, bad, clean }: Tools): Record<string, any> | null {
  if (!isObj(raw) || !TEMPLATES.includes(raw.type)) { bad(`visual.template.type 只能是 ${TEMPLATES.join(' / ')}`); return null; }
  const W = 'visual.template', span = pins.length ? Math.max(...pins.map((p) => p.col)) * P : 0;
  const color = (v: unknown, what: string, dflt: string) => (v === undefined ? dflt : typeof v === 'string' && COLOR.test(v) ? v : (bad(`${what} 要是 #rrggbb`), dflt));
  const pick = <T extends string>(v: unknown, list: readonly T[], what: string, dflt: T): T => (v === undefined ? dflt : list.includes(v as T) ? (v as T) : (bad(`${what} 只能是 ${list.join(' / ')}`), dflt));
  const two = () => { if (pins.length !== 2) bad(`${W}.type = ${raw.type} 只适合两只脚的元件；多只脚的模块用 board`); };

  if (raw.type === 'board') {
    const size = Array.isArray(raw.size) && raw.size.length === 2 ? [num(raw.size[0], 6, TEMPLATE_LIMITS.board, `${W}.size[0]（板宽）`), num(raw.size[1], 6, TEMPLATE_LIMITS.board, `${W}.size[1]（板深）`)] : (bad(`${W}.size 要是 [宽, 深]`), [12, 12]);
    if (size[0] < span + 2) bad(`${W}.size[0]（板宽 ${size[0]}mm）放不下这排引脚：引脚占 ${span.toFixed(1)}mm，板宽至少 ${(span + 2.5).toFixed(1)}mm`);
    const out: Record<string, any> = { type: 'board', size, color: color(raw.color, `${W}.color`, '#1d3f8f'), label: clean(raw.label, 14), holes: raw.holes === true, on: [] };
    if (raw.probe !== undefined) out.probe = num(raw.probe, 8, TEMPLATE_LIMITS.probe, `${W}.probe（探针长）`);
    const items = Array.isArray(raw.on) ? raw.on : [];
    if (items.length > TEMPLATE_LIMITS.items) bad(`${W}.on 最多 ${TEMPLATE_LIMITS.items} 样东西`);
    for (const [i, q] of items.slice(0, TEMPLATE_LIMITS.items).entries()) {
      const what = `${W}.on[${i}]`;
      if (!isObj(q) || !BOARD_ITEMS.includes(q.kind)) { bad(`${what}.kind 只能是 ${BOARD_ITEMS.join(' / ')}`); continue; }
      const at = Array.isArray(q.at) && q.at.length === 2 ? [num(q.at[0], -size[0] / 2, size[0] / 2, `${what}.at[0]（x，要在板子上：±${size[0] / 2}）`), num(q.at[1], 1.5, size[1] + 12, `${what}.at[1]（z，从排针这一排往前量，至少 1.5 才不压着排针）`)] : (bad(`${what}.at 要是 [x, z]`), [0, 5]);
      const o: Record<string, any> = { kind: q.kind, at };
      if (q.kind === 'chip') { o.size = Array.isArray(q.size) && q.size.length === 2 ? [num(q.size[0], 1.5, 20, `${what}.size[0]`), num(q.size[1], 1.5, 20, `${what}.size[1]`)] : [5, 4]; o.mark = clean(q.mark, 10); }
      else if (q.kind === 'led') { o.color = color(q.color, `${what}.color`, '#ff3b30'); o.lights = pick(q.lights, ['never', 'power', 'on', 'high', 'low'] as const, `${what}.lights`, 'never'); }
      else if (q.kind === 'r' || q.kind === 'c') { o.mark = clean(q.mark, 4); o.along = q.along === 'z' ? 'z' : 'x'; }
      else if (q.kind === 'can') { o.r = num(q.r, 1.5, 12, `${what}.r`); o.h = num(q.h, 1, 25, `${what}.h`); o.top = pick(q.top, ['flat', 'window', 'mesh'] as const, `${what}.top`, 'flat'); o.color = color(q.color, `${what}.color`, '#c9ccd2'); o.metal = q.metal !== false; }
      else if (q.kind === 'dome') { o.r = num(q.r, 2, 13, `${what}.r`); o.h = num(q.h, 2, 20, `${what}.h`, o.r * 1.3); }
      else if (q.kind === 'mic') { o.r = num(q.r, 2, 6, `${what}.r`, 3); }
      else if (q.kind === 'block') { o.size = Array.isArray(q.size) && q.size.length === 3 ? q.size.map((n: unknown, k: number) => num(n, 0.5, 30, `${what}.size[${k}]`)) : (bad(`${what}.size 要是 [宽, 高, 深]`), [5, 5, 5]); o.color = color(q.color, `${what}.color`, '#1b1b1f'); o.label = clean(q.label, 14); }
      else if (q.kind === 'terminal') { o.ways = num(q.ways, 2, 4, `${what}.ways（几位）`, 2); if (!Number.isInteger(o.ways)) bad(`${what}.ways 要是整数`); o.color = color(q.color, `${what}.color`, '#2a62c4'); }
      else if (q.kind === 'led5') { o.color = color(q.color, `${what}.color`, '#e8eef2'); o.dark = q.dark === true; }
      out.on.push(o);
    }
    return out;
  }
  if (raw.type === 'can') {
    two(); const r = num(raw.r, 1.5, 15, `${W}.r`);
    return { type: 'can', r, h: num(raw.h, 1.5, 28, `${W}.h`), color: color(raw.color, `${W}.color`, '#151517'), metal: raw.metal === true, top: pick(raw.top, ['flat', 'hole', 'mesh'] as const, `${W}.top`, 'flat'), label: clean(raw.label, 12), plus: raw.plus === true, lights: raw.lights === true };
  }
  if (raw.type === 'disc') { two(); return { type: 'disc', r: num(raw.r, 1.2, 10, `${W}.r`), t: num(raw.t, 0.5, 6, `${W}.t（厚）`), color: color(raw.color, `${W}.color`, '#ded5c0'), face: pick(raw.face, ['plain', 'track'] as const, `${W}.face`, 'plain'), stand: raw.stand === 'edge' ? 'edge' : 'flat' }; }
  if (raw.type === 'bead') { two(); return { type: 'bead', r: num(raw.r, 0.6, 5, `${W}.r`), len: num(raw.len, 1.5, 12, `${W}.len`), color: color(raw.color, `${W}.color`, '#18181b'), glossy: raw.glossy !== false }; }
  if (raw.type === 'to92') {
    if (pins.length < 2 || pins.length > 3) bad(`${W}.type = to92 是两只或三只脚的小黑壳`);
    if (span > 2 * P + 0.01) bad(`${W}.type = to92 的脚要挨着（col 0、1、2）`);
    return { type: 'to92', mark: clean(raw.mark, 14) };
  }
  if (raw.type === 'axial') {
    two(); const len = num(raw.len, 3, 30, `${W}.len`);
    if (span < len + 2.4) bad(`${W}.type = axial 是横着架在两只脚之间的：管身长 ${len}mm，两只脚至少要隔 ${Math.ceil((len + 2.5) / P)} 列（现在隔 ${Math.round(span / P)} 列）`);
    return { type: 'axial', len, r: num(raw.r, 0.6, 5, `${W}.r`), body: pick(raw.body, ['glass', 'plastic', 'ceramic'] as const, `${W}.body`, 'plastic'), color: color(raw.color, `${W}.color`, '#1b1b1f'), band: raw.band === undefined ? '' : color(raw.band, `${W}.band`, '#c9ccd2'), reeds: raw.reeds === true, ...(raw.polar === true ? { polar: true } : {}), ...(raw.mark ? { mark: clean(raw.mark, 8) } : {}) };
  }
  two(); return { type: 'fan', size: num(raw.size, 20, 40, `${W}.size（边长）`), color: color(raw.color, `${W}.color`, '#17171a'), label: clean(raw.label, 12) };
}
