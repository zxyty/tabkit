// 第 1 课的页面：3D 工作台上接线 → 通电（真固件 + 电路求解）→ 回放 → 「为什么」证据链 → 提示 / 修好 → 过关。
import { createScene, terminalPos, type Moment } from './scene.ts';
import { buildNetlist, type Diagram, type PartDef } from '../../../packages/board/src/index.ts';
import { Circuit, fmt } from '../../../packages/circuit/src/index.ts';
import { applyOps, type Op, type Run, type Step } from '../../../packages/lessons-sdk/src/index.ts';
import lesson from '../../../lessons/01-light-an-led/lesson.json';
import startDiagram from '../../../lessons/01-light-an-led/start.json';
import source from '../../../lessons/01-light-an-led/blink.ino?raw';
import hex from '../../../lessons/01-light-an-led/blink.hex?raw';

const defs = Object.fromEntries(Object.entries(import.meta.glob('../../../parts/*/part.json', { eager: true, import: 'default' })).map(([, d]: any) => [d.id, d])) as Record<string, PartDef>;
const $ = (id: string) => document.getElementById(id)!;
const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };
const esc = (s: any) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const T = (x: any) => (x && typeof x === 'object' ? x['zh-CN'] ?? Object.values(x)[0] : x) as string;
function toast(text: string, ms = 3200) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout((toast as any).h); (toast as any).h = setTimeout(() => { t.hidden = true; }, ms); }

// ── 状态 ────────────────────────────────────────────────
let diagram: Diagram = structuredClone(startDiagram) as Diagram;
let run: Run | null = null, busy = false, cursor = 0, playing = false, burned = new Set<string>();
let selected: { part?: string; wire?: string } | null = null;
let arming: null | { kind: 'wire'; wire: string; end: 'from' | 'to' } | { kind: 'part'; type: string; attrs: Record<string, any> } = null;
let hintLevel = 0, rightTab = 'why', uid = 1;
const scenario = (lesson as any).scenarios[0];
const firmware = { hex, source, file: 'blink.ino' };

