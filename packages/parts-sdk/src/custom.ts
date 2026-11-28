// 用户和 AI 自己做的元件。进来的是一份「元件说明书」（纯数据），这里校验它，再变成和内置元件一样的元件定义。
// 说明书里没有任何代码：电气行为只能从几种已经实现、测过的行为里挑一种；外形只能用方块、圆柱、半球这些基本形状拼。
// 外面进来的东西（模型的回答、导入的工程文件）都当成不可信的数据：类型、范围、数量一条条查，不认识的字段丢掉。
import type { PartDef } from '../../board/src/index.ts';
import { checkTemplate, TEMPLATES, BOARD_ITEMS } from './templates.ts';
export { TEMPLATES, BOARD_ITEMS };

export const BEHAVIOURS = ['load', 'resistor', 'sensor', 'switch', 'button'] as const;
export type Behaviour = (typeof BEHAVIOURS)[number];
export const PRIMITIVES = ['box', 'cylinder', 'dome', 'sphere', 'text'] as const;
export const LIMITS = { pins: 8, cols: 12, primitives: 40, points: 16, size: 40, height: 30 };

const isObj = (x: any): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, max);
const COLOR = /^#[0-9a-fA-F]{6}$/;

/** 这个元件在现实里有没有：只有人能填。unverified 没核实；available 有现成货（要写型号）；diy 要用别的零件拼（要写清单）；sim 只存在于仿真里 */
export const REAL = ['unverified', 'available', 'diy', 'sim'] as const;
export type Real = { status: (typeof REAL)[number]; model: string; link: string; bom: string };
export function checkReal(x: any): Real {
  const status = REAL.includes(x?.status) ? x.status : 'unverified', model = clean(x?.model, 60), bom = clean(x?.bom, 400);
  const link = typeof x?.link === 'string' && /^https?:\/\/[^\s<>"'`\\]{4,300}$/.test(x.link) ? x.link : '';
  if ((status === 'available' && !model) || (status === 'diy' && !bom)) return { status: 'unverified', model, link, bom };
  return { status, model, link, bom };
}
export type Checked = { ok: true; def: PartDef } | { ok: false; errors: string[] };


export function checkSpec(input: unknown, id: string, origin: { prompt?: string; model?: string; real?: unknown } = {}): Checked {
  const errors: string[] = [], bad = (m: string) => { errors.push(m); };
  if (!isObj(input)) return { ok: false, errors: ['说明书要是一个 JSON 对象'] };
  const s = input as Record<string, any>;
  const num = (v: unknown, lo: number, hi: number, what: string, dflt?: number): number => {
    if (v === undefined && dflt !== undefined) return dflt;
    const n = typeof v === 'number' ? v : NaN; if (!Number.isFinite(n) || n < lo || n > hi) { bad(`${what} 要是 ${lo} 到 ${hi} 之间的数字，现在是 ${JSON.stringify(v)}`); return dflt ?? lo; } return n;
  };
  const name = clean(s.name, 30), summary = clean(s.summary, 80), docs = clean(s.docs, 700);
  if (!name) bad('name 不能空'); if (!docs) bad('docs 不能空：用零基础能懂的话说清它是干什么的、怎么接');

  // 引脚
  const pins: Array<{ id: string; name: string; col: number }> = [];
  if (!Array.isArray(s.pins) || s.pins.length < 2 || s.pins.length > LIMITS.pins) bad(`pins 要有 2 到 ${LIMITS.pins} 只脚`);
  else for (const p of s.pins) {
    const pid = typeof p?.id === 'string' && /^[A-Za-z0-9+]{1,6}$/.test(p.id) ? p.id : null;
    if (!pid) { bad(`引脚的 id 只能是 1–6 个字母数字：${JSON.stringify(p?.id)}`); continue; }
    const col = num(p.col, 0, LIMITS.cols - 1, `引脚 ${pid} 的 col`);
    if (!Number.isInteger(col)) bad(`引脚 ${pid} 的 col 要是整数`);
    if (pins.some((q) => q.id === pid)) bad(`引脚 id 重复：${pid}`);
    if (pins.some((q) => q.col === col)) bad(`两只脚在同一列（col ${col}）：同一列在面包板里是连通的，每只脚要占不同的列`);
    pins.push({ id: pid, name: clean(p.name, 60) || pid, col });
  }
  if (pins.length && !pins.some((p) => p.col === 0)) bad('要有一只脚的 col 是 0（最左边那只）');
  const pin = (v: unknown, what: string) => { if (typeof v !== 'string' || !pins.some((p) => p.id === v)) bad(`${what} 要是 pins 里某只脚的 id，现在是 ${JSON.stringify(v)}`); return String(v); };
  const distinct = (list: string[]) => { if (new Set(list).size !== list.length) bad(`行为里用到的几只脚不能是同一只：${list.join(', ')}`); };

  // 能调的量（旋钮、环境）
  type Control = { attr: string; label: string; kind: 'range' | 'choice'; min?: number; max?: number; step?: number; unit?: string; options?: Array<[number, string]> };
  const control = (c: any): { control: Control; dflt: number } | null => {
    if (!isObj(c)) { bad('behaviour.control 要说明能调的是什么量'); return null; }
    const attr = typeof c.key === 'string' && /^[a-z][a-z0-9_]{0,15}$/.test(c.key) ? c.key : (bad('control.key 要是小写字母开头的英文短名'), 'value'), label = clean(c.label, 16) || attr;
    if (Array.isArray(c.options)) {
      const options = c.options.slice(0, 6).map((o: any) => [Number(o?.[0]), clean(o?.[1], 20)] as [number, string]);
      if (options.length < 2 || options.some(([v, t]: [number, string]) => !Number.isFinite(v) || !t)) bad('control.options 要是至少两项 [数值, 名字]');
      const dflt = num(c.default, -1e9, 1e9, 'control.default', options[0]?.[0] ?? 0); return { control: { attr, label, kind: 'choice', options }, dflt };
    }
    const min = num(c.min, -1e6, 1e6, 'control.min'), max = num(c.max, -1e6, 1e6, 'control.max'); if (!(max > min)) bad('control.max 要比 control.min 大');
    return { control: { attr, label, kind: 'range', min, max, step: num(c.step, 0.001, 1e5, 'control.step', Math.max(0.001, (max - min) / 100)), unit: clean(c.unit, 8) }, dflt: num(c.default, min, max, 'control.default', min) };
  };
  const table = (raw: unknown, lo: number, hi: number, what: string): number[][] => {
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > LIMITS.points) { bad(`${what} 要是 2 到 ${LIMITS.points} 个 [x, y] 点`); return [[0, lo], [1, hi]]; }
    const pts = raw.map((q: any) => [num(q?.[0], -1e6, 1e6, `${what} 的 x`), num(q?.[1], lo, hi, `${what} 的 y`)]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < pts.length; i++) if (pts[i][0] === pts[i - 1][0]) bad(`${what} 里有两个点的 x 相同（${pts[i][0]}）`);
    return pts;
  };

  const b = isObj(s.behaviour) ? s.behaviour : (bad('缺 behaviour'), {} as Record<string, any>), kind = b.kind as Behaviour;
  let model: any = null, attrs: Record<string, any> = {}, controls: Control[] = [];
  if (!BEHAVIOURS.includes(kind)) bad(`behaviour.kind 只能是 ${BEHAVIOURS.join(' / ')}。做不了的元件（需要时序、通信协议、电容、电感、三极管放大、电机运动……）不要硬凑，直接说做不了`);
  else if (kind === 'load') {
    const a = pin(b.a, 'behaviour.a'), k = pin(b.b, 'behaviour.b'); distinct([a, k]);
    model = { kind: 'load', a, b: k, params: { ohms: num(b.ohms, 5, 1e7, 'behaviour.ohms（工作电压除以工作电流）') } };
    if (b.on_volts !== undefined) model.active = { volts: num(b.on_volts, 0.3, 30, 'behaviour.on_volts'), says: { 'zh-CN': clean(b.says, 8) || '在工作' } };
  } else if (kind === 'resistor') {
    const a = pin(b.a, 'behaviour.a'), k = pin(b.b, 'behaviour.b'); distinct([a, k]);
    const c = control(b.control), points = table(b.points, 1, 1e9, 'behaviour.points（[调的量, 阻值欧姆]）');
    if (c) { controls = [c.control]; attrs = { [c.control.attr]: { default: c.dflt } }; model = { kind: 'resistor', a, b: k, ohms_by: { attr: c.control.attr, scale: points.every((q) => q[0] > 0) && b.scale === 'log' ? 'log' : 'lin', points } }; }
  } else if (kind === 'sensor') {
    const vcc = pin(b.vcc, 'behaviour.vcc'), out = pin(b.out, 'behaviour.out'), gnd = pin(b.gnd, 'behaviour.gnd'); distinct([vcc, out, gnd]);
    const c = control(b.control), points = table(b.points, 0, 1, 'behaviour.points（[调的量, 输出占电源电压的比例 0–1]）');
    if (c) { controls = [c.control]; attrs = { [c.control.attr]: { default: c.dflt } }; model = { kind: 'divider', a: vcc, w: out, b: gnd, params: { ohms: num(b.total_ohms, 1000, 1e7, 'behaviour.total_ohms', 100000) }, min_ohms: 1000, pos_by: { attr: c.control.attr, points } }; }
  } else if (kind === 'switch') {
    const c = pin(b.common, 'behaviour.common'), t1 = pin(b.left, 'behaviour.left'), t2 = pin(b.right, 'behaviour.right'); distinct([c, t1, t2]);
    attrs = { pos: { default: 1 } }; controls = [{ attr: 'pos', label: '拨到', kind: 'choice', options: [[1, `接通 ${c}–${t1}`], [2, `接通 ${c}–${t2}`]] }]; model = { kind: 'spdt', c, t1, t2, attr: 'pos' };
  } else if (kind === 'button') {
    const a = pin(b.a, 'behaviour.a'), k = pin(b.b, 'behaviour.b'); distinct([a, k]);
    attrs = { pressed: { default: false } }; model = { kind: 'switch', a, b: k };
  }

  // 外形：基本形状拼出来。坐标：x 沿着一排引脚（0 在引脚正中间），y 从面包板顶面往上，z 朝着看的人；单位毫米
  const v = isObj(s.visual) ? s.visual : {}, shapes: any[] = [];
  const list = Array.isArray(v.shapes) ? v.shapes : [];
  const template = v.template === undefined ? null : checkTemplate(v.template, pins, { num, bad, clean });
  if (!list.length && v.template === undefined) bad('visual 里要有 template（优先）或者至少一个 shapes'); if (list.length > LIMITS.primitives) bad(`visual.shapes 最多 ${LIMITS.primitives} 个`);
  for (const [i, q] of list.slice(0, LIMITS.primitives).entries()) {
    const what = `visual.shapes[${i}]`;
    if (!isObj(q) || !PRIMITIVES.includes(q.type as any)) { bad(`${what}.type 只能是 ${PRIMITIVES.join(' / ')}`); continue; }
    const at = Array.isArray(q.at) && q.at.length === 3 ? [num(q.at[0], -LIMITS.size, LIMITS.size, `${what}.at x`), num(q.at[1], 0, LIMITS.height, `${what}.at y`), num(q.at[2], -LIMITS.size, LIMITS.size, `${what}.at z`)] : (bad(`${what}.at 要是 [x, y, z]`), [0, 0, 0]);
    const color = typeof q.color === 'string' && COLOR.test(q.color) ? q.color : (bad(`${what}.color 要是 #rrggbb`), '#888888');
    const o: any = { type: q.type, at, color, metal: q.metal === true, glossy: q.glossy === true, lights: q.lights === true };
    if (q.type === 'box') o.size = Array.isArray(q.size) && q.size.length === 3 ? q.size.map((n: unknown, k: number) => num(n, 0.05, LIMITS.size, `${what}.size[${k}]`)) : (bad(`${what}.size 要是 [宽, 高, 深]`), [1, 1, 1]);
    else if (q.type === 'text') { o.text = clean(q.text, 16); if (!o.text) bad(`${what}.text 不能空`); o.height = num(q.height, 0.5, 8, `${what}.height（字高）`, 1.5); }
    else { o.r = num(q.r, 0.05, LIMITS.size / 2, `${what}.r`); if (q.type === 'cylinder') { o.h = num(q.h, 0.05, LIMITS.height, `${what}.h`); o.axis = q.axis === 'x' || q.axis === 'z' ? q.axis : 'y'; } }
    shapes.push(o);
  }
  const legTop = num(v.leg_top, 0.3, 12, 'visual.leg_top（引脚从多高伸下来插进孔里）', 2.5);
  if (errors.length) return { ok: false, errors: [...new Set(errors)].slice(0, 20) };

  const def: PartDef = {
    id, name: { 'zh-CN': name }, short: { 'zh-CN': name.slice(0, 10) }, category: 'custom', shape: 'custom',
    pins: pins.map((p) => ({ id: p.id, name: { 'zh-CN': p.name }, col: p.col })), attrs, controls, model,
    docs: { 'zh-CN': docs }, summary: { 'zh-CN': summary },
    limits: { 'zh-CN': '这个元件是 AI 做的：参数没有经过人工核对，用之前对照它的数据手册看一遍。它只按选定的这一种电气行为仿真，不会损坏，响应是立刻的。' },
    visual: { leg_top: legTop, shapes, ...(template ? { template } : {}) },
    ai: { prompt: clean(origin.prompt, 600), model: clean(origin.model, 40), behaviour: kind, search: clean(s.search, 40), real: checkReal(origin.real), uncertain: (Array.isArray(s.uncertain) ? s.uncertain : []).slice(0, 8).map((x: unknown) => clean(x, 120)).filter(Boolean), spec: s },
    license: 'user',
  };
  return { ok: true, def };
}
