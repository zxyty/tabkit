import { ohmsNow, attrsOf } from '../../board/src/index.ts';
// 任务：跑情景、检查承诺、整理证据链、应用改动。
// 承诺 = 这个电路 / 系统该做到的事；情景 = 拿什么去考验它；证据链 = 没做到时从源头到后果的每一环。
import { Sim, type SimEvent, type Firmware } from '../../sim-core/src/index.ts';
export type { Firmware };
import { fmt } from '../../circuit/src/index.ts';
import type { Diagram, PartDef } from '../../board/src/index.ts';

const text = (x: any) => (x && typeof x === 'object' ? x['zh-CN'] ?? Object.values(x)[0] : x);
export type Check = { promise: string; pass: boolean; detail: string; [k: string]: any };
export type Step = { t: number; lane: string; kind: 'trigger' | 'path' | 'reading' | 'broken' | 'end' | 'note'; text: string; data?: string; file?: string; line?: number; broken?: boolean; end?: boolean; part?: string };
export type Chain = { promise: string; steps: Step[] };
export type Run = { pass: boolean; checks: Check[]; events: SimEvent[]; chains: Chain[]; seconds: number; lights: Record<string, Array<[number, number]>>; state: Record<string, string>; preflight: ReturnType<Sim['circuit']['preflight']>; serial: Array<{ t: number; text: string; error: boolean }>; bootSeconds: number };

export type Op =
  | { op: 'move_wire'; wire: string; end: 'from' | 'to'; to: string }
  | { op: 'add_part'; part: Diagram['parts'][number] }
  | { op: 'remove_part'; id: string }
  | { op: 'move_part'; id: string; at: Record<string, string> }
  | { op: 'add_wire'; wire: Diagram['wires'][number] }
  | { op: 'remove_wire'; id: string }
  | { op: 'set_attr'; id: string; attr: string; value: any };

/** 把改动应用到接线图上，返回新的接线图（不改原来的） */
export function applyOps(diagram: Diagram, ops: Op[]): Diagram {
  const d: Diagram = JSON.parse(JSON.stringify(diagram));
  for (const o of ops) {
    if (o.op === 'move_wire') { const w = d.wires.find((x) => x.id === o.wire); if (!w) throw new Error(`没有导线 ${o.wire}`); w[o.end] = o.to; }
    else if (o.op === 'add_part') { if (d.parts.some((p) => p.id === o.part.id)) throw new Error(`已经有元件 ${o.part.id}`); d.parts.push(o.part); }
    else if (o.op === 'move_part') { const p = d.parts.find((x) => x.id === o.id); if (!p) throw new Error(`没有元件 ${o.id}`); p.at = { ...o.at }; }
    else if (o.op === 'remove_part') d.parts = d.parts.filter((p) => p.id !== o.id);
    else if (o.op === 'add_wire') { if (d.wires.some((w) => w.id === o.wire.id)) throw new Error(`已经有导线 ${o.wire.id}`); d.wires.push(o.wire); }
    else if (o.op === 'remove_wire') d.wires = d.wires.filter((w) => w.id !== o.id);
    else if (o.op === 'set_attr') { const p = d.parts.find((x) => x.id === o.id); if (!p) throw new Error(`没有元件 ${o.id}`); (p.attrs ??= {})[o.attr] = o.value; }
  }
  return d;
}

/** 学生自己放的元件，名字是按放的先后起的（led1、led2…）。拿掉重放以后名字可能和课程里写的对不上：
 *  同一种名字（led、sw、pot…）按编号从小到大一一对应过去。板上的个数不够就不动，让检查如实说「板上没有」。
 *  情景里写了 roles 的（比如 led3 是红色的那颗）：先按「哪种元件、什么参数」找，再按编号对应 */
function remapIds(scenario: any, diagram: Diagram, defs: Record<string, PartDef>): any {
  const have = new Set(diagram.parts.map((p) => p.id)), split = (id: string) => /^([a-z]+)(\d+)$/.exec(id), num = (id: string) => +(split(id)?.[2] ?? 0);
  const refs = new Set<string>(), note = (v: any) => { if (typeof v === 'string' && split(v)) refs.add(v); };
  for (const st of scenario.steps ?? []) { note(st.press); note(st.set); note(st.toward); }
  for (const x of scenario.expect ?? []) { note(x.active); note(x.light); note(x.dims?.light); note(x.rising?.light); note(x.each_press); note(x.quiet_except); note(x.beeps?.id); note(x.quiet?.id); note(x.servo_at?.id); note(x.reads?.part); note(x.speeds?.motor); note(x.spike_max?.id); note(x.current_max?.id); note(x.amps_at?.light); }
  const roles = (scenario.roles ?? {}) as Record<string, { type: string; attrs?: Record<string, any> }>, map = new Map<string, string>();
  const fits = (p: Diagram['parts'][number], r: { type: string; attrs?: Record<string, any> }) => p.type === r.type && Object.entries(r.attrs ?? {}).every(([k, v]) => attrsOf(defs[p.type], p)[k] === v);
  // 有角色的：同一种角色的名字，对应到板上同样的元件
  for (const sig of new Set(Object.values(roles).map((r) => JSON.stringify(r)))) {
    const want = Object.keys(roles).filter((id) => JSON.stringify(roles[id]) === sig).sort((a, b) => num(a) - num(b)), got = diagram.parts.filter((p) => fits(p, JSON.parse(sig))).map((p) => p.id).sort((a, b) => num(a) - num(b));
    want.forEach((w, i) => map.set(w, got[i] ?? '?' + w));
  }
  const rest = [...refs].filter((r) => !roles[r]);
  if (!rest.every((r) => have.has(r))) for (const prefix of new Set(rest.map((r) => split(r)![1]))) {
    const want = rest.filter((r) => split(r)![1] === prefix).sort((a, b) => num(a) - num(b)), got = diagram.parts.map((p) => p.id).filter((id) => split(id)?.[1] === prefix).sort((a, b) => num(a) - num(b));
    if (got.length >= want.length) want.forEach((w, i) => map.set(w, got[i]));
  }
  if (![...map].some(([a, b]) => a !== b)) return scenario;
  const m = (v: any) => (typeof v === 'string' && map.has(v) ? map.get(v) : v);
  return { ...scenario,
    steps: (scenario.steps ?? []).map((st: any) => ({ ...st, ...(st.press ? { press: m(st.press) } : {}), ...(st.set ? { set: m(st.set) } : {}), ...(st.toward ? { toward: m(st.toward) } : {}) })),
    expect: (scenario.expect ?? []).map((x: any) => ({ ...x, ...(x.active ? { active: m(x.active) } : {}), ...(x.light ? { light: m(x.light) } : {}), ...(x.each_press ? { each_press: m(x.each_press) } : {}), ...(x.quiet_except ? { quiet_except: m(x.quiet_except) } : {}), ...(x.dims ? { dims: { ...x.dims, light: m(x.dims.light) } } : {}), ...(x.rising ? { rising: { ...x.rising, light: m(x.rising.light) } } : {}),
      ...(x.beeps ? { beeps: { ...x.beeps, id: m(x.beeps.id) } } : {}), ...(x.quiet ? { quiet: { ...x.quiet, id: m(x.quiet.id) } } : {}), ...(x.servo_at ? { servo_at: { ...x.servo_at, id: m(x.servo_at.id) } } : {}), ...(x.reads ? { reads: { ...x.reads, part: m(x.reads.part) } } : {}),
      ...(x.speeds ? { speeds: { ...x.speeds, motor: m(x.speeds.motor) } } : {}), ...(x.spike_max ? { spike_max: { ...x.spike_max, id: m(x.spike_max.id) } } : {}), ...(x.current_max ? { current_max: { ...x.current_max, id: m(x.current_max.id) } } : {}), ...(x.amps_at ? { amps_at: { ...x.amps_at, light: m(x.amps_at.light) } } : {}) })) };
}

