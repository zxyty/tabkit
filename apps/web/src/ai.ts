// AI 老师的页面这一侧：聊天面板，加上它的「手和眼」。
// 服务器上的模型每调用一个工具，任务就经长轮询到这里，在学生眼前这块面包板上执行，再把结果交回去。
import { fmt } from '../../../packages/circuit/src/index.ts';
import type { Diagram, Netlist, PartDef } from '../../../packages/board/src/index.ts';
import type { Op, Run } from '../../../packages/lessons-sdk/src/index.ts';

export type AiCtx = {
  lesson: any; defs: Record<string, PartDef>;
  /** 板子上现在的程序 */
  code: () => string; codeFile: string;
  /** 这一课的程序能不能改（MicroPython 可以；Arduino 的还没有编译服务） */
  editable: boolean;
  /** 用另一份程序在后台试跑，不动工作台 */
  dryRunCode: (code: string) => Promise<Run>;
  setCode: (code: string) => void;
  /** 学生自己的电路和它最近一次通电（演示期间也是学生的，不是演示的） */
  mine: () => { diagram: Diagram; run: Run | null; net: Netlist; pre: any[] };
  /** 现在工作台上放着的那次运行（可能是演示） */
  shown: () => { run: Run | null; net: Netlist; cursor: number };
  /** 展开高层操作、检查能不能做、有没有悬空的脚；通过就给出展开后的操作、改后的接线图和节点 */
  plan: (raw: any[]) => { error: string } | { ops: Op[]; diagram: Diagram; nodes: string[] };
  /** 在后台试跑一份接线图，不动工作台 */
  dryRun: (d: Diagram) => Promise<Run>;
  apply: (ops: Op[]) => void;
  start: () => Promise<Run | null>;
  demo: (ops: Op[], say: string) => Promise<Run>;
  point: (target: string, t?: number) => string | null;
  hintLevel: () => number;
};
const T = (x: any) => (x && typeof x === 'object' ? x['zh-CN'] ?? Object.values(x)[0] : x) as string;
const esc = (s: any) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/^\s*[-*] /gm, '• ').replace(/^#+ (.*)$/gm, '<b>$1</b>').replace(/\n/g, '<br>');
const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };

const round = (x: number, d = 4) => +x.toFixed(d);
function summarize(run: Run | null) {
  if (!run) return null;
  const rd = run.events.filter((e) => e.kind === 'reading') as any[], peak: Record<string, string> = {};
  for (const e of rd) for (const [id, i] of Object.entries(e.i as Record<string, number>)) if (Math.abs(i) > 1e-4 && (!peak[id] || Math.abs(i) > parseFloat(peak[id]))) peak[id] = String(Math.abs(i));
  return {
    seconds: run.seconds, passed: run.pass,
    requirements: run.checks.map((c) => ({ id: c.promise, pass: c.pass, detail: c.detail })),
    damage: run.events.filter((e) => e.kind === 'damage').map((e: any) => ({ t: round(e.t, 3), part: e.id, becomes: e.becomes, why: e.text })),
    button_presses: run.events.filter((e: any) => e.kind === 'press' && e.pressed).map((e: any) => ({ t: round(e.t, 2), button: e.id })),
    floating_inputs: [...new Set(run.events.filter((e: any) => e.kind === 'floating' && e.floating).map((e: any) => e.id))],
    serial_output: run.serial.slice(-12).map((s) => (s.error ? '[error] ' : '') + s.text),
    wifi_air_log: (() => { const out: string[] = []; for (const e of run.events as any[]) if (e.kind === 'wifi') { const line = `${e.dir === 'rx' ? 'board→AP' : 'AP→board'} ${e.what}`; if (!out.some((l) => l.endsWith(line))) out.push(`${round(e.t, 2)}s ${line}`); } return out.slice(0, 16); })(),
    sensors: run.events.some((e: any) => e.kind === 'env') ? { room_changes: (run.events as any[]).filter((e) => e.kind === 'env').map((e) => ({ t: round(e.t, 2), temp: e.temp, humidity: e.humidity })), times_read: (run.events as any[]).filter((e) => e.kind === 'measure').map((e) => ({ t: round(e.t, 2), temp: e.temp })).slice(0, 12), gateway_received: (run.events as any[]).filter((e) => e.kind === 'wifi' && e.code === 'http-200' && e.body != null).map((e) => ({ t: round(e.t, 2), body: e.body })).slice(0, 12) } : undefined,
    part_changes: (run.events as any[]).filter((e) => e.kind === 'attr' || e.kind === 'state').slice(0, 24).map((e) => (e.kind === 'attr' ? { t: round(e.t, 2), part: e.id, set: e.attr, to: e.value } : { t: round(e.t, 2), part: e.id, active: e.on })),
    i2c: run.events.filter((e: any) => e.kind === 'i2c').slice(0, 4).map((e: any) => ({ t: round(e.t, 3), address: '0x' + e.addr.toString(16), answered: e.ok, why_not: e.why })),
    screens: Object.fromEntries([...new Set(run.events.filter((e: any) => e.kind === 'screen').map((e: any) => e.id))].map((id) => { const fr = run.events.filter((e: any) => e.kind === 'screen' && e.id === id) as any[]; return [id, { refreshes: fr.length, display_on: fr.at(-1).on, lit_pixels: fr.at(-1).lit }]; })),
    peak_current: Object.fromEntries(Object.entries(peak).map(([id, i]) => [id, fmt(+i, 'A')])),
    evidence_chain: run.chains[0]?.steps.map((s) => ({ t: round(s.t, 3), where: s.lane, text: s.text, data: s.data, line: s.line, broken_link: s.broken || s.kind === 'broken' || undefined })),
  };
}