const scene = createScene($('scene') as HTMLCanvasElement, { defs, onPick });
$('lessonTitle').textContent = T((lesson as any).title);
$('views').replaceChildren(...[['desk', '桌面'], ['board', '面包板'], ['top', '俯视']].map(([v, t], i) => el('button', { 'data-v': v, 'aria-pressed': String(i === 0), onclick: (e: Event) => { scene.view(v); document.querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, t)));

// ── 网表和预检（每次改线都立刻重算，不用通电）──────────────
let net = buildNetlist(diagram, defs), pre: ReturnType<Circuit['preflight']> = [];
const partName = (id: string) => { const o = net.owner[id], p = diagram.parts.find((x) => x.id === (o?.part ?? id)); return !p ? id : o?.pin ? `${T(defs[p.type].name)} 的 ${o.pin}` : T(defs[p.type].name); };
function relink() {
  net = buildNetlist(diagram, defs);
  try { pre = new Circuit(structuredClone(net.comps)).preflight(); } catch { pre = []; }
  scene.build(diagram);
}
/** 一根导线上的电流：这个节点上电流最大的那个元件的电流 */
function wireAmps(i: Record<string, number>) {
  const out: Record<string, number> = {};
  for (const w of diagram.wires) {
    const n = net.netOf(w.from); let best = 0;
    for (const c of net.comps as any[]) if ([c.a, c.b, c.k, c.node].includes(n) && Math.abs(i[c.id] ?? 0) > Math.abs(best)) best = i[c.id];
    out[`wire:${w.id}`] = best;
  }
  return out;
}

// ── 运行：后台线程跑完整个情景，再回放 ───────────────────
const worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
let jobId = 0;
function simulate(): Promise<Run> {
  return new Promise((resolve, reject) => {
    const id = ++jobId, on = ({ data }: MessageEvent) => { if (data.id !== id) return; worker.removeEventListener('message', on); data.error ? reject(new Error(data.error)) : resolve(data.run); };
    worker.addEventListener('message', on);
    worker.postMessage({ id, job: { lesson, scenario, diagram, defs, firmware } });
  });
}
async function start() {
  if (busy) return;
  busy = true; cancelArm(); render();
  try { run = await simulate(); cursor = 0; burned = new Set(); playing = true; if (!run.pass) setRight('why'); }
  catch (e: any) { toast('运行出错：' + e.message, 6000); }
  busy = false; render();
}
$('run').onclick = start;
$('reset').onclick = () => { diagram = structuredClone(startDiagram) as Diagram; run = null; cursor = 0; playing = false; hintLevel = 0; selected = null; relink(); render(); };
$('play').onclick = () => { if (!run) return; if (cursor >= run.seconds - 0.01) { cursor = 0; burned = new Set(); } playing = !playing; render(); };

// 光标所在时刻的样子
const atT = <E extends { t: number }>(list: E[], t: number) => { let v: E | null = null; for (const e of list) { if (e.t > t) break; v = e; } return v; };
function momentAt(t: number): Moment & { reading: any; damaged: any[] } {
  const m = { light: {} as Record<string, number>, state: {} as Record<string, string>, amps: {} as Record<string, number>, pins: {} as Record<string, 0 | 1>, reading: null as any, damaged: [] as any[] };
  if (!run) return m;
  for (const [id, series] of Object.entries(run.lights)) { let b = 0; for (const [tt, v] of series) { if (tt > t) break; b = v; } m.light[id] = b; }
  for (const e of run.events) { if (e.t > t) break; if (e.kind === 'damage') { m.state[e.id] = e.becomes; m.damaged.push(e); } if (e.kind === 'pin') m.pins[e.id] = e.mode === 'out' ? e.level : 0; }
  m.reading = atT(run.events.filter((e) => e.kind === 'reading') as any[], t);
  if (m.reading) Object.assign(m.amps, m.reading.i, wireAmps(m.reading.i));
  return m;
}
let lastFrame = performance.now();
function tick() {
  const now = performance.now(), dt = (now - lastFrame) / 1000; lastFrame = now;
  if (run && playing) { cursor = Math.min(run.seconds, cursor + dt); if (cursor >= run.seconds) { playing = false; render(); } }
  const m = momentAt(cursor);
  const fresh = m.damaged.find((d) => !burned.has(d.id)); if (fresh) burned.add(fresh.id);
  scene.setMoment(m, playing && fresh ? fresh.id : undefined);
  $('clock').textContent = run ? `${cursor.toFixed(2)} 秒` : '没通电';
  drawScrub(); liveReadout(m); markChain();
  requestAnimationFrame(tick);
}

// ── 左栏：承诺、元件盒、提示 ─────────────────────────────
function renderNav() {
  const P = (lesson as any).promises;
  $('promises').replaceChildren(...P.map((p: any) => { const c = run?.checks.find((x) => x.promise === p.id), s = busy ? 'run' : !c ? 'none' : c.pass ? 'ok' : 'bad';
    return el('div', { class: 'promise ' + s }, el('span', { class: 'cell ' + s }, { ok: '✓', bad: '✕', none: '·', run: '…' }[s]), el('div', {}, el('b', {}, T(p.text)), c ? el('small', {}, c.detail) : null)); }));
  $('goal').textContent = `情景：${T(scenario.name)}。两条都守住就过关。`;
  const kept = run?.checks.filter((c) => c.pass).length ?? 0, n = P.length;
  $('kept').textContent = run ? `${kept} / ${n}` : `— / ${n}`; $('keptSub').textContent = busy ? '正在通电…' : !run ? '还没通电' : run.pass ? '过关了' : `${n - kept} 条没守住`;
  $('score').className = 'score' + (run ? (run.pass ? ' good' : ' bad') : '');
  ($('run') as HTMLButtonElement).disabled = busy; $('run').textContent = busy ? '通电中…' : run ? '再通电一次' : '通电运行';
  $('box').replaceChildren(...(lesson as any).box.filter((b: any) => defs[b.part]?.model).map((b: any) => {
    const used = diagram.parts.filter((p) => p.type === b.part).length, left = (b.count ?? 1) - used, def = defs[b.part];
    const label = b.part === 'resistor' ? `电阻 ${fmt(b.attrs.ohms, 'Ω')}` : `${T(def.name)}`;
    return el('button', { class: 'boxitem' + (arming?.kind === 'part' && arming.type === b.part ? ' on' : ''), disabled: left <= 0 || busy, onclick: () => arm({ kind: 'part', type: b.part, attrs: b.attrs ?? {} }) }, el('i', { class: 'ico ' + b.part }), el('span', {}, label), el('small', {}, `还有 ${left} 个`));
  }));
  const H = (lesson as any).hints;
  $('hints').replaceChildren(...H.slice(0, hintLevel).map((h: any) => el('div', { class: 'hint' }, el('small', {}, `提示 ${h.level}`), el('p', {}, T(h.text)),
    h.point ? el('button', { class: 'small', onclick: () => { scene.focus(h.point); } }, '指给我看') : null,
    h.fix ? el('button', { class: 'small primary', disabled: busy || diagram.parts.some((p) => h.fix.ops.some((o: any) => o.op === 'add_part' && o.part.id === p.id)), onclick: () => edit(h.fix.ops, '已经帮你接上了，通电试试') }, '帮我接上') : null)),
    ...(hintLevel < H.length ? [el('button', { class: 'more', onclick: () => { hintLevel++; renderNav(); } }, hintLevel ? '再给一点提示' : '给我一点提示')] : []));
}

// ── 接线编辑：点导线插头再点孔 = 挪线；点元件盒再点孔 = 放元件 ──
function occupied() { const s = new Set<string>(); for (const p of diagram.parts) for (const h of Object.values(p.at ?? {})) s.add(h); for (const w of diagram.wires) { s.add(w.from); s.add(w.to); } return s; }
function arm(a: NonNullable<typeof arming>) {
  arming = a; scene.armHoles(true, new Set(), occupied());
  $('armbar').hidden = false; $('armText').textContent = a.kind === 'wire' ? '点一个孔，把这头插过去' : `点一个孔放${a.type === 'resistor' ? '电阻的一只脚（另一只脚在右边第 4 个孔）' : ' LED 的长脚（短脚在右边一个孔）'}`;
  renderNav();
}
function cancelArm() { arming = null; scene.armHoles(false); $('armbar').hidden = true; }
$('armCancel').onclick = () => { cancelArm(); renderNav(); };
function edit(ops: Op[], say?: string) {
  try { diagram = applyOps(diagram, ops); } catch (e: any) { toast(e.message); return; }
  run = null; cursor = 0; playing = false; cancelArm(); relink(); render(); if (say) toast(say);
}
function onPick(hit: { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string } | null) {
  if (busy) return;
  if (arming && hit?.hole) {
    const m = /^bb:([a-j])(\d+)$/.exec(hit.hole), busyHoles = occupied();
    if (busyHoles.has(hit.hole)) { toast('这个孔已经插了东西'); return; }
    if (arming.kind === 'wire') { edit([{ op: 'move_wire', wire: arming.wire, end: arming.end, to: hit.hole }]); return; }
    if (!m) { toast('元件要插在中间的孔里（a–j 行）'); return; }
    const def = defs[arming.type], span = arming.type === 'resistor' ? 4 : 1, other = `bb:${m[1]}${+m[2] + span}`;
    if (+m[2] + span > 30 || busyHoles.has(other)) { toast('右边放不下另一只脚，换个孔'); return; }
    const id = `${arming.type === 'resistor' ? 'r' : 'led'}${++uid}`, pins = def.pins.map((p: any) => p.id);
    edit([{ op: 'add_part', part: { id, type: arming.type, attrs: { ...arming.attrs }, at: { [pins[0]]: hit.hole, [pins[1]]: other } } }]);
    return;
  }
  if (hit?.wire && hit.end) { selected = { wire: hit.wire }; arm({ kind: 'wire', wire: hit.wire, end: hit.end }); scene.select(`wire:${hit.wire}`); setRight('part'); return; }
  selected = hit?.part ? { part: hit.part } : hit?.wire ? { wire: hit.wire } : null;
  scene.select(selected?.wire ? `wire:${selected.wire}` : null);
  if (selected) setRight('part'); else renderPart();
}

// ── 右栏 ────────────────────────────────────────────────
function setRight(name: string) { rightTab = name; document.querySelectorAll<HTMLElement>('[data-rt]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.rt === name))); document.querySelectorAll<HTMLElement>('[data-rp]').forEach((p) => { p.hidden = p.dataset.rp !== name; }); renderRight(); }
document.querySelectorAll<HTMLElement>('[data-rt]').forEach((b) => { b.onclick = () => setRight(b.dataset.rt!); });
const LANE: Record<string, [string, string]> = { code: ['程序', '#a993ff'], circuit: ['电路', '#6fd2f5'], board: ['开发板', '#f5b14c'], result: ['结果', '#ff5f72'] };
function chainNow(): Step[] | null { if (!run || run.pass) return null; return (run.chains.find((c) => c.promise === 'alive') ?? run.chains[0])?.steps ?? null; }
function renderWhy() {
  const box = $('why'), steps = chainNow();
  if (steps) {
    box.replaceChildren(el('p', { class: 'sub' }, '从程序做了什么，到元件为什么坏，一环一环看。点任意一环，工作台回到那一刻。'),
      el('div', { class: 'chain' }, ...steps.map((s, i) => { const [lane, color] = LANE[s.lane] ?? [s.lane, '#aaa'];
        const lines = s.file ? source.split('\n') : null, code = lines && s.line ? el('code', {}, ...[s.line - 1, s.line, s.line + 1].filter((n) => n >= 1 && n <= lines.length).map((n) => el('div', { class: n === s.line ? 'hl' : '' }, el('span', { class: 'ln' }, String(n)), lines[n - 1]))) : null;
        return el('button', { class: `step${s.broken || s.kind === 'broken' ? ' broken' : ''}${s.end ? ' end' : ''}`, 'data-i': i, style: `--c:${color}`, onclick: () => { cursor = Math.min(run!.seconds, s.t + (s.kind === 'broken' ? 0.02 : 0.05)); playing = false; if (s.part) { const p = diagram.parts.find((x) => x.id === (net.owner[s.part!]?.part ?? s.part)); const at = p?.at && Object.values(p.at)[0]; if (at) scene.focus(at); } render(); } },
          el('div', { class: 'tm' }, el('em', {}, lane), `第 ${s.t.toFixed(2)} 秒`, s.kind === 'broken' ? el('b', {}, '在这里坏的') : s.broken ? el('b', {}, '问题出在这') : s.end ? el('b', {}, '后果') : null),
          el('div', { class: 'tx' }, s.text), code, s.data ? el('span', { class: 'data' }, s.data) : null); })));
    return;
  }
  if (run?.pass) { box.replaceChildren(el('div', { class: 'okbox' }, el('h3', {}, '过关了'), el('p', {}, 'LED 每秒闪一次，没有元件损坏。'), ...run.checks.map((c) => el('div', { class: 'okline' }, el('b', {}, '✓'), el('span', {}, T((lesson as any).promises.find((p: any) => p.id === c.promise).text)), el('small', {}, c.detail))),
    el('p', { class: 'dim' }, '在时间轴上拖一下，看 LED 亮的时候电流是多少：5V 减去 LED 的 2V，剩下 3V 落在电阻和引脚内阻上，所以电流约 12mA，在额定 20mA 以内。'))); return; }
  // 还没通电：预检
  if (pre.length) box.replaceChildren(el('p', { class: 'sub' }, '还没通电，但按现在的接法可以先算一遍：'), ...pre.map((p) => { const unit = p.over.startsWith('v') ? 'V' : 'A';
    return el('div', { class: 'warn' }, el('b', {}, partName(p.id)), el('p', {}, `通电后会到 ${fmt(p.value, unit)}，它的上限是 ${fmt(p.rated, unit)}。`)); }), el('p', { class: 'dim' }, '想亲眼看看会怎样，就点「通电运行」——虚拟的元件烧了可以重来。'));
  else box.replaceChildren(el('p', { class: 'sub' }, '按现在的接法预检没发现会超额定值的元件。点「通电运行」看看是不是每秒闪一次。'));
}
function markChain() { const steps = chainNow(); if (!steps) return; let best = -1; steps.forEach((s, i) => { if (s.t <= cursor + 1e-6) best = i; }); document.querySelectorAll<HTMLElement>('.step').forEach((e) => e.classList.toggle('on', +e.dataset.i! === best)); }
function renderPart() {
  const box = $('part');
  if (selected?.wire) { const w = diagram.wires.find((x) => x.id === selected!.wire); if (!w) { box.replaceChildren(); return; }
    box.replaceChildren(el('h3', {}, '杜邦线'), el('p', { class: 'dim' }, `从 ${w.from} 到 ${w.to}。导线两头是同一个电气节点。点线两头的黑色插头可以把它挪到别的孔。`), el('div', { class: 'kv', id: 'live' }),
      el('button', { class: 'small danger', onclick: () => edit([{ op: 'remove_wire', id: w.id }]) }, '拔掉这根线')); return; }
  const p = selected?.part && diagram.parts.find((x) => x.id === selected!.part);
  if (!p) { box.replaceChildren(el('p', { class: 'dim' }, '点工作台上的元件或导线，这里会显示它是什么、每只脚干什么、能承受多少，以及光标那一刻它身上的电压和电流。')); return; }
  const def = defs[p.type], gp = def.gpio;
  box.replaceChildren(el('h3', {}, T(def.name)), def.docs && typeof def.docs === 'object' ? el('p', { class: 'dim' }, T(def.docs)) : null,
    el('div', { class: 'kv', id: 'live' }),
    def.pins && !def.mcu ? el('div', {}, el('h4', {}, '引脚'), ...def.pins.map((pin: any) => el('div', { class: 'row' }, el('span', { class: 'mono' }, pin.id), el('span', {}, T(pin.name)), el('small', { class: 'mono' }, p.at?.[pin.id]?.replace('bb:', '孔 ') ?? '')))) : null,
    def.ratings || gp ? el('div', {}, el('h4', {}, '能承受多少'), ...Object.entries((def.ratings ?? gp.ratings) as Record<string, any>).map(([, r]) => el('div', { class: 'row' }, el('span', {}, T(r.note)), el('small', { class: 'mono' }, fmt(r.value, r.unit))))) : null,
    def.buy ? el('p', { class: 'dim buy' }, `实物：搜「${T(def.buy.search)}」，约 ¥${def.buy.price_cny}`) : null,
    def.model && !def.mcu ? el('button', { class: 'small danger', onclick: () => { selected = null; edit([{ op: 'remove_part', id: p.id }]); } }, '从面包板上拿掉') : null);
}
function liveReadout(m: ReturnType<typeof momentAt>) {
  const box = document.getElementById('live'); if (!box || rightTab !== 'part') return;
  const rows: Array<[string, string, string?]> = [], r = m.reading;
  if (!run || !r) rows.push(['状态', '没通电']);
  else if (selected?.part) {
    const p = diagram.parts.find((x) => x.id === selected!.part)!, def = defs[p.type], c: any = net.comps.find((x) => x.id === p.id);
    if (c?.kind === 'diode') { const st = m.state[p.id]; rows.push(['状态', st === 'open' ? '烧断了' : st === 'short' ? '击穿了' : (m.light[p.id] ?? 0) > 0.05 ? '亮着' : '灭着', st ? 'bad' : '']); rows.push(['两端电压', fmt(r.v[c.a] - r.v[c.k], 'V')]); rows.push(['电流', fmt(r.i[p.id], 'A'), r.i[p.id] > def.ratings.if_max.value ? 'bad' : '']); }
    else if (c?.kind === 'resistor') { rows.push(['两端电压', fmt(Math.abs(r.v[c.a] - r.v[c.b]), 'V')]); rows.push(['电流', fmt(Math.abs(r.i[p.id]), 'A')]); rows.push(['发热', fmt(r.i[p.id] ** 2 * c.ohms, 'W')]); }
    else if (def.mcu) for (const pin of ['D13']) { const id = `${p.id}:${pin}`, lim = def.gpio.ratings.i_max.value; rows.push([`${pin} 输出`, m.pins[id] ? `高（${fmt(r.v[net.netOf(id)], 'V')}）` : '低']); rows.push([`${pin} 电流`, fmt(Math.abs(r.i[id] ?? 0), 'A'), Math.abs(r.i[id] ?? 0) > lim ? 'bad' : '']); }
  } else if (selected?.wire) { const w = diagram.wires.find((x) => x.id === selected!.wire); if (w) { rows.push(['对地电压', fmt(r.v[net.netOf(w.from)] ?? 0, 'V')]); rows.push(['电流', fmt(Math.abs(m.amps[`wire:${w.id}`] ?? 0), 'A')]); } }
  box.innerHTML = `<h4>光标这一刻</h4>` + rows.map(([k, v, cls]) => `<div class="row"><span>${esc(k)}</span><small class="mono ${cls ?? ''}">${esc(v)}</small></div>`).join('');
}
function renderCode() {
  const hot = chainNow()?.find((s) => s.line)?.line;
  $('code').replaceChildren(el('p', { class: 'sub' }, 'blink.ino：这就是板子上在跑的程序（编译成真的 AVR 固件）。这一课先不用改它。'),
    el('pre', { class: 'src mono' }, ...source.replace(/\n$/, '').split('\n').map((l, i) => el('div', { class: i + 1 === hot ? 'hl' : '' }, el('span', { class: 'ln' }, String(i + 1)), l || ' '))));
}
function renderRight() { if (rightTab === 'why') renderWhy(); else if (rightTab === 'part') renderPart(); else if (rightTab === 'code') renderCode(); }

// ── 时间坞 ──────────────────────────────────────────────
function drawScrub() {
  const svg = $('scrub') as unknown as SVGSVGElement, W = svg.clientWidth || 600, H = svg.clientHeight || 110, L = 44, R = 14, Tp = 10, B = 22;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!run) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2 + 4}" fill="#6b6b74" font-size="13" text-anchor="middle">${W < 520 ? '通电以后这里是 LED 的电流曲线' : '通电以后，这里是 LED 电流随时间的变化，拖动可以回到任意时刻'}</text>`; return; }
  const end = run.seconds, x = (t: number) => L + (t / end) * (W - L - R), led = Object.keys(run.lights)[0];
  const rd = run.events.filter((e) => e.kind === 'reading') as any[], peak = Math.max(0.025, ...rd.map((e) => e.i[led] ?? 0)) * 1.15, y = (a: number) => Tp + (1 - a / peak) * (H - Tp - B);
  let s = `<rect x="${L}" y="${Tp}" width="${W - L - R}" height="${Math.max(0, y(0.02) - Tp)}" fill="rgba(255,95,114,.07)"/><line x1="${L}" x2="${W - R}" y1="${y(0.02)}" y2="${y(0.02)}" stroke="rgba(255,95,114,.5)" stroke-dasharray="4 4"/><text x="${W - R - 4}" y="${y(0.02) - 4}" fill="rgba(255,95,114,.85)" font-size="10" text-anchor="end">额定 20mA，以上会伤 LED</text>`;
  for (const a of [0, 0.02, peak / 1.15 > 0.04 ? Math.round(peak / 1.15 * 100) / 100 : 0.01]) s += `<text x="${L - 6}" y="${y(a) + 3}" fill="#6b6b74" font-size="10" text-anchor="end">${(a * 1000).toFixed(0)}mA</text>`;
  let d = `M${x(0)} ${y(0)}`, prev = 0; for (const e of rd) { const a = Math.max(0, e.i[led] ?? 0); d += `L${x(e.t).toFixed(1)} ${y(prev).toFixed(1)}L${x(e.t).toFixed(1)} ${y(a).toFixed(1)}`; prev = a; } d += `L${x(end)} ${y(prev)}`;
  s += `<path d="${d}L${x(end)} ${y(0)}Z" fill="rgba(111,210,245,.12)"/><path d="${d}" fill="none" stroke="#6fd2f5" stroke-width="2"/>`;
  for (const e of run.events) if (e.kind === 'damage') s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.5"/><circle cx="${x(e.t)}" cy="${Tp + 5}" r="5" fill="#ff5f72"/><text x="${x(e.t) + 9}" y="${Tp + 9}" fill="#ff5f72" font-size="11" font-weight="700">LED 烧断</text>`;
  for (let k = 0; k <= 5; k++) s += `<text x="${x(end * k / 5)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 5 ? 'end' : 'middle'}">${(end * k / 5).toFixed(0)}s</text>`;
  const cx = x(cursor), lx = Math.max(L + 28, Math.min(W - 28, cx));
  s += `<line x1="${cx}" x2="${cx}" y1="${Tp}" y2="${H - B}" stroke="#fff" stroke-width="1.5"/><rect x="${lx - 28}" y="${H - B + 2}" width="56" height="16" rx="8" fill="#fff"/><text x="${lx}" y="${H - B + 14}" fill="#0c0c0e" font-size="10.5" font-weight="700" text-anchor="middle">${cursor.toFixed(2)}s</text>`;
  svg.innerHTML = s; (svg as any)._x = { L, R, W, end };
}
{ const svg = $('scrub') as unknown as SVGSVGElement; let drag = false;
  const toT = (e: PointerEvent) => { const r = svg.getBoundingClientRect(), k = (svg as any)._x; if (!k) return 0; return Math.max(0, Math.min(k.end, ((e.clientX - r.left) * (k.W / r.width) - k.L) / (k.W - k.L - k.R) * k.end)); };
  svg.addEventListener('pointerdown', (e) => { if (!run) return; drag = true; svg.setPointerCapture(e.pointerId); playing = false; cursor = toT(e); burned = new Set(momentAt(cursor).damaged.map((d) => d.id)); render(); });
  svg.addEventListener('pointermove', (e) => { if (drag) { cursor = toT(e); burned = new Set(momentAt(cursor).damaged.map((d) => d.id)); } });
  svg.addEventListener('pointerup', () => { drag = false; }); }

function renderHead() {
  const b = $('hBadge'), bad = run && !run.pass, dmg = run?.events.find((e) => e.kind === 'damage') as any;
  b.className = 'badge ' + (busy ? 'run' : !run ? '' : run.pass ? 'ok' : 'bad'); b.textContent = busy ? '…' : !run ? '·' : run.pass ? '✓' : '✕';
  $('hTitle').textContent = busy ? '正在通电，固件在跑…' : !run ? '把 LED 点亮，让它每秒闪一次' : run.pass ? '过关：LED 每秒闪一次，什么都没坏' : dmg ? `${partName(dmg.id)}烧了` : '还没做到';
  $('hSub').textContent = busy ? '' : !run ? (pre.length ? '电路已经接好了一部分。先通电看看会发生什么——虚拟的，烧了不心疼。' : '接好了就通电。') : run.pass ? '拖时间轴看看亮的时候电流是多少。下一课：按键和悬空输入。' : dmg ? `通电 ${(dmg.t * 1000).toFixed(0)} 毫秒后烧断。右边「为什么」里是从程序到这颗 LED 的每一环。` : run.checks.find((c) => !c.pass)?.detail ?? '';
  const chips: string[] = []; if (run) { const led = Object.keys(run.lights)[0], rd = run.events.filter((e) => e.kind === 'reading') as any[], peak = Math.max(0, ...rd.map((e) => e.i[led] ?? 0)); chips.push(`LED 最大电流 <b>${fmt(peak, 'A')}</b>`, `亮了 <b>${run.checks.find((c) => c.light)?.count ?? 0} 次</b>`, `损坏 <b>${Object.values(run.state).filter((s) => s !== 'ok').length} 个</b>`); }
  $('chips').innerHTML = chips.map((c) => `<span class="chip2">${c}</span>`).join(''); $('play').textContent = playing ? '❚❚' : '▶'; ($('play') as HTMLButtonElement).disabled = !run;
}
function render() { renderNav(); renderHead(); renderRight(); }

relink(); render(); requestAnimationFrame(tick);
(window as any).tk = { start, edit, get run() { return run; }, get diagram() { return diagram; }, setCursor: (t: number) => { cursor = t; playing = false; burned = new Set(momentAt(t).damaged.map((d) => d.id)); render(); }, setRight, scene, hint: (n: number) => { hintLevel = n; renderNav(); }, terminalPos };