export function runScenario({ lesson, scenario: scenario0, diagram: given, defs, firmware }: { lesson: any; scenario: any; diagram: Diagram; defs: Record<string, PartDef>; firmware?: Firmware }): Run {
  const scenario = remapIds(scenario0, given, defs);
  // 通电中途会改元件的属性（旋钮、光照……），改的是这一次通电自己的副本：传进来的接线图不动，下一次通电还从同样的起点开始
  const diagram: Diagram = JSON.parse(JSON.stringify(given));
  const sim = new Sim({ diagram, defs, firmware });
  // scenario.real = { bounce, noise, supply }：打开哪几样「实物才有的脾气」
  if (scenario.real) sim.real = { ...scenario.real };
  const preflight = sim.circuit.preflight();
  // 情景里写的「拨到通的那边」「拧到电阻最小」：开关、电位器用的是哪两只脚由学生自己接，这里看了接线再定是哪个位置
  const touched = (pid: string, pin: string) => { const n = sim.net.netOf(`${pid}:${pin}`); return (sim.net.comps as any[]).some((c) => c.id !== pid && !String(c.id).startsWith(pid + '#') && Object.entries(c).some(([k, v]) => k !== 'id' && k !== 'kind' && k !== 'label' && v === n)); };
  /** 不穿过这个元件、也不经过地线，从一个节点能不能走到另一个节点 */
  const reaches = (from: string, to: string, skip: string) => {
    const nodes = (c: any) => Object.entries(c).filter(([k, v]) => k !== 'id' && k !== 'kind' && k !== 'label' && typeof v === 'string' && (v === '0' || /^n\d+$/.test(v as string))).map(([, v]) => v as string);
    const seen = new Set([from]), todo = [from];
    while (todo.length) { const n = todo.pop()!; if (n === to) return true; for (const c of sim.net.comps as any[]) { if (c.id === skip || String(c.id).startsWith(skip + '#')) continue; const ns = nodes(c); if (!ns.includes(n)) continue; for (const o of ns) if (o !== '0' && !seen.has(o)) { seen.add(o); todo.push(o); } } }
    return false;
  };
  const symbolic = (id: string, attr: string, value: any, toward?: string) => {
    if (typeof value !== 'string') return value;
    const p = diagram.parts.find((q) => q.id === id), m = p && defs[p.type]?.model; if (!m) return value;
    if (m.kind === 'spdt' && (value === 'on' || value === 'off')) {
      const one = touched(id, m.t1), two = touched(id, m.t2); let on = one && !two ? 1 : 2;
      // 两边都接了东西（一边是灯、一边是指示灯）：通往 toward 那颗灯的一边算「开」
      const lamp = toward && diagram.parts.find((q) => q.id === toward), lm = lamp && defs[lamp.type]?.model;
      if (one && two && lm?.a) { const goal = sim.net.netOf(`${toward}:${lm.a}`), r1 = reaches(sim.net.netOf(`${id}:${m.t1}`), goal, id), r2 = reaches(sim.net.netOf(`${id}:${m.t2}`), goal, id); if (r1 !== r2) on = r1 ? 1 : 2; }
      return value === 'on' ? on : 3 - on;
    }
    if (m.kind === 'divider' && (value === 'low' || value === 'high')) { const a = touched(id, m.a), b = touched(id, m.b), lowAt = b && !a ? 0 : 1; return value === 'low' ? lowAt : 1 - lowAt; }      // pos = 1 时抽头贴着 A：用 A 和中间脚的话电阻最小
    // 旋钮两头一头接电源、一头接地，中间脚给引脚读：「down」= 拧到中间脚电压最低那头，「up」= 最高那头（哪一头接地由学生自己定）
    if (m.kind === 'divider' && (value === 'down' || value === 'up')) { const downAt = sim.net.netOf(`${id}:${m.b}`) === '0' ? 0 : 1; return value === 'down' ? downAt : 1 - downAt; }
    return value;
  };
  if (scenario.garden) sim.setGarden(scenario.garden);
  if (scenario.car) sim.setCar(scenario.car);
  // { at, router: id, power: 'off' | 'on' } = 到这一刻路由器断电 / 来电
  const power = (scenario.steps ?? []).filter((s: any) => s.router).sort((a: any, b: any) => a.at - b.at);
  // { at, garden: { dry?, probe? } } = 到这一刻花盆出点事
  const pokes = (scenario.steps ?? []).filter((s: any) => s.garden).sort((a: any, b: any) => a.at - b.at);
  // 会发光的东西：普通 LED 一颗一个；RGB 灯三个通道各算一个（id 是「元件#通道」）
  const lit = diagram.parts.filter((p) => defs[p.type]?.model?.light).flatMap((p) => (defs[p.type].model.kind === 'rgb' ? defs[p.type].model.channels.map((c: any) => `${p.id}#${c.id}`) : [p.id]));
  const lights: Run['lights'] = Object.fromEntries(lit.map((id) => [id, []])), last: Record<string, number> = {};
  // 情景里安排的动作：{ at, press, for } = 第 at 秒按下某个按键，按住 for 秒
  const todo: Array<{ t: number; id: string; pressed: boolean }> = [];
  for (const s of scenario.steps ?? []) if (s.press) { todo.push({ t: s.at, id: s.press, pressed: true }, { t: s.at + (s.for ?? 0.2), id: s.press, pressed: false }); }
  todo.sort((a, b) => a.t - b.t);
  // { at, set: 传感器 id, temp?, humidity? } = 到这一刻周围的温湿度变成这样；{ at, set: 元件 id, attr, value } = 到这一刻把这个元件的一个属性改掉
  const env = (scenario.steps ?? []).filter((s: any) => s.set).sort((a: any, b: any) => a.at - b.at);
  // { at, type: '一行字' } = 到这一刻往板子的串口里发这一行（带回车）
  const typing = (scenario.steps ?? []).filter((s: any) => typeof s.type === 'string').sort((a: any, b: any) => a.at - b.at);
  // { at, reset: true } = 到这一刻按一下开发板的复位键
  const resets = (scenario.steps ?? []).filter((s: any) => s.reset).sort((a: any, b: any) => a.at - b.at);
  // { at, board: 'off' | 'on' } = 到这一刻拔掉 / 插上开发板的电
  const plugs = (scenario.steps ?? []).filter((s: any) => s.board === 'off' || s.board === 'on').sort((a: any, b: any) => a.at - b.at);
  const steps = Math.round(scenario.run / sim.dt);
  for (let k = 0; k < steps; k++) {
    while (todo.length && todo[0].t <= sim.t + 1e-9) { const a = todo.shift()!; if (diagram.parts.some((p) => p.id === a.id.split('#')[0])) sim.press(a.id, a.pressed); }      // 情景里要按的按键还没放到板上：不按，让检查如实说没做到
    while (resets.length && resets[0].at <= sim.t + 1e-9) { resets.shift(); sim.resetBoard(); }
    while (plugs.length && plugs[0].at <= sim.t + 1e-9) sim.powerBoard(plugs.shift()!.board === 'on');
    while (env.length && env[0].at <= sim.t + 1e-9) { const e = env.shift()!; if (e.attr != null) { if (diagram.parts.some((p) => p.id === e.set)) sim.setAttr(e.set, e.attr, symbolic(e.set, e.attr, e.value, e.toward)); } else if (sim.sensors.has(e.set)) sim.setEnv(e.set, { temp: e.temp, humidity: e.humidity }); }
    while (pokes.length && pokes[0].at <= sim.t + 1e-9) sim.pokeGarden(pokes.shift()!.garden);
    while (power.length && power[0].at <= sim.t + 1e-9) { const e = power.shift()!, a = sim.aps.find((q) => q.id === e.router); if (a) { if (e.phone) a.ap.browse(String(e.phone)); else if (e.page) a.ap.pages[e.page] = String(e.body ?? ''); else a.ap.off = e.power === 'off'; } }      // { at, router, phone: '/on' } = 到这一刻手机打开板子上的这个页面      // { at, router, page, body } = 到这一刻把网关上的一个页面改掉
    while (typing.length && typing[0].at <= sim.t + 1e-9) sim.sendSerial(String(typing.shift()!.type).slice(0, 200) + '\n');
    sim.step();
    for (const id of lit) { const b = +sim.light(id).toFixed(2); if (b !== last[id]) { last[id] = b; lights[id].push([+sim.t.toFixed(4), b]); } }
  }
  const state = { ...sim.circuit.state };
  const pinLabel = (p: string) => p.replace(/^IO(\d+)$/, 'GPIO$1');
  const nameOf = (id: string) => { const o = sim.net.owner[id]; const p = diagram.parts.find((x) => x.id === (o?.part ?? id)); return o?.pin ? `${text(defs[p!.type].name)} 的 ${pinLabel(o.pin)} 引脚` : p ? `${text(defs[p.type].name)}（${p.id}）` : id; };
  /** 一颗灯「亮 ↔ 灭」变化的时刻 */
  const flips = (id: string) => (lights[id] ?? []).filter(([, b], i, a) => (b > 0.05) !== ((i ? a[i - 1][1] : 0) > 0.05)).map(([t]) => t);
  const pressTimes = (id: string) => sim.events.filter((e) => e.kind === 'press' && e.id === id && e.pressed).map((e) => e.t);
  const crashed = sim.events.find((e) => e.kind === 'serial' && e.error);
  // 检查里写的那颗灯被学生拿掉重放过（换了 id）：就看板上现在的那一颗
  const theLight = (id: string) => (lit.includes(id) ? id : lit[0] ?? id);
  /** 网关在某个路径上收到的数据，顺带把 temp=… 解出来 */
  const reportsAt = (router: string, path: string) => sim.events.filter((e): e is Extract<SimEvent, { kind: 'wifi' }> => e.kind === 'wifi' && e.id === router && e.code === 'http-200' && e.ssid === path && e.body != null).map((e) => { const m = /temp=(-?[\d.]+)/.exec(e.body!); return { t: e.t, body: e.body!, temp: m ? +m[1] : null }; });
  const checks: Check[] = scenario.expect.map((x0: any): Check => {
    const x = x0.light ? { ...x0, light: theLight(x0.light) } : x0;
    if (x.light && x.glow) {                                              // 灯一直亮着，电流在范围里
      const i = state[x.light] && state[x.light] !== 'ok' ? 0 : Math.max(0, sim.solution().i[x.light] ?? 0), [lo, hi] = x.glow;
      const who = x.name ?? 'LED';
      return { ...x, pass: i >= lo && i <= hi, amps: i, detail: !lit.length ? '板上没有 LED' : i < 1e-4 ? `${who}没有亮：流过它的电流是 0` : i < lo ? `${who}只有一点点亮：电流 ${fmt(i, 'A')}，至少要 ${fmt(lo, 'A')}` : i > hi ? `电流 ${fmt(i, 'A')}，超过了 ${fmt(hi, 'A')}` : `${who}亮着，电流 ${fmt(i, 'A')}` };
    }
    if (x.report) {                                                       // 网关收到了上报，而且数字跟得上实际温度
      const got = reportsAt(x.router, x.report), actual = (t: number) => (sim.events.filter((e) => e.kind === 'env' && e.id === x.sensor && e.t <= t + 1e-9).at(-1) as any)?.temp as number | undefined;
      if (!x.fresh) return { ...x, pass: got.length >= x.at_least, count: got.length, detail: got.length ? `网关收到 ${got.length} 条上报，最后一条是「${got.at(-1)!.body}」` : '网关一条上报都没收到' };
      // 上报之前一小段时间里温度刚变过的，新旧两个值都算对
      const stale = got.filter((r) => { const v = r.temp, a = actual(r.t), b = actual(Math.max(0, r.t - 0.6)); return v == null || a == null || (Math.abs(v - a) > x.tolerance && Math.abs(v - (b ?? a)) > x.tolerance); });
      const changed = sim.events.filter((e) => e.kind === 'env' && e.id === x.sensor).length > 1, after = changed ? got.filter((r) => r.t > (sim.events.filter((e) => e.kind === 'env' && e.id === x.sensor).at(-1) as any).t + 0.6) : got;
      const pass = got.length > 0 && after.length > 0 && stale.length === 0;
      return { ...x, pass, stale: stale.map((r) => ({ t: r.t, said: r.temp, actual: actual(r.t) })), detail: !got.length ? '网关一条上报都没收到' : stale.length ? `有 ${stale.length} 条上报跟实际对不上：第 ${stale[0].t.toFixed(1)} 秒报的是 ${stale[0].temp}℃，那时实际是 ${actual(stale[0].t)}℃` : !after.length ? '温度变了以后，网关没有再收到上报' : `${got.length} 条上报都和当时的实际温度一致` };
    }
    if (x.http) {                                                         // 板子向网关要到了这个页面（状态码 200）
      const ev = sim.events.filter((e) => e.kind === 'wifi' && e.id === x.router && /^http-/.test(e.code ?? '')) as any[], ok = ev.filter((e) => e.code === 'http-200' && e.ssid === x.http), bad = ev.filter((e) => /^http-[45]/.test(e.code)), reqs = ev.filter((e) => e.code === 'http-req');
      const refused = sim.events.find((e) => e.kind === 'wifi' && (e.code === 'no-route' || e.code === 'tcp-refused')) as any;
      return { ...x, pass: ok.length > 0 && !bad.length, asked: [...new Set(reqs.map((e) => e.ssid))], detail: ok.length && !bad.length ? `向网关要了 ${ok.length} 次 ${x.http}，都拿到了（200 OK）` : bad.length ? `网关回了 ${bad[0].code.slice(5)}：${bad[0].what.replace(/^HTTP 响应：[^（]*（?/, '').replace(/）$/, '')}` : refused ? refused.what : !sim.events.some((e) => e.kind === 'wifi' && e.code === 'dhcp-ack') ? '板子还没连上 Wi-Fi，没法发请求' : '板子没有向网关发过请求' };
    }
    if (x.wifi) {                                                         // 板子连上了这台热点，并且拿到了地址
      const ev = sim.events.filter((e) => e.kind === 'wifi' && e.id === x.wifi) as any[], has = (c: string) => ev.some((e) => e.code === c), ap = sim.aps.find((a) => a.id === x.wifi)?.ap;
      const asked = [...new Set(ev.filter((e) => e.code === 'probe' && e.ssid).map((e) => e.ssid))];
      return { ...x, pass: has('dhcp-ack'), ssid: ap?.ssid, asked, badKey: has('hs-bad'), detail: has('dhcp-ack') ? `连上了 ${ap?.ssid}，拿到地址 ${ap?.lease.join('.')}` : has('hs-bad') ? '没连上：密码不对，热点核对之后把板子踢下线了' : ap?.password && has('assoc-ok') && !has('hs-2') ? '没连上：这个网络要密码，程序没有给' : has('assoc-ok') ? '连上了热点，但没有拿到地址' : ap?.password && asked.includes(ap.ssid) && !has('auth') ? '没连上：这个网络带密码，程序没有给密码，板子就没有去连' : !ev.length ? '板子没有发出过 Wi-Fi 信号（程序没有打开 Wi-Fi？）' : asked.length ? `没连上：板子在找「${asked.join('」「')}」，附近没有叫这个名字的网络` : '没连上：板子只扫描了一下，没有去连' };
    }
    if (x.i2c != null) {                                                  // 板子在总线上找到了这个地址
      const ok = sim.events.find((e) => e.kind === 'i2c' && e.addr === x.i2c && e.ok), bad = sim.events.find((e) => e.kind === 'i2c' && !e.ok && e.why) as any;
      return { ...x, pass: !!ok, detail: ok ? `地址 0x${x.i2c.toString(16)} 有应答` : bad?.why ? `地址 0x${x.i2c.toString(16)} 没有应答` : `程序没有去找地址 0x${x.i2c.toString(16)}` };
    }
    if (x.screen_clean) {                                                 // 每次换画面都擦掉了旧的：没有哪一次是「只添新点、一个旧点都没擦」
      const frames = sim.events.filter((e) => e.kind === 'screen' && e.id === x.screen_clean) as any[]; let piled = 0, changed = 0, at = 0;
      for (let k = 1; k < frames.length; k++) { const o = frames[k - 1].ram as Uint8Array, n = frames[k].ram as Uint8Array; let added = false, erased = false; for (let i = 0; i < n.length; i++) { if (n[i] & ~o[i]) added = true; if (o[i] & ~n[i]) erased = true; } if (added || erased) changed++; if (added && !erased && o.some((v) => v)) { piled++; at ||= frames[k].t; } }      // 从全黑画第一笔不算
      return { ...x, pass: changed > 0 && piled === 0, detail: !frames.length ? '屏幕一直是黑的' : !changed ? '屏上的画面从头到尾没变过' : piled ? `有 ${piled} 次换画面只添了新的点、旧的一个都没擦（第一次在第 ${at.toFixed(1)} 秒）：新旧叠在一起了` : `换了 ${changed} 次画面，每次都擦掉了旧的` };
    }
    if (x.screen_fresh) {                                                 // 某一刻以后的 within 秒里，屏幕换了画面（内容和那一刻之前的不一样）
      const { screen, after, within } = x.screen_fresh, frames = sim.events.filter((e) => e.kind === 'screen' && e.id === screen) as any[], before = frames.filter((e) => e.t <= after).at(-1);
      const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]), next = frames.find((e) => e.t > after && (!before || !same(e.ram, before.ram)));
      const pass = !!next && next.t <= after + within;
      return { ...x, pass, detail: !frames.length ? '屏幕一直是黑的' : pass ? `第 ${after} 秒以后，屏幕在 ${(next.t - after).toFixed(1)} 秒内换了画面` : next ? `第 ${after} 秒以后，屏幕过了 ${(next.t - after).toFixed(1)} 秒才换画面（要求 ${within} 秒内）` : `第 ${after} 秒以后屏幕再也没换过画面` };
    }
    if (x.phone) {                                                        // 手机在某一刻打开板子上的页面，within 秒内收到了回答（要的话还看内容里有没有某段字）
      const { router, path, at, within, has } = x.phone, ev = sim.events.filter((e) => e.kind === 'wifi' && e.id === router && e.ssid === path && e.t >= at - 1e-6 && e.t <= at + within + 3.5) as any[];
      const got = ev.find((e) => /^phone-\d+$/.test(e.code)), bad = ev.find((e) => ['phone-timeout', 'phone-refused', 'phone-nolink', 'phone-bad'].includes(e.code));
      const okText = !!got && (has == null || String(got.body ?? '').includes(String(has))), intime = !!got && got.t <= at + within;
      return { ...x, pass: !!got && got.code === 'phone-200' && okText && intime, detail: got ? (got.code !== 'phone-200' ? `手机在第 ${at} 秒打开 ${path}，板子回的是 ${got.code.slice(6)}` : !okText ? `手机在第 ${at} 秒打开 ${path}，收到的是「${String(got.body).slice(0, 30)}」，里面没有「${has}」` : !intime ? `手机在第 ${at} 秒打开 ${path}，等了 ${(got.t - at).toFixed(1)} 秒才收到回答（要求 ${within} 秒内）` : `手机在第 ${at} 秒打开 ${path}，${(got.t - at).toFixed(1)} 秒后收到「${String(got.body).slice(0, 30)}」`) : bad ? `手机在第 ${at} 秒打开 ${path}：${bad.what}` : `手机在第 ${at} 秒没有去打开 ${path}` };
    }
    if (x.reports) {                                                      // 网关一共收到几条上报
      const { router, path, count, has, what } = x.reports, n = reportsAt(router, path).filter((r) => has == null || r.body.includes(String(has))).length;
      return { ...x, pass: n >= count[0] && n <= count[1], detail: `网关收到 ${n} 条${has == null ? '' : `带「${has}」的`}${what ?? '上报'}（要求 ${count[0] === count[1] ? count[0] : `${count[0]}–${count[1]}`} 条）` };
    }
    if (x.screen) {                                                       // 屏幕亮着，画了东西，而且在刷新
      const frames = sim.events.filter((e) => e.kind === 'screen' && e.id === x.screen) as any[], last = frames.at(-1), lit = last?.on ? last.lit : 0;
      const pass = !!last?.on && lit >= x.lit[0] && lit <= x.lit[1] && (!x.frames || (frames.length >= x.frames[0] && frames.length <= x.frames[1]));
      return { ...x, pass, lit, count: frames.length, detail: !frames.length ? '屏幕一直是黑的，没有收到任何数据' : !last.on ? '屏幕收到了数据，但没有打开显示' : `屏幕亮着 ${lit} 个点，刷新了 ${frames.length} 次` };
    }
    if (x.light && x.each_press) {                                       // 每按一下，灯在 within 秒内恰好变一次
      const f = flips(x.light), bad = pressTimes(x.each_press).filter((tp) => f.filter((t) => t >= tp && t <= tp + x.within).length !== 1);
      const n = pressTimes(x.each_press).length;
      return { ...x, pass: n > 0 && bad.length === 0, bad, detail: bad.length ? `按了 ${n} 次，其中 ${bad.length} 次灯没有恰好变一次（第 ${bad.map((t) => t.toFixed(1)).join('、')} 秒）` : `按了 ${n} 次，灯每次都变了一次` };
    }
    if (x.light && x.quiet_except) {                                     // 没按的时候灯不许变
      const tp = pressTimes(x.quiet_except), stray = flips(x.light).filter((t) => !tp.some((p) => t >= p && t <= p + x.within));
      return { ...x, pass: stray.length === 0, stray, detail: stray.length ? `没按的时候灯自己变了 ${stray.length} 次（第一次在第 ${stray[0].toFixed(2)} 秒）` : '没按的时候灯没有变过' };
    }
    if (x.light) {
      const ons = lights[x.light]?.filter(([, b], i, a) => b > 0.05 && (i === 0 || a[i - 1][1] <= 0.05)).length ?? 0;
      return { ...x, pass: ons >= x.toggles[0] && ons <= x.toggles[1], count: ons, detail: `亮了 ${ons} 次（要求 ${x.toggles[0] === x.toggles[1] ? x.toggles[0] : x.toggles[0] + '–' + x.toggles[1]} 次）` };
    }
    if (x.soil_keep || x.pump_burst != null || x.pump_limit || x.soil_says) {            // 浇花项目的几种检查
      const g = sim.events.filter((e) => e.kind === 'garden') as any[]; if (!g.length) return { ...x, pass: false, detail: '这个情景里没有花盆' };
      /** 水泵每次开着的时间段 */
      const bursts: Array<[number, number]> = []; for (const e of g) { const open = bursts.length && bursts.at(-1)![1] === Infinity; if (e.pumping && !open) bursts.push([e.t, Infinity]); else if (!e.pumping && open) bursts.at(-1)![1] = e.t; }
      if (bursts.length && bursts.at(-1)![1] === Infinity) bursts.at(-1)![1] = scenario.run;
      const at = (t: number) => g.filter((e) => e.t <= t + 1e-9).at(-1) ?? g[0];
      if (x.soil_keep) {
        const from = x.from ?? 0, to = x.to ?? scenario.run, seen = [at(from), ...g.filter((e) => e.t > from && e.t <= to)], lo = Math.min(...seen.map((e) => e.moisture)), hi = Math.max(...seen.map((e) => e.moisture)), [a, b] = x.soil_keep;
        const bad = seen.find((e) => e.moisture < a || e.moisture > b);
        return { ...x, pass: !bad, min: lo, max: hi, badAt: bad?.t, detail: bad ? `第 ${Math.max(from, bad.t).toFixed(1)} 秒湿度到了 ${Math.round(bad.moisture)}%（要守在 ${a}–${b}%）；这段时间最低 ${Math.round(lo)}%、最高 ${Math.round(hi)}%` : `第 ${from}–${to} 秒湿度在 ${Math.round(lo)}%–${Math.round(hi)}% 之间` };
      }
      if (x.pump_burst != null) {
        const longest = Math.max(0, ...bursts.map(([a, b]) => b - a)), n = bursts.length, enough = n >= (x.at_least ?? 1), few = x.at_most == null || n <= x.at_most;
        return { ...x, pass: enough && few && longest <= x.pump_burst + 0.02, count: n, longest, detail: !n ? '水泵一次都没开过' : longest > x.pump_burst + 0.02 ? `水泵有一次连着开了 ${longest.toFixed(1)} 秒（每次最多 ${x.pump_burst} 秒）` : !few ? `水泵开了 ${n} 次，开开停停太频繁（最多 ${x.at_most} 次）` : !enough ? `水泵只开了 ${n} 次` : `水泵开了 ${n} 次，最长一次 ${longest.toFixed(1)} 秒` };
      }
      if (x.pump_limit) {
        const from = x.pump_limit.from ?? 0, total = bursts.reduce((s, [a, b]) => s + Math.max(0, b - Math.max(a, from)), 0);
        return { ...x, pass: total <= x.pump_limit.max + 0.02, total, detail: total <= x.pump_limit.max + 0.02 ? `第 ${from} 秒以后水泵一共开了 ${total.toFixed(1)} 秒` : `第 ${from} 秒以后水泵一共开了 ${total.toFixed(1)} 秒（最多 ${x.pump_limit.max} 秒）：水一直往外灌` };
      }
      // soil_says：在指定的几个时刻，程序打印的「soil NN%」要和那时探头感受到的湿度对得上
      const said = sim.events.filter((e) => e.kind === 'serial' && !e.error).map((e: any) => ({ t: e.t, m: /soil\s+(-?\d+)\s*%/.exec(e.text) })).filter((q) => q.m).map((q) => ({ t: q.t, v: +q.m![1] }));
      if (!said.length) return { ...x, pass: false, detail: '串口里没有出现过「soil 数字%」这样的行' };
      const rows = (x.soil_says.at as number[]).map((t) => { const s = said.filter((q) => q.t <= t + 1e-9).at(-1), truth = at(t).probe ? at(t).moisture : 0; return { t, said: s?.v, truth }; }), wrong = rows.filter((r) => r.said == null || Math.abs(r.said - r.truth) > x.soil_says.tolerance);
      return { ...x, pass: !wrong.length, rows, detail: wrong.length ? `第 ${wrong[0].t} 秒实际湿度约 ${Math.round(wrong[0].truth)}%，程序打印的是 ${wrong[0].said ?? '（还没打印）'}%` : `几次读数都对：${rows.map((r) => `实际 ${Math.round(r.truth)}% 打印 ${r.said}%`).join('，')}` };
    }
    if (x.soil_report) {                                                  // 网关收到了 soil=NN 的上报，而且和那一刻花盆里的湿度对得上
      const { router, path, tolerance, at_least } = x.soil_report, g = sim.events.filter((e) => e.kind === 'garden') as any[], truth = (t: number) => (g.filter((e) => e.t <= t + 1e-9).at(-1) ?? g[0])?.moisture;
      const got = reportsAt(router, path).map((r) => ({ t: r.t, v: +(/soil=(-?[\d.]+)/.exec(r.body)?.[1] ?? NaN), body: r.body })), good = got.filter((r) => !Number.isNaN(r.v)), wrong = good.filter((r) => Math.abs(r.v - truth(r.t)) > tolerance);
      return { ...x, pass: good.length >= at_least && !wrong.length, count: good.length, detail: !got.length ? '网关一条上报都没收到' : !good.length ? `网关收到了数据，但里面没有「soil=数字」：${got[0].body}` : wrong.length ? `有 ${wrong.length} 条上报跟花盆里对不上：第 ${wrong[0].t.toFixed(1)} 秒报 ${wrong[0].v}%，那时约 ${Math.round(truth(wrong[0].t))}%` : good.length < at_least ? `网关只收到 ${good.length} 条（至少 ${at_least} 条）` : `网关收到 ${good.length} 条上报，数字和花盆里一致` };
    }
    if (x.spike_max) {                                                    // 开关瞬间三极管两端的电压从头到尾没超过上限（线圈的反冲）
      const { id, volts, what } = x.spike_max, peak = Math.max(0, ...(sim.events.filter((e) => e.kind === 'peak' && e.id === id) as any[]).map((e) => e.volts), ...(sim.events.filter((e) => e.kind === 'reading') as any[]).map((e) => { const c = sim.circuit.comps.find((q) => q.id === id) as any; return c ? (e.v[c.c] ?? 0) - (e.v[c.e] ?? 0) : 0; }));
      return { ...x, pass: peak <= volts, peak, detail: peak <= volts ? `${what}最高 ${peak.toFixed(1)}V` : `${what}冲到过 ${peak.toFixed(1)}V，超过了 ${volts}V` };
    }
    if (x.car) {                                                          // 小车在场地里：走了多远、偏了多少、离墙多近、最后停在哪
      const q = x.car as { forward?: { by: number; min: number; turn: number }; safe?: number; stop?: { at: number; front: [number, number] }; travel?: number; turned?: { by: number; min: number } }, ev = sim.events.filter((e) => e.kind === 'car') as any[];
      if (!ev.length) return { ...x, pass: false, detail: '这个情景里没有小车' };
      const at = (t: number) => ev.filter((e) => e.t <= t + 1e-9).at(-1) ?? ev[0], s0 = ev[0], norm = (d: number) => ((d + 540) % 360) - 180;
      if (q.forward) { const e = at(q.forward.by), th = (s0.deg * Math.PI) / 180, along = (e.x - s0.x) * Math.cos(th) + (e.y - s0.y) * Math.sin(th), turn = Math.abs(norm(e.deg - s0.deg)), pass = along >= q.forward.min && turn <= q.forward.turn;
        return { ...x, pass, detail: pass ? `到第 ${q.forward.by} 秒往前走了 ${Math.round(along)} 厘米，车头偏了 ${Math.round(turn)} 度` : along < q.forward.min && e.path < 3 && turn > 45 ? `到第 ${q.forward.by} 秒车在原地打转（转了 ${Math.round(Math.abs(e.deg - s0.deg))} 度），没往前走` : along < q.forward.min ? `到第 ${q.forward.by} 秒只往前走了 ${Math.round(along)} 厘米（要 ${q.forward.min} 厘米以上）${along < -3 ? '：它在倒着走' : ''}` : `往前走了 ${Math.round(along)} 厘米，可车头偏了 ${Math.round(turn)} 度（最多 ${q.forward.turn} 度）` }; }
      if (q.safe != null) { const hit = ev.find((e) => e.hit), near = ev.reduce((a, e) => (e.front < a.front ? e : a), ev[0]);
        return { ...x, pass: !hit && near.front >= q.safe, detail: hit ? `第 ${hit.t.toFixed(1)} 秒车头撞上了` : near.front < q.safe ? `第 ${near.t.toFixed(1)} 秒车头离前面只有 ${near.front.toFixed(0)} 厘米（至少要留 ${q.safe} 厘米）` : `没有撞上，车头离前面最近时还有 ${near.front.toFixed(0)} 厘米` }; }
      if (q.stop) { const e = at(q.stop.at), b = at(q.stop.at - 0.3), still = Math.hypot(e.x - b.x, e.y - b.y) < 0.6 && Math.abs(norm(e.deg - b.deg)) < 2, ok = still && e.front >= q.stop.front[0] && e.front <= q.stop.front[1];
        return { ...x, pass: ok, detail: !still ? `第 ${q.stop.at} 秒车还在动` : ok ? `第 ${q.stop.at} 秒车停着，车头离前面 ${e.front.toFixed(0)} 厘米` : `第 ${q.stop.at} 秒车停着，可车头离前面 ${e.front.toFixed(0)} 厘米（要在 ${q.stop.front[0]}–${q.stop.front[1]} 厘米之间）` }; }
      if (q.travel != null) { const p = ev.at(-1).path; return { ...x, pass: p >= q.travel, detail: `一共跑了 ${Math.round(p)} 厘米${p >= q.travel ? '' : `（要 ${q.travel} 厘米以上）`}` }; }
      if (q.turned) { const e = at(q.turned.by), d = Math.abs(e.deg - s0.deg); return { ...x, pass: d >= q.turned.min, detail: `到第 ${q.turned.by} 秒车头一共转了 ${Math.round(d)} 度${d >= q.turned.min ? '' : `（要 ${q.turned.min} 度以上）`}` }; }
      return { ...x, pass: false, detail: '不认识的小车检查' };
    }
    if (x.spin) {                                                         // 马达在指定的几个时刻往哪边转：1 正转、-1 反转、0 停着
      const { motor, at } = x.spin as { motor: string; at: Array<[number, number]> }, rs = sim.events.filter((e) => e.kind === 'reading') as any[], names: Record<string, string> = { '1': '正转', '-1': '反转', '0': '停着' };
      const seen = at.map(([t, want]) => { const wv = [...rs].reverse().find((e) => e.t <= t)?.w?.[motor] ?? 0; return { t, want, got: Math.abs(wv) < 20 ? 0 : wv > 0 ? 1 : -1 }; }), bad = seen.find((q) => q.got !== q.want);
      return { ...x, pass: !bad, detail: bad ? `第 ${bad.t} 秒时马达${names[bad.got]}，应该${names[bad.want]}` : seen.map((q) => `第 ${q.t} 秒${names[q.got]}`).join('，') };
    }
    if (x.speeds) {                                                       // 电机在两段时间里的平均转速：快的那段要转得快，慢的那段要明显慢、但没停
      const { motor, fast, slow, ratio, min } = x.speeds, rs = sim.events.filter((e) => e.kind === 'reading') as any[];
      const avg = ([a, b]: [number, number]) => { let sum = 0; const n = 100; for (let k = 0; k < n; k++) { const t = a + ((k + 0.5) / n) * (b - a); sum += Math.abs([...rs].reverse().find((e) => e.t <= t)?.w?.[motor] ?? 0); } return sum / n; };
      const f = avg(fast), sl = avg(slow), r = f > 0 ? sl / f : 0, rpm = (w: number) => Math.round((w * 60) / (2 * Math.PI) / 100) * 100;
      const pass = f >= min && sl >= min && r >= ratio[0] && r <= ratio[1];
      return { ...x, pass, fast_speed: f, slow_speed: sl, detail: f < min ? `快速那一段马达几乎没转（每分钟 ${rpm(f)} 转）` : sl < min ? `慢速那一段马达停了（每分钟 ${rpm(sl)} 转）` : `快速每分钟约 ${rpm(f)} 转，慢速约 ${rpm(sl)} 转，是快速的 ${Math.round(r * 100)}%${r > ratio[1] ? `（要降到 ${Math.round(ratio[1] * 100)}% 以下才算明显变慢）` : r < ratio[0] ? '（太慢了）' : ''}` };
    }
    if (x.beeps || x.quiet) {                                             // 一段时间里它响了几声 / 有没有一直安静
      const { id, from, to } = x.beeps ?? x.quiet, part = diagram.parts.find((p) => p.id === id); if (!part) return { ...x, pass: false, detail: `板上还没有${(x.beeps ?? x.quiet).name ?? '蜂鸣器'}` };
      const ev = sim.events.filter((e) => e.kind === 'state' && e.id === id) as any[], onAtStart = !!ev.filter((e) => e.t <= from + 1e-9).at(-1)?.on;
      const starts = ev.filter((e) => e.on && e.t > from + 1e-9 && e.t <= to + 1e-9).map((e) => e.t as number), n = starts.length + (onAtStart ? 1 : 0);
      if (x.quiet) return { ...x, pass: n === 0, count: n, detail: n ? `第 ${(onAtStart ? from : starts[0]).toFixed(1)} 秒它在响（第 ${from}–${to} 秒应该安静）` : `第 ${from}–${to} 秒一直安静` };
      const [lo, hi] = x.beeps.count, stuck = n === 1 && onAtStart && !ev.some((e) => !e.on && e.t > from && e.t <= to);
      return { ...x, pass: n >= lo && n <= hi, count: n, detail: !n ? `第 ${from}–${to} 秒一声都没响` : stuck ? `第 ${from}–${to} 秒一直长响，没有断开` : `第 ${from}–${to} 秒响了 ${n} 声${n < lo || n > hi ? `（应该是 ${lo}–${hi} 声）` : ''}` };
    }
    if (x.servo_at) {                                                     // 舵机在指定时刻的角度
      const { id, at, tolerance } = x.servo_at as { id: string; at: Array<[number, number]>; tolerance: number }, ev = sim.events.filter((e) => e.kind === 'servo' && e.id === id) as any[];
      if (!ev.length) return { ...x, pass: false, detail: '舵机一次都没动过：它没有收到过脉冲' };
      const rows = at.map(([t, want]) => ({ t, want, got: (ev.filter((e) => e.t <= t + 1e-9).at(-1)?.angle ?? 90) as number })), wrong = rows.filter((r) => Math.abs(r.got - r.want) > tolerance);
      return { ...x, pass: !wrong.length, rows, detail: wrong.length ? `第 ${wrong[0].t} 秒应该转到约 ${wrong[0].want}°，实际是 ${wrong[0].got}°` : rows.map((r) => `应约 ${r.want}° 实际 ${r.got}°`).join('，') };
    }
    if (x.volts_max) {                                                    // 两只脚之间的电压从头到尾没超过上限（PWM 时看的是平均电压）
      const { a, b, max, what } = x.volts_max, na = sim.net.netOf(a), nb = sim.net.netOf(b), peak = Math.max(0, ...(sim.events.filter((e) => e.kind === 'reading') as any[]).map((e) => Math.abs((e.v[na] ?? 0) - (e.v[nb] ?? 0))));
      return { ...x, pass: peak <= max, peak, detail: peak <= max ? `${what}最高 ${peak.toFixed(2)}V` : `${what}到过 ${peak.toFixed(2)}V，超过了 ${max}V` };
    }
    if (x.reads) {                                                        // 串口里「前缀 数字」报的值，在指定时刻和实际值对得上
      if (!given.parts.some((p) => p.id === x.reads.part)) return { ...x, pass: false, detail: `板上还没有${x.reads.name ?? '要读的那个传感器'}` };
      const { prefix, part, attr, at, tolerance, unit } = x.reads, re = new RegExp(prefix + '\\s+(-?\\d+)'), said = sim.events.filter((e) => e.kind === 'serial' && !e.error).map((e: any) => ({ t: e.t, m: re.exec(e.text) })).filter((q) => q.m).map((q) => ({ t: q.t, v: +q.m![1] }));
      if (!said.length) return { ...x, pass: false, detail: `串口里没有出现过「${prefix} 数字」这样的行` };
      const start = (given.parts.find((p) => p.id === part)?.attrs as any)?.[attr] ?? defs[given.parts.find((p) => p.id === part)?.type ?? '']?.attrs?.[attr]?.default;
      const truth = (t: number) => { const e = sim.events.filter((q) => q.kind === 'attr' && q.id === part && q.attr === attr && q.t <= t + 1e-9).at(-1) as any; return +(e ? e.value : start); };
      const rows = (at as number[]).map((t) => ({ t, said: said.filter((q) => q.t <= t + 1e-9).at(-1)?.v, truth: truth(t) })), wrong = rows.filter((r) => r.said == null || Math.abs(r.said - r.truth) > tolerance);
      return { ...x, pass: !wrong.length, rows, detail: wrong.length ? `第 ${wrong[0].t} 秒实际是 ${wrong[0].truth}${unit}，程序打印的是 ${wrong[0].said ?? '（还没打印）'}${wrong[0].said == null ? '' : unit}` : rows.map((r) => `实际 ${r.truth}${unit} 打印 ${r.said}`).join('，') };
    }
    if (x.current_max) {                                                   // 这一路的电流从头到尾没超过上限
      const { id, amps } = x.current_max, peak = Math.max(0, ...(sim.events.filter((e) => e.kind === 'reading') as any[]).map((e) => Math.abs(e.i[id] ?? 0)));
      return { ...x, pass: peak <= amps, peak, detail: peak <= amps ? `${nameOf(id)}最大电流 ${fmt(peak, 'A')}` : `${nameOf(id)}到过 ${fmt(peak, 'A')}，超过了 ${fmt(amps, 'A')}` };
    }
    if (x.supply) {                                                        // 板子的电源脚从头到尾带得动
      const over = sim.events.find((e) => e.kind === 'supply' && e.over) as any;
      return { ...x, pass: !over, detail: over ? `第 ${over.t.toFixed(2)} 秒起，开发板自己加上电源脚往外供的一共要 ${fmt(over.amps, 'A')}，超过了 USB 能给的 ${fmt(over.limit, 'A')}。实物上板子会重启，或者电脑把 USB 口断电` : '开发板的电源脚带得动' };
    }
    if (x.never != null) {                                                // 串口里从头到尾没出现过这段字
      const hit = sim.events.find((e) => e.kind === 'serial' && !e.error && e.text.includes(String(x.never))) as any;
      return { ...x, pass: !hit, detail: hit ? `第 ${hit.t.toFixed(1)} 秒串口打印了「${hit.text.slice(0, 40)}」` : `串口里没有出现过「${x.never}」` };
    }
    if (x.says != null) {                                                 // 串口里出现过这段字
      const hit = sim.events.find((e) => e.kind === 'serial' && !e.error && e.text.includes(String(x.says))) as any;
      return { ...x, pass: !!hit, detail: hit ? `第 ${hit.t.toFixed(1)} 秒串口打印了「${hit.text.slice(0, 40)}」` : !sim.events.some((e) => e.kind === 'serial') ? '串口一个字都没打印' : `串口里没有出现过「${x.says}」` };
    }
    if (x.active != null) {                                               // 第 at 秒时这个元件在工作（灯亮着、蜂鸣器响着……），或者（is = false）没动
      const part = diagram.parts.find((p) => p.id === String(x.active).split('#')[0]), want = x.is !== false, label = x.name ?? (part ? nameOf(part.id) : x.active);
      if (!part) return { ...x, pass: false, detail: String(x.active).includes('#') ? '板上还没有 RGB 灯' : x.name ? `板上还没有${x.name}` : `板上没有 ${x.active} 这个元件` };
      if (x.at > scenario.run) return { ...x, pass: false, detail: `通电只有 ${scenario.run} 秒，到不了第 ${x.at} 秒` };
      const chans = Object.keys(lights).filter((k) => k === x.active || k.startsWith(x.active + '#'));
      const on = chans.length ? chans.some((k) => (lights[k].filter(([t]) => t <= x.at + 1e-9).at(-1)?.[1] ?? 0) > 0.05) : !!(sim.events.filter((e) => e.kind === 'state' && e.id === x.active && e.t <= x.at + 1e-9).at(-1) as any)?.on;
      const dead = Object.entries(state).some(([k, v]) => (k === x.active || k === String(x.active).split('#')[0] || k.startsWith(x.active + '#')) && v !== 'ok');
      return { ...x, pass: on === want, on, detail: dead ? `${label}已经坏了` : `第 ${x.at} 秒时${x.name ? '' : ' '}${label}${on ? (chans.length ? '亮着' : '在工作') : (chans.length ? '没亮' : '没有动')}` };
    }
    if (x.volts_at) {                                                     // 两点之间的电压，在指定的几个时刻各落在哪个范围里：at = [[秒, 最低, 最高], …]
      const { a, b, at, what } = x.volts_at, na = sim.net.netOf(a), nb = sim.net.netOf(b), R = sim.events.filter((e) => e.kind === 'reading') as any[];
      const rows = (at as number[][]).map(([t, lo, hi]) => { const e = R.filter((q) => q.t <= t + 1e-9).at(-1); return { t, lo, hi, v: e ? (e.v[na] ?? 0) - (e.v[nb] ?? 0) : NaN }; }), bad = rows.find((r) => !(r.v >= r.lo && r.v <= r.hi));
      return { ...x, pass: !bad, rows, detail: bad ? `第 ${bad.t} 秒${what}是 ${bad.v.toFixed(2)}V，应该在 ${bad.lo}–${bad.hi}V 之间` : `${what}：` + rows.map((r) => `第 ${r.t} 秒 ${r.v.toFixed(2)}V`).join('，') };
    }
    if (x.amps_at) {                                                      // 某一刻这盏灯的电流落在范围里（够亮，又不超）
      const { light, at, range, name } = x.amps_at, who = name ?? '灯';
      if (!diagram.parts.some((p) => p.id === light)) return { ...x, pass: false, detail: `板上还没有${who}` };
      const i = Math.max(0, (sim.events.filter((e) => e.kind === 'reading') as any[]).filter((q) => q.t <= at + 1e-9).at(-1)?.i?.[light] ?? 0), pass = i >= range[0] && i <= range[1];
      return { ...x, pass, amps: i, detail: `第 ${at} 秒时${who}的电流是 ${fmt(i, 'A')}` + (pass ? '' : i < range[0] ? `，不够亮（至少要 ${fmt(range[0], 'A')}）` : `，超过了 ${fmt(range[1], 'A')}`) };
    }
    if (x.dims) {                                                         // 旋钮拧到两头，灯一头亮、一头暗：亮的那头电流在 bright 范围里，暗的那头不超过 dim
      const { light, at, bright, dim, name } = x.dims, R = sim.events.filter((e) => e.kind === 'reading') as any[], who = name ?? '灯';
      const amps = (at as number[]).map((t) => Math.max(0, R.filter((q) => q.t <= t + 1e-9).at(-1)?.i?.[light] ?? 0)), hi = Math.max(...amps), lo = Math.min(...amps);
      const pass = hi >= bright[0] && hi <= bright[1] && lo <= dim;
      return { ...x, pass, amps, detail: !diagram.parts.some((p) => p.id === light) ? `板上没有 ${light} 这个元件` : `旋钮拧到两头，${who}的电流分别是 ${fmt(amps[0], 'A')} 和 ${fmt(amps[1], 'A')}` + (pass ? '' : hi < bright[0] ? `：最亮的时候也不到 ${fmt(bright[0], 'A')}` : hi > bright[1] ? `：最亮的时候超过了 ${fmt(bright[1], 'A')}` : `：最暗的时候还有 ${fmt(lo, 'A')}，没有暗下去（要不超过 ${fmt(dim, 'A')}）`) };
    }
    if (x.rising) {                                                       // 灯在这几个时刻一次比一次亮（PWM 调光看的是平均亮度）
      const { light, at, name } = x.rising, b = (at as number[]).map((t) => lights[light]?.filter(([q]) => q <= t + 1e-9).at(-1)?.[1] ?? 0), ok = b.every((v, i) => (i ? v >= b[i - 1] + 0.1 : true)) && b[0] < 0.5;
      return { ...x, pass: ok, levels: b, detail: `${name ?? '灯'}的亮度：` + b.map((v, i) => `第 ${at[i]} 秒 ${Math.round(v * 100)}%`).join('，') + (ok ? '' : '——没有跟着旋钮一步步变亮') };
    }
    if (x.lasts) {                                                        // 按这个电流用下去，容量 mah 的电池能撑多少小时（只是「容量 ÷ 平均电流」的估算）
      const { source, mah, hours } = x.lasts, R = (sim.events.filter((e) => e.kind === 'reading') as any[]).map((e) => Math.abs(e.i?.[source] ?? 0)), amps = R.length ? R.reduce((a, b) => a + b, 0) / R.length : 0, h = amps > 1e-6 ? mah / (amps * 1000) : Infinity;
      return { ...x, pass: h >= hours, amps, hoursNow: h, detail: `电池平均输出 ${(amps * 1000).toFixed(1)}mA，${mah}mAh 的电池大约能撑 ${isFinite(h) ? Math.round(h) : '很多'} 小时` + (h >= hours ? '' : `（要求 ${hours} 小时以上）`) };
    }
    if (x.draw) {                                                         // 这个电源（电池）往外输出的电流，整个过程里最大不超过 max 安
      const amps = Math.max(0, ...(sim.events.filter((e) => e.kind === 'reading') as any[]).map((e) => Math.abs(e.i?.[x.draw] ?? 0))), say = (a: number) => (a >= 1 ? a.toFixed(1) + 'A' : Math.round(a * 1000) + 'mA');
      return { ...x, pass: amps <= x.max, amps, detail: amps <= x.max ? `电池最多输出 ${say(amps)}` : `电池输出了 ${say(amps)}，正常应该在 ${say(x.max)} 以内：有地方短路了` };
    }
    if (x.jumpers) {                                                      // 洞洞板上的飞线（两头都焊在洞洞板上、又不是焊锡桥的导线）最多几根
      const onPerf = (t: string) => !!defs[diagram.parts.find((p) => p.id === t.split(':')[0])?.type ?? '']?.breadboard?.isolated;
      const fly = diagram.wires.filter((w: any) => !w.solder && onPerf(w.from) && onPerf(w.to));
      return { ...x, pass: fly.length <= x.jumpers.max, detail: fly.length ? `板上有 ${fly.length} 根飞线` + (fly.length > x.jumpers.max ? `（最多 ${x.jumpers.max} 根）` : '') : '板上一根飞线都没有，全是焊锡桥' };
    }
    if (x.damaged) { const bad = Object.entries(state).filter(([, s]) => s !== 'ok').map(([id]) => id), dead = x.running && crashed; return { ...x, pass: bad.length === 0 && !dead, bad, detail: bad.length ? `损坏：${bad.map(nameOf).join('、')}` : dead ? '程序出错停下了' : x.running ? '程序一直在跑，没有元件损坏' : '没有元件损坏' }; }
    return { ...x, pass: false, detail: '不认识的检查' };
  });

  // 证据链：每个损坏事件，从「哪个引脚输出了什么」到「后果」
  const chains: Chain[] = [];
  // 浇花项目没过关：按时间摆出「水泵什么时候开、关的时候多湿、之后又到多少」和出事时刻
  if (scenario.garden && !sim.events.some((e) => e.kind === 'damage')) {
    const g = sim.events.filter((e) => e.kind === 'garden') as any[], at = (t: number) => g.filter((e) => e.t <= t + 1e-9).at(-1) ?? g[0];
    const bursts: Array<[number, number]> = []; for (const e of g) { const open = bursts.length && bursts.at(-1)![1] === Infinity; if (e.pumping && !open) bursts.push([e.t, Infinity]); else if (!e.pumping && open) bursts.at(-1)![1] = e.t; }
    const seen = new Set<string>();
    for (const c of checks) {
      if (c.pass || seen.has(c.promise) || !(c.soil_keep || c.pump_burst != null || c.pump_limit)) continue; seen.add(c.promise);
      const steps: Step[] = [], events = ((scenario.steps ?? []) as any[]).filter((s) => s.label), badT = c.badAt != null ? Math.max(c.from ?? 0, c.badAt) : scenario.run;
      const items: Step[] = events.map((s) => ({ t: s.at, lane: 'result', kind: 'note', text: `情景里这时出了事：${s.label}` }));
      for (const [a, b] of bursts.slice(0, 6)) { const end = Math.min(b, scenario.run), after = Math.max(at(end).moisture, ...g.filter((e) => e.t > end && e.t <= end + 3).map((e) => e.moisture)); items.push({ t: a, lane: 'board', kind: 'path', text: `水泵开了 ${(end - a).toFixed(1)} 秒。开泵时湿度 ${Math.round(at(a).moisture)}%，关泵时 ${Math.round(at(end).moisture)}%${after > at(end).moisture + 4 ? `，关掉以后又自己涨到 ${Math.round(after)}%（表面的水在往下渗）` : ''}`, broken: c.pump_burst != null && end - a > c.pump_burst + 0.02, part: scenario.garden.pump } as Step); }
      if (bursts.length > 6) items.push({ t: bursts[6][0], lane: 'board', kind: 'note', text: `后面水泵还开了 ${bursts.length - 6} 次` });
      const last = sim.events.filter((e) => e.kind === 'serial').at(-1) as any;
      if (last && last.t < scenario.run - 4) items.push({ t: last.t, lane: 'code', kind: 'broken', text: `串口最后一行停在第 ${last.t.toFixed(1)} 秒，之后到结束程序再没打印过任何东西：它卡在了某一行上`, data: last.text });
      steps.push(...items.filter((s) => s.t <= scenario.run).sort((p, q) => p.t - q.t));
      steps.push({ t: c.badAt != null ? badT : scenario.run - 0.05, lane: 'result', kind: 'broken', text: c.detail, end: true } as any);
      chains.push({ promise: c.promise, steps });
    }
  }
  // 课程给每条承诺写了「接下来该查什么」（scenario.explain）时：实测到的数 + 该看哪里
  if (scenario.explain) {
    const done = new Set<string>();
    for (const c of checks) {
      const tip = scenario.explain[c.promise]; if (c.pass || !tip || done.has(c.promise) || sim.events.some((e) => e.kind === 'damage')) continue; done.add(c.promise);
      const t = Math.min(scenario.run - 0.02, c.at ?? c.reads?.at?.[0] ?? scenario.run - 0.02);
      chains.push({ promise: c.promise, steps: [
        { t, lane: 'circuit', kind: 'reading', broken: true, text: '这次量到的', data: checks.filter((q) => q.promise === c.promise && !q.pass).map((q) => q.detail).join('；') },
        { t, lane: 'look', kind: 'path', text: tip.look, ...(tip.part ? { part: tip.part } : {}) },
        { t, lane: 'think', kind: 'note', text: tip.think },
      ] as Step[] });
    }
  }
  // 情景写了要盯着看哪几个点（watch）时：「某一刻灯该亮没亮」这类失败，把那一刻传感器的阻值、这几个点的电压和程序的比较摆出来
  if (scenario.watch && !sim.events.some((e) => e.kind === 'damage')) {
    const done = new Set<string>();
    for (const c of checks) {
      if (c.pass || c.active == null || done.has(c.promise)) continue; done.add(c.promise);
      const at = +c.at, r = sim.events.filter((e) => e.kind === 'reading' && e.t <= at + 1e-9).at(-1) as any, steps: Step[] = [], lines = String(firmware && 'source' in firmware ? (firmware as any).source : '').split('\n');
      const part = diagram.parts.find((p) => p.id === scenario.sensor), def = part && defs[part.type];
      if (part && def?.model?.ohms_by) { const key = def.model.ohms_by.attr, changed = sim.events.filter((e) => e.kind === 'attr' && e.id === part.id && e.attr === key && e.t <= at).at(-1) as any, value = changed ? changed.value : (scenario.start?.[part.id] ?? part.attrs?.[key]);
        const ctl = (def.controls ?? []).find((q: any) => q.attr === key), ohms = ohmsNow(part.id, def, { ...attrsOf(def, part), [key]: value })[part.id];
        steps.push({ t: Math.max(0, at - 0.3), lane: 'circuit', kind: 'trigger', text: `这时${ctl?.label ?? key}是 ${value}${ctl?.unit ?? ''}，${text(def.name)}的阻值约 ${fmt(ohms, 'Ω')}`, part: part.id }); }
      const volts = (scenario.watch as any[]).map((q) => ({ text: q.text, v: r?.v[sim.net.netOf(q.at)] ?? 0 }));
      steps.push({ t: Math.max(0, at - 0.15), lane: 'board', kind: 'reading', broken: true, text: '板子引脚上这一刻的电压', data: volts.map((q) => `${q.text} ${q.v.toFixed(2)}V`).join('；') });
      const cmp = lines.findIndex((l) => /led\.value\(/.test(l));
      if (cmp >= 0) steps.push({ t: at - 0.05, lane: 'code', kind: 'path', text: '程序只做一件事：比较这两个电压，前者比后者低才开灯', file: 'main.py', line: cmp + 1 });
      steps.push({ t: at, lane: 'result', kind: 'broken', text: c.detail + (c.is === false ? '，这一刻应该是灭的' : '，这一刻应该是亮的'), part: c.active, end: true } as any);
      chains.push({ promise: c.promise, steps });
    }
  }
  const damages = sim.events.filter((e): e is Extract<SimEvent, { kind: 'damage' }> => e.kind === 'damage');
  for (const c of checks.filter((x) => !x.pass)) {
    const stepsOut: Step[] = [], d = damages[0];
    if (!d && scenario.explain?.[c.promise]) continue;
    if (d) {
      const reading = [...sim.events].reverse().find((e): e is Extract<SimEvent, { kind: 'reading' }> => e.kind === 'reading' && e.t < d.t - 1e-9)!;
      // 源头：损坏前电流最大的那个输出脚
      const src = sim.circuit.comps.filter((x) => x.kind === 'pin').sort((a, b) => Math.abs(reading.i[b.id] ?? 0) - Math.abs(reading.i[a.id] ?? 0))[0];
      const went = [...sim.events].reverse().find((e) => e.kind === 'pin' && e.id === src?.id && e.t <= d.t && e.level === 1);
      if (src && went) {
        const pin = pinLabel(sim.net.owner[src.id].pin!), num = pin.replace(/^(D|GPIO)/, '');
        const lines = firmware?.source?.split('\n') ?? [];
        let line = lines.findIndex((l) => new RegExp(`digitalWrite\\(\\s*(${num}|LED_BUILTIN)\\s*,\\s*HIGH`).test(l)) + 1;
        if (!line) line = lines.findIndex((l) => /\.value\(\s*1\s*\)|\.on\(\)|value\s*=\s*1/.test(l.replace(/#.*$/, ''))) + 1;      // MicroPython 的写法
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
    } else if (c.stale?.length) {
      const src = firmware?.source?.split('\n') ?? [], lineOf = (re: RegExp) => { const n = src.findIndex((l) => re.test(l.replace(/#.*$/, ''))); return n < 0 ? undefined : n + 1; };
      const first = c.stale[0], measures = sim.events.filter((e) => e.kind === 'measure' && e.id === c.sensor) as any[], change = sim.events.filter((e) => e.kind === 'env' && e.id === c.sensor)[1] as any;
      const readLine = lineOf(/\.read\s*\(\s*\)/), loop = lineOf(/^\s*while\b(?!.*isconnected)/), once = measures.length === 1;
      if (once) stepsOut.push({ t: measures[0].t, lane: 'code', kind: 'trigger', broken: readLine != null && loop != null && readLine < loop, text: readLine != null && loop != null && readLine < loop ? `程序在进入循环之前读了一次传感器（第 ${readLine} 行），读到 ${measures[0].temp}℃` : `整个过程里传感器只被读了一次，读到 ${measures[0].temp}℃`, file: readLine ? firmware?.file : undefined, line: readLine, part: c.sensor });
      else if (measures.length) stepsOut.push({ t: measures[0].t, lane: 'code', kind: 'trigger', text: `传感器一共被读了 ${measures.length} 次`, file: readLine ? firmware?.file : undefined, line: readLine, part: c.sensor });
      if (change) stepsOut.push({ t: change.t, lane: 'circuit', kind: 'path', text: `周围的温度变了：现在是 ${change.temp}℃。传感器只有在被问到的时候才会把新的数给你`, part: c.sensor });
      stepsOut.push({ t: first.t, lane: 'air', kind: 'reading', broken: true, text: `网关收到的却是 ${first.said}℃，而这一刻实际是 ${first.actual}℃`, data: once ? '变量里存的还是开头那一次的结果：变量不会自己更新' : undefined, part: c.router });
      if (once) stepsOut.push({ t: first.t, lane: 'code', kind: 'broken', text: '循环里每次发出去的都是同一个变量，它从来没有被重新赋值', file: loop ? firmware?.file : undefined, line: lineOf(/requests\.post\s*\(/) ?? loop });
    } else if (checks.some((k) => k.http && !k.pass) && sim.events.some((e) => e.kind === 'wifi' && /^http-(req|[45])/.test((e as any).code ?? ''))) {
      // 请求发出去了，但没要到想要的东西：程序请求了什么 → 网关怎么答的 → 程序拿这个回答做了什么
      const k = checks.find((q) => q.http && !q.pass)!, src = firmware?.source?.split('\n') ?? [], lineOf = (re: RegExp) => { const n = src.findIndex((l) => re.test(l.replace(/#.*$/, ''))); return n < 0 ? undefined : n + 1; };
      const req = sim.events.find((e) => e.kind === 'wifi' && (e as any).code === 'http-req') as any, res = sim.events.find((e) => e.kind === 'wifi' && /^http-[45]/.test((e as any).code ?? '')) as any, ap = sim.aps.find((a) => a.id === k.router)?.ap;
      const get = lineOf(/requests\.(get|post)\s*\(/), use = lineOf(/\.text\b.*(==|!=)|(==|!=).*\.text\b/), said = sim.events.find((e) => e.kind === 'serial' && !e.error && e.t >= (res?.t ?? 0)) as any;
      stepsOut.push({ t: req.t, lane: 'code', kind: 'trigger', text: `程序向网关要 ${req.ssid} 这个页面`, file: get ? firmware?.file : undefined, line: get });
      stepsOut.push({ t: req.t, lane: 'air', kind: 'path', text: `板子经 Wi-Fi 连上网关的 80 端口，发出一行请求：GET ${req.ssid}`, data: 'HTTP：先说要什么（GET 路径），对方回一个状态码和内容', part: k.router });
      if (res) stepsOut.push({ t: res.t, lane: 'air', kind: 'reading', broken: true, text: `网关回答 ${res.code.slice(5)}：它上面没有 ${req.ssid} 这个页面${ap ? `，只有 ${Object.keys(ap.pages).join('、')}` : ''}`, data: '状态码 200 = 成功，404 = 没有这个页面', part: k.router });
      if (use || said) stepsOut.push({ t: said?.t ?? res?.t ?? req.t, lane: 'code', kind: 'broken', text: '程序没有看状态码，直接把回来的那句报错当成了要的内容。它不等于 on，所以灯不亮', data: said?.text, file: use ? firmware?.file : undefined, line: use });
    } else if (checks.some((k) => k.wifi && !k.pass)) {
      // Wi-Fi 没连上：程序要连谁 → 板子在空中喊了什么 → 热点为什么不理 → 程序看到的结果
      const k = checks.find((q) => q.wifi && !q.pass)!, src = firmware?.source?.split('\n') ?? [], lineOf = (re: RegExp) => { const n = src.findIndex((l) => re.test(l.replace(/#.*$/, ''))); return n < 0 ? undefined : n + 1; };
      const ev = sim.events.filter((e) => e.kind === 'wifi' && e.id === k.wifi) as any[], conn = lineOf(/\.connect\s*\(/), want = k.asked?.[0] ?? /\.connect\s*\(\s*['"]([^'"]*)['"]/.exec(firmware?.source ?? '')?.[1];
      const probes = ev.filter((e) => e.code === 'probe' && e.ssid === want), first = probes[0]?.t ?? ev[0]?.t ?? 0;
      if (k.badKey || (ev.some((e) => e.code === 'assoc-ok') && sim.aps.find((a) => a.id === k.wifi)?.ap.password)) {
        // 名字对了，卡在密码上：认证、关联都过了（这两步不看密码），握手第 2 步的签名对不上
        const given = /\.connect\s*\(\s*['"][^'"]*['"]\s*,\s*['"]([^'"]*)['"]/.exec(firmware?.source ?? '')?.[1], real = sim.aps.find((a) => a.id === k.wifi)!.ap.password, assoc = ev.find((e) => e.code === 'assoc-ok'), bad = ev.find((e) => e.code === 'hs-bad'), kick = ev.find((e) => e.code === 'deauth');
        stepsOut.push({ t: assoc.t, lane: 'code', kind: 'trigger', text: given == null ? `程序去连「${k.ssid}」，没有给密码` : `程序去连「${k.ssid}」，密码写的是「${given}」`, file: conn ? firmware?.file : undefined, line: conn });
        stepsOut.push({ t: assoc.t, lane: 'air', kind: 'path', text: '认证、关联都通过了：这两步只是登记，不看密码', data: '所以「找得到、连得上一半」不代表密码是对的', part: k.wifi });
        if (bad) stepsOut.push({ t: bad.t, lane: 'air', kind: 'reading', broken: true, text: `握手第 2 步：板子用自己的密码算出一个签名，热点用真正的密码也算一个，两个对不上${given != null && given !== real ? (given.length !== real.length ? `（程序里的密码 ${given.length} 位，路由器标签上的是 ${real.length} 位）` : '（和路由器标签上的密码不是同一串）') : ''}`, data: '密码本身从头到尾没有在空中传：两边各算各的，只比结果', part: k.wifi });
        else stepsOut.push({ t: assoc.t, lane: 'air', kind: 'reading', broken: true, text: '热点发出了握手的第 1 步，等板子用密码回应；程序没给密码，板子没法回应', part: k.wifi });
        if (kick) stepsOut.push({ t: kick.t, lane: 'air', kind: 'note', text: `热点把板子踢下线。板子过两秒多又试了一次，还是卡在同一步（这 ${scenario.run} 秒里一共试了 ${ev.filter((e) => e.code === 'hs-bad').length} 次）`, part: k.wifi });
        const said = [...sim.events].reverse().find((e) => e.kind === 'serial' && !e.error) as any;
        if (said) stepsOut.push({ t: said.t, lane: 'code', kind: 'broken', text: '程序这边看到的结果', data: said.text, file: firmware?.file, line: lineOf(/STAT_WRONG_PASSWORD|isconnected\s*\(/) });
      } else if (!ev.length) stepsOut.push({ t: 0, lane: 'code', kind: 'trigger', broken: true, text: '程序没有打开 Wi-Fi：要先 network.WLAN(network.STA_IF).active(True)，再 connect(…)', file: firmware?.file, line: lineOf(/WLAN\s*\(/) });
      else {
        stepsOut.push({ t: first, lane: 'code', kind: 'trigger', text: want ? `程序让板子去连一个叫「${want}」的网络` : '程序没有让板子去连任何网络', file: conn ? firmware?.file : undefined, line: conn });
        if (want) stepsOut.push({ t: first, lane: 'air', kind: 'path', text: `板子在空中一个信道一个信道地喊：「有没有叫 ${want} 的网络？」`, data: `这台热点在自己的信道上听到了 ${probes.length} 次`, part: k.wifi });
        if (want && k.ssid && want !== k.ssid) stepsOut.push({ t: first, lane: 'air', kind: 'reading', broken: true, text: `这台热点叫「${k.ssid}」，和程序里写的「${want}」不是同一个名字${want.toLowerCase() === k.ssid.toLowerCase() ? '：只差在大小写，但网络名是区分大小写的' : ''}。名字对不上，它就不回应`, data: '热点只回应找它自己、或者找「所有网络」的探测请求', part: k.wifi });
        const said = [...sim.events].reverse().find((e) => e.kind === 'serial' && !e.error) as any;
        if (said) stepsOut.push({ t: said.t, lane: 'code', kind: 'broken', text: '等了几秒，没有网络回应，程序判断没连上', data: said.text, file: firmware?.file, line: lineOf(/isconnected\s*\(/) });
      }
    } else if (c.glow && lit.length) {
      // 没有元件损坏，灯就是不亮：顺着回路找断在哪、或者电流从哪抄了近路
      const led = diagram.parts.find((p) => p.id === c.light)!, m = defs[led.type].model, na = sim.net.netOf(`${led.id}:${m.a}`), nk = sim.net.netOf(`${led.id}:${m.k}`), s = sim.solution();
      const isBoard = (t: string) => !!defs[diagram.parts.find((p) => p.id === t.split(':')[0])?.type ?? '']?.breadboard;
      const others = (n: string) => (sim.net.nets[n] ?? []).filter((t) => !isBoard(t) && !t.startsWith(led.id + ':'));
      const hole = (pin: string) => led.at?.[pin]?.split(':')[1] ?? '?', bat = diagram.parts.find((p) => defs[p.type]?.model?.kind === 'battery');
      if (bat) stepsOut.push({ t: 0, lane: 'circuit', kind: 'trigger', text: `电池盒给出 ${defs[bat.type].model.volts}V。电流要从正极出发，一路经过元件，回到负极，形成一个圈，灯才会亮`, part: bat.id });
      if (na === nk) stepsOut.push({ t: 0, lane: 'board', kind: 'path', broken: true, text: `LED 的两只脚插在 ${hole(m.a)} 和 ${hole(m.k)}：这两个孔在同一列，面包板里面是同一条金属片。电流直接从金属片走了，不经过 LED`, data: '同一条金属片上的孔 = 已经用导线连在一起', part: led.id });
      else if (!others(na).length || !others(nk).length) { const open = !others(na).length ? m.a : m.k; stepsOut.push({ t: 0, lane: 'board', kind: 'path', broken: true, text: `LED 的${open === m.a ? '长脚（正极）' : '短脚（负极）'}插在 ${hole(open)}，这条金属片上没有接别的东西：回路在这里断开了`, data: '要有别的元件或导线也插在这一列的孔里', part: led.id }); }
      else if ((s.v[nk] ?? 0) - (s.v[na] ?? 0) > 0.5) stepsOut.push({ t: 0, lane: 'circuit', kind: 'path', broken: true, text: 'LED 接反了：它只让电流从长脚（正极）流向短脚（负极）。现在短脚那边的电压更高，电流过不去', data: `长脚 ${fmt(s.v[na] ?? 0, 'V')}，短脚 ${fmt(s.v[nk] ?? 0, 'V')}`, part: led.id });
      else stepsOut.push({ t: 0, lane: 'circuit', kind: 'path', broken: true, text: '从电池正极到负极的这一圈没有接通：顺着导线一段一段看，哪两个该连的地方没插在同一条金属片上', part: led.id });
      stepsOut.push({ t: 0.05, lane: 'circuit', kind: 'reading', text: `流过 LED 的电流是 ${fmt(Math.max(0, s.i[led.id] ?? 0), 'A')}`, data: '大约 1mA 以上才看得出亮，这颗灯额定 20mA', part: led.id });
    } else if (sim.events.some((e) => e.kind === 'i2c' && !e.ok && e.why)) {
      // I2C 上找不到器件：程序怎么配的总线 → 接线上哪里不对 → 程序在哪一行因此出错
      const src = firmware?.source?.split('\n') ?? [], lineOf = (re: RegExp) => { const k = src.findIndex((l) => re.test(l.replace(/#.*$/, ''))); return k < 0 ? undefined : k + 1; };
      const bad = sim.events.find((e) => e.kind === 'i2c' && !e.ok && e.why) as any, cfg = lineOf(/\bI2C\s*\(/);
      const errs = sim.events.filter((e) => e.kind === 'serial' && e.error) as any[], at = errs.map((e) => /File "<stdin>", line (\d+)/.exec(e.text)).filter(Boolean).at(-1), errLine = at ? +at![1] : undefined;
      stepsOut.push({ t: 0, lane: 'code', kind: 'trigger', text: '程序在这里说了 I2C 用哪两个引脚', file: cfg ? firmware?.file : undefined, line: cfg });
      stepsOut.push({ t: bad.t, lane: 'circuit', kind: 'path', broken: true, text: bad.why, part: bad.part });
      stepsOut.push({ t: bad.t, lane: 'board', kind: 'reading', text: `板子在总线上喊地址 0x${bad.addr.toString(16)}，没有器件应答`, data: '应答（ACK）= 器件把数据线拉低一下，表示「我在」', part: bad.part });
      if (crashed) stepsOut.push({ t: crashed.t, lane: 'code', kind: 'broken', text: '程序接着去用这个器件，出错停下了', data: errs.at(-1)?.text, file: errLine ? firmware?.file : undefined, line: errLine });
    } else if (c.stray?.length || c.each_press) {
      // 没有元件损坏，是行为不对。最常见的原因：输入脚悬空，读到的是噪声
      const src = firmware?.source?.split('\n') ?? [], lineOf = (re: RegExp) => { const k = src.findIndex((l) => re.test(l.replace(/#.*$/, ''))); return k < 0 ? undefined : k + 1; };
      const ts = c.stray?.[0] ?? c.bad?.[0] ?? 0;
      const fl = sim.events.find((e): e is Extract<SimEvent, { kind: 'floating' }> => e.kind === 'floating' && e.floating);
      if (fl) {
        const o = sim.net.owner[fl.id], gpio = o?.gpio, pin = pinLabel(o?.pin ?? fl.id), cfg = lineOf(new RegExp(`Pin\\(\\s*${gpio}\\s*,\\s*Pin\\.IN\\s*\\)`));
        const comp = sim.circuit.comp(fl.id) as any, onNode = (sim.net.nets[comp.node] ?? []).filter((t) => t !== fl.id && !t.startsWith('bb:') && !t.includes(':g')).map((t) => nameOf(t.split(':')[0]));
        stepsOut.push({ t: fl.t, lane: 'code', kind: 'trigger', text: `程序把 ${pin} 设成输入，没有开上拉也没有开下拉`, file: cfg ? firmware?.file : undefined, line: cfg, part: fl.id });
        stepsOut.push({ t: fl.t, lane: 'circuit', kind: 'path', broken: true, text: `按键松开的时候，${pin} 这个节点既没接到电源也没接到地：它是悬空的`, data: onNode.length ? `这个节点上只有：${[...new Set(onNode)].join('、')}` : undefined, part: fl.id });
        const noise = [...sim.events].reverse().find((e): e is Extract<SimEvent, { kind: 'input' }> => e.kind === 'input' && e.id === fl.id && e.floating && e.t <= ts + 1e-6 && e.level === 0) ?? sim.events.find((e): e is Extract<SimEvent, { kind: 'input' }> => e.kind === 'input' && e.id === fl.id && e.floating);
        if (noise) stepsOut.push({ t: noise.t, lane: 'board', kind: 'reading', text: `悬空的输入读到的是周围的干扰，一会儿是 1 一会儿是 0。这一刻读成了 ${noise.level}`, data: `没有人按按键`, part: fl.id });
        if (c.stray?.length) { const flip = lineOf(/\.value\(\s*not\b|\.toggle\(|\.value\(\s*1\s*-/); stepsOut.push({ t: ts, lane: 'code', kind: 'broken', text: '程序以为按键被按下了，把灯翻了一次', file: flip ? firmware?.file : undefined, line: flip }); }
      }
      if (crashed) stepsOut.push({ t: crashed.t, lane: 'code', kind: 'broken', text: '程序出错停下了', data: sim.events.filter((e) => e.kind === 'serial' && e.error).map((e: any) => e.text).slice(-2).join(' / ') });
    }
    stepsOut.push({ t: scenario.run, lane: 'result', kind: 'end', end: true, text: `${text(lesson.promises.find((p: any) => p.id === c.promise)?.text) ?? c.promise}：没做到`, data: c.detail });
    chains.push({ promise: c.promise, steps: stepsOut });
  }
  return { pass: checks.every((c) => c.pass), checks, events: sim.events, chains, seconds: scenario.run, lights, state, preflight, serial: sim.events.filter((e) => e.kind === 'serial' || e.kind === 'serial-in').map((e: any) => ({ t: e.t, text: e.text, error: !!e.error, sent: e.kind === 'serial-in' || undefined })), bootSeconds: sim.bootSeconds };
}