export function setupAI(ctx: AiCtx) {
  const sid = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).replace(/[^\w-]/g, '').slice(0, 32);
  const chat = document.getElementById('chat')!, form = document.getElementById('ask') as HTMLFormElement, input = document.getElementById('askText') as HTMLTextAreaElement, btn = document.getElementById('askBtn') as HTMLButtonElement, dot = document.getElementById('aiDot')!;
  let busy = false, available = false;
  fetch('/agent/info?sid=' + sid).then((r) => r.json()).then((i) => { available = !!i.key; document.getElementById('aiInfo')!.textContent = i.key ? `模型 ${i.model} · 密钥只在服务器上` : '服务器上没有配置模型密钥，AI 老师不可用。'; btn.disabled = !available; if (available) poll(); })
    .catch(() => { document.getElementById('aiInfo')!.textContent = 'AI 老师的服务没有开。'; });

  const TOOLS: Record<string, (a: any) => Promise<any> | any> = {
    look_at_bench() {
      const { diagram, run, net, pre } = ctx.mine(), L = ctx.lesson;
      const nets = Object.entries(net.nets).map(([n, ts]) => [n === '0' ? 'GND' : n, ts.filter((t) => !/^bb\d*:/.test(t))] as const).filter(([, ts]) => ts.length).map(([n, ts]) => `${n}: ${ts.join(', ')}`);
      return {
        lesson: { title: T(L.title), learn: L.learn, requirements: L.promises.map((p: any) => ({ id: p.id, text: T(p.text) })), scenario: T(L.scenarios[0].name) },
        box: L.box.filter((b: any) => ctx.defs[b.part]?.model).map((b: any) => ({ type: b.part, attrs: b.attrs, left: (b.count ?? 1) - diagram.parts.filter((p) => p.type === b.part).length })),
        parts: diagram.parts.map((p) => ({ id: p.id, type: p.type, name: T(ctx.defs[p.type]?.name), attrs: p.attrs, pins_in_holes: p.at, ratings: ctx.defs[p.type]?.ratings && Object.fromEntries(Object.entries(ctx.defs[p.type].ratings).map(([k, r]: any) => [k, fmt(r.value, r.unit)])) })),
        board: (() => { const b = diagram.parts.find((p) => ctx.defs[p.type]?.mcu), d = b && ctx.defs[b.type]; return d ? { id: b!.id, name: T(d.name), chip: d.mcu.chip, gpio_high_volts: d.gpio.vhigh, gpio_output_resistance_ohms: d.gpio.rout ?? d.gpio.rout_by_drive_ma, gpio_limits: Object.fromEntries(Object.entries(d.gpio.ratings).map(([k, r]: any) => [k, fmt(r.value, r.unit)])), input_thresholds: d.gpio.thresholds, internal_pull_ohms: d.gpio.pull?.up_ohms, pins_in_holes: b!.at && Object.fromEntries(Object.entries(b!.at).map(([pin, hole]) => [d.pins.find((x: any) => x.id === pin)?.label ?? pin, hole]).filter(([label]) => !/^(GND|3V3|5V|RST)$/.test(String(label)))) } : null; })(),
        program: { file: ctx.codeFile, language: ctx.codeFile.endsWith('.py') ? 'MicroPython' : 'Arduino C++', can_be_changed: ctx.editable },
        wires: diagram.wires.map((w) => `${w.id}: ${w.from} -> ${w.to}`),
        nodes: nets,
        pre_power_check: pre.length ? pre.map((p) => `${p.id}: would reach ${fmt(p.value, p.over.startsWith('v') ? 'V' : 'A')}, rated ${fmt(p.rated, p.over.startsWith('v') ? 'V' : 'A')}`) : 'nothing would exceed its rating',
        last_run: summarize(run) ?? 'not powered on yet',
        hints_the_student_has_opened: ctx.hintLevel(),
      };
    },
    measure({ target, t }: { target: string; t?: number }) {
      const { run, net, cursor } = ctx.shown(); if (!run) return { ok: false, error: 'not powered on yet: use run first' };
      const at = t ?? cursor, rd = run.events.filter((e) => e.kind === 'reading') as any[]; let r: any = null; for (const e of rd) { if (e.t > at) break; r = e; }
      if (!r) return { ok: false, error: 'no reading at that time' };
      const dmg = run.events.filter((e: any) => e.kind === 'damage' && e.t <= at && e.id === target).map((e: any) => e.becomes)[0];
      const c: any = net.comps.find((x) => x.id === target);
      if (c?.kind === 'diode') return { ok: true, t: at, part: target, state: dmg ?? 'ok', volts_across: fmt(r.v[c.a] - r.v[c.k], 'V'), current: fmt(r.i[target], 'A'), rated_current: fmt(c.ratings?.if_max?.value ?? 0, 'A') };
      if (c?.kind === 'resistor') return { ok: true, t: at, part: target, volts_across: fmt(Math.abs(r.v[c.a] - r.v[c.b]), 'V'), current: fmt(Math.abs(r.i[target]), 'A'), power: fmt(r.i[target] ** 2 * c.ohms, 'W') };
      if (c?.kind === 'pin' || c?.kind === 'vsource') return { ok: true, t: at, terminal: target, volts: fmt(r.v[c.kind === 'pin' ? c.node : c.a] ?? 0, 'V'), current_out: fmt(Math.abs(r.i[target] ?? 0), 'A') };
      try { const n = net.netOf(target); return { ok: true, t: at, terminal: target, node: n === '0' ? 'GND' : n, volts: fmt(r.v[n] ?? 0, 'V') }; } catch { return { ok: false, error: `no part or terminal called ${target}` }; }
    },
    read_code() { return { file: ctx.codeFile, code: ctx.code().split('\n').map((l, i) => `${String(i + 1).padStart(2)}  ${l}`).join('\n') }; },
    async propose_code({ find, replace, why }: { find: string; replace: string; why: string }) {
      if (!ctx.editable) return { ok: false, error: 'the program of this lesson cannot be changed here' };
      const cur = ctx.code(), n = cur.split(find).length - 1;
      if (n !== 1) return { ok: false, error: n ? `"find" matches ${n} places; give a longer snippet that matches exactly one` : '"find" is not in the program; call read_code and copy the text exactly' };
      const next = cur.replace(find, replace), dry = await ctx.dryRunCode(next);
      if (!dry.pass) return { ok: false, error: 'not shown to the student: a dry run with this change does not meet the lesson requirements. Fix the change and propose again.', dry_run: summarize(dry) };
      return new Promise((resolve) => {
        const done = (accepted: boolean) => { card.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true)); card.classList.add(accepted ? 'yes' : 'no'); card.append(el('small', {}, accepted ? '已经按这个改了' : '没有改')); if (accepted) ctx.setCode(next); resolve({ ok: true, accepted, note: accepted ? 'the program was changed. A dry run of it met all requirements; the student has not powered it on yet' : 'the student declined' }); };
        const card = el('div', { class: 'propose' }, el('b', {}, 'AI 老师想改你的程序'), el('p', {}, why), el('pre', { class: 'diff' }, el('div', { class: 'del' }, '− ' + find), el('div', { class: 'add' }, '+ ' + replace)),
          el('div', { class: 'btns' }, el('button', { class: 'small primary', onclick: () => done(true) }, '好，改吧'), el('button', { class: 'small', onclick: () => done(false) }, '先不改，我自己来')));
        chat.append(card); chat.scrollTop = 1e9; notify();
      });
    },
    point({ target, t }: { target: string; t?: number }) { const err = ctx.point(target, t); return err ? { ok: false, error: err } : { ok: true }; },
    async run() { const r = await ctx.start(); return r ? { ok: true, result: summarize(r) } : { ok: false, error: 'could not run now' }; },
    async demo({ ops, say }: { ops: any[]; say: string }) { const p = ctx.plan(ops); if ('error' in p) return { ok: false, error: p.error }; const r = await ctx.demo(p.ops, say); return { ok: true, note: 'the student is watching this demo; their own circuit is unchanged', circuit_in_demo: p.nodes, result: summarize(r) }; },
    async propose_change({ ops: raw, why }: { ops: any[]; why: string }) {
      const p = ctx.plan(raw); if ('error' in p) return { ok: false, error: p.error };
      // 先在后台试跑：达不到这一课的要求就不给学生看，退回去重想
      const dry = await ctx.dryRun(p.diagram);
      if (!dry.pass) return { ok: false, error: 'not shown to the student: a dry run of this change does not meet the lesson requirements. Fix the change and propose again.', circuit_after_change: p.nodes, dry_run: summarize(dry) };
      const ops = p.ops;
      return new Promise((resolve) => {
        const say = (o: Op) => o.op === 'move_part' ? `把 ${o.id} 挪到（${Object.values(o.at).map((h) => h.replace(/^bbd*:/, '')).join(' – ')}）` : o.op === 'add_part' ? `加一个${o.part.type === 'resistor' ? ` ${fmt(+(o.part.attrs?.ohms ?? 220), 'Ω')} 电阻` : T(ctx.defs[o.part.type]?.name)}（${Object.values(o.part.at ?? {}).map((h) => h.replace('bb:', '')).join(' – ')}）` : o.op === 'move_wire' ? `把导线 ${o.wire} 的一头挪到 ${o.to.replace('bb:', '孔 ')}` : o.op === 'remove_part' ? `拿掉 ${o.id}` : o.op === 'add_wire' ? `加一根线：${o.wire.from} → ${o.wire.to}` : o.op === 'remove_wire' ? `拔掉导线 ${o.id}` : `把 ${o.id} 的 ${o.attr} 改成 ${o.value}`;
        const done = (accepted: boolean) => { card.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true)); card.classList.add(accepted ? 'yes' : 'no'); card.append(el('small', {}, accepted ? '已经按这个改了' : '没有改')); if (accepted) ctx.apply(ops); resolve({ ok: true, accepted, circuit_after_change: p.nodes, note: accepted ? 'applied to the student\'s circuit. A dry run of it met all requirements; the student has not powered it on yet' : 'the student declined' }); };
        const card = el('div', { class: 'propose' }, el('b', {}, 'AI 老师想改你的电路'), el('p', {}, why), el('ul', {}, ...ops.map((o) => el('li', {}, say(o)))),
          el('div', { class: 'btns' }, el('button', { class: 'small primary', onclick: () => done(true) }, '好，改吧'), el('button', { class: 'small', onclick: () => done(false) }, '先不改，我自己来')));
        chat.append(card); chat.scrollTop = 1e9; notify();
      });
    },
  };
  async function poll() {
    for (;;) {
      try {
        const r = await fetch('/agent/poll?sid=' + sid);
        if (r.status === 204) continue;
        if (!r.ok) { await new Promise((x) => setTimeout(x, 3000)); continue; }
        const job = await r.json(); let result;
        try { result = await (TOOLS[job.name] ?? (() => ({ ok: false, error: 'unknown tool' })))(job.args ?? {}); } catch (e: any) { result = { ok: false, error: String(e?.message ?? e).slice(0, 300) }; }
        await fetch('/agent/result?sid=' + sid, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: job.id, result }) });
      } catch { await new Promise((x) => setTimeout(x, 3000)); }
    }
  }
  const notify = () => { if (document.querySelector('[data-rp="ai"]')?.hasAttribute('hidden')) dot.hidden = false; };
  const NAMES: Record<string, string> = { look_at_bench: '看工作台', measure: '测量', read_code: '读程序', point: '指给你看', run: '通电', demo: '做演示', propose_change: '提出改动', propose_code: '提出改程序' };
  async function ask(text: string) {
    if (busy || !text.trim()) return;
    if (!available) { chat.append(el('div', { class: 'msg ai err' }, 'AI 老师现在不可用。')); return; }
    busy = true; btn.disabled = true; document.getElementById('hello')!.hidden = true;
    chat.append(el('div', { class: 'msg me' }, text));
    const steps = el('div', { class: 'steps' }); chat.append(steps); chat.scrollTop = 1e9;
    try {
      const r = await fetch('/agent/chat?sid=' + sid, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
      const reader = r.body!.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let k; while ((k = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, k); buf = buf.slice(k + 1); if (!line) continue;
          const m = JSON.parse(line);
          if (m.type === 'tool') steps.append(el('span', { class: 'tool' }, NAMES[m.name] ?? m.name, m.args?.target ? ` ${m.args.target}` : m.args?.say ? `：${m.args.say}` : ''));
          else if (m.type === 'answer') { const d = el('div', { class: 'msg ai' }); d.innerHTML = md(m.text); chat.append(d); notify(); }
          else if (m.type === 'error') chat.append(el('div', { class: 'msg ai err' }, '出错：' + m.text));
          chat.scrollTop = 1e9;
        }
      }
    } catch (e: any) { chat.append(el('div', { class: 'msg ai err' }, '出错：' + e.message)); }
    busy = false; btn.disabled = false; chat.scrollTop = 1e9;
  }
  form.onsubmit = (e) => { e.preventDefault(); const t = input.value; input.value = ''; ask(t); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  document.getElementById('quick')!.replaceChildren(...(ctx.lesson.id.includes('sensor') ? ['为什么温度变了，上报的数没变？', '传感器是怎么把温度变成数字的？', 'POST 和 GET 有什么不一样？', '帮我改好'] : ctx.lesson.id.includes('wpa') ? ['密码明明差不多，为什么连不上？', '密码会不会被别人在空中听到？', '四次握手是在干什么？', '帮我改好'] : ctx.lesson.id.includes('http') ? ['404 是什么意思？', '为什么灯不亮？', 'requests.get 做了哪些事？', '帮我改好'] : ctx.lesson.id.includes('wifi') ? ['为什么扫得到却连不上？', 'SSID 是什么？', '连上 Wi-Fi 要经过哪几步？', '帮我改好'] : ctx.lesson.id.includes('oled') ? ['屏幕为什么不亮？', 'I2C 的两根线各是干什么的？', '帮我看看是线接错了还是程序写错了', '帮我改好'] : ctx.editable ? ['没人按，灯为什么自己在变？', '什么叫悬空？上拉电阻是干什么的？', '帮我看看程序哪里不对', '帮我改好'] : ['我的 LED 为什么烧了？', '为什么一定要串电阻？', '帮我看看现在接得对不对', '电阻换成 10kΩ 会怎样？演示给我看']).map((q) => el('button', { onclick: () => ask(q) }, q)));
  return { ask, get busy() { return busy; }, tools: TOOLS, get available() { return available; } };
}
