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
    else if (o.op === 'add_wire') d.wires.push(o.wire);
    else if (o.op === 'remove_wire') d.wires = d.wires.filter((w) => w.id !== o.id);
    else if (o.op === 'set_attr') { const p = d.parts.find((x) => x.id === o.id); if (!p) throw new Error(`没有元件 ${o.id}`); (p.attrs ??= {})[o.attr] = o.value; }
  }
  return d;
}

export function runScenario({ lesson, scenario, diagram: given, defs, firmware }: { lesson: any; scenario: any; diagram: Diagram; defs: Record<string, PartDef>; firmware?: Firmware }): Run {
  // 通电中途会改元件的属性（旋钮、光照……），改的是这一次通电自己的副本：传进来的接线图不动，下一次通电还从同样的起点开始
  const diagram: Diagram = JSON.parse(JSON.stringify(given));
  const sim = new Sim({ diagram, defs, firmware });
  const preflight = sim.circuit.preflight();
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
  const steps = Math.round(scenario.run / sim.dt);
  for (let k = 0; k < steps; k++) {
    while (todo.length && todo[0].t <= sim.t + 1e-9) { const a = todo.shift()!; sim.press(a.id, a.pressed); }
    while (env.length && env[0].at <= sim.t + 1e-9) { const e = env.shift()!; if (e.attr != null) { if (diagram.parts.some((p) => p.id === e.set)) sim.setAttr(e.set, e.attr, e.value); } else if (sim.sensors.has(e.set)) sim.setEnv(e.set, { temp: e.temp, humidity: e.humidity }); }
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
      return { ...x, pass: i >= lo && i <= hi, amps: i, detail: !lit.length ? '板上没有 LED' : i < 1e-4 ? 'LED 没有亮：流过它的电流是 0' : i < lo ? `LED 只有一点点亮：电流 ${fmt(i, 'A')}，至少要 ${fmt(lo, 'A')}` : i > hi ? `电流 ${fmt(i, 'A')}，超过了 ${fmt(hi, 'A')}` : `LED 亮着，电流 ${fmt(i, 'A')}` };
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
      return { ...x, pass: ons >= x.toggles[0] && ons <= x.toggles[1], count: ons, detail: `亮了 ${ons} 次（要求 ${x.toggles[0]}–${x.toggles[1]} 次）` };
    }
    if (x.says != null) {                                                 // 串口里出现过这段字
      const hit = sim.events.find((e) => e.kind === 'serial' && !e.error && e.text.includes(String(x.says))) as any;
      return { ...x, pass: !!hit, detail: hit ? `第 ${hit.t.toFixed(1)} 秒串口打印了「${hit.text.slice(0, 40)}」` : !sim.events.some((e) => e.kind === 'serial') ? '串口一个字都没打印' : `串口里没有出现过「${x.says}」` };
    }
    if (x.active != null) {                                               // 第 at 秒时这个元件在工作（灯亮着、蜂鸣器响着……），或者（is = false）没动
      const part = diagram.parts.find((p) => p.id === x.active), want = x.is !== false, label = part ? nameOf(part.id) : x.active;
      if (!part) return { ...x, pass: false, detail: `板上没有 ${x.active} 这个元件` };
      if (x.at > scenario.run) return { ...x, pass: false, detail: `通电只有 ${scenario.run} 秒，到不了第 ${x.at} 秒` };
      const chans = Object.keys(lights).filter((k) => k === x.active || k.startsWith(x.active + '#'));
      const on = chans.length ? chans.some((k) => (lights[k].filter(([t]) => t <= x.at + 1e-9).at(-1)?.[1] ?? 0) > 0.05) : !!(sim.events.filter((e) => e.kind === 'state' && e.id === x.active && e.t <= x.at + 1e-9).at(-1) as any)?.on;
      const dead = Object.entries(state).some(([k, v]) => (k === x.active || k.startsWith(x.active + '#')) && v !== 'ok');
      return { ...x, pass: on === want, on, detail: dead ? `${label}已经坏了` : `第 ${x.at} 秒时${label}${on ? (chans.length ? '亮着' : '在工作') : (chans.length ? '没亮' : '没有动')}` };
    }
    if (x.damaged) { const bad = Object.entries(state).filter(([, s]) => s !== 'ok').map(([id]) => id), dead = x.running && crashed; return { ...x, pass: bad.length === 0 && !dead, bad, detail: bad.length ? `损坏：${bad.map(nameOf).join('、')}` : dead ? '程序出错停下了' : x.running ? '程序一直在跑，没有元件损坏' : '没有元件损坏' }; }
    return { ...x, pass: false, detail: '不认识的检查' };
  });

  // 证据链：每个损坏事件，从「哪个引脚输出了什么」到「后果」
  const chains: Chain[] = [];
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
