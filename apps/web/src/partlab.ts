// 「让 AI 做一个元件」的面板：说想要什么 → 看它做出来的外形、引脚、行为和自检读数 → 核对 → 放进自己的元件库。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBreadboard, ROWZ, BB_SIZE } from './models/breadboard.ts';
import { buildCustom } from './models/custom.ts';
import { checkSpec } from '../../../packages/parts-sdk/src/custom.ts';
import { selftest, type Report } from '../../../packages/parts-sdk/src/selftest.ts';
import type { PartDef } from '../../../packages/board/src/index.ts';

const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null && k !== false) e.append(k); return e; };
const KIND: Record<string, string> = { load: '耗电的元件（接上电就工作）', resistor: '阻值会变的两脚元件', sensor: '传感器：输出一个电压', switch: '拨动开关', button: '按钮（松手弹开）' };
const EXAMPLES = ['干簧管，磁铁靠近就接通', '土壤湿度传感器模块，输出模拟电压', '5V 小风扇', '震动传感器模块，震动时输出高电平'];

let preview: { dispose: () => void } | null = null;
function startPreview(canvas: HTMLCanvasElement, def: PartDef) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#2b3330'); const env = new THREE.PMREMGenerator(renderer); scene.environment = env.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.6;
  const sun = new THREE.DirectionalLight('#fff4e0', 2); sun.position.set(-50, 100, 60); scene.add(sun, new THREE.HemisphereLight('#cfd8ff', '#2a2420', 0.35), buildBreadboard());
  const cols = Math.max(...def.pins.map((p: any) => p.col)), first = Math.max(1, Math.round(15 - cols / 2));
  const pins = def.pins.map((p: any) => new THREE.Vector3((first + p.col - 15.5) * 2.54, BB_SIZE.h, ROWZ.c));
  const built = buildCustom(pins, def); scene.add(built.group); built.update?.({ attrs: Object.fromEntries(Object.entries(def.attrs ?? {}).map(([k, v]: any) => [k, v.default])), on: false, phase: 0 });
  const box = new THREE.Box3().setFromObject(built.group), size = box.getSize(new THREE.Vector3()), at = box.getCenter(new THREE.Vector3()), dist = Math.max(26, Math.max(size.x, size.z, size.y * 1.4) * 2.4);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 2000); camera.position.copy(at).add(new THREE.Vector3(-0.38, 0.62, 0.69).normalize().multiplyScalar(dist));
  const controls = new OrbitControls(camera, canvas); controls.target.copy(at); controls.enableDamping = true;
  renderer.setAnimationLoop(() => { const w = canvas.clientWidth, h = canvas.clientHeight; if (w && h && (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio()))) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); } controls.update(); renderer.render(scene, camera); });
  return { dispose: () => { renderer.setAnimationLoop(null); controls.dispose(); env.dispose(); renderer.dispose(); renderer.forceContextLoss(); } };
}

export function openPartLab(o: { sid: string; onAdd: (def: PartDef) => void; initial?: PartDef }) {
  const root = el('div', { class: 'lab', role: 'dialog', 'aria-modal': 'true', 'aria-label': '让 AI 做一个元件' }), body = el('div', { class: 'labbody' });
  let current: { def: PartDef; report: Report } | null = o.initial ? { def: o.initial, report: selftest(o.initial) } : null, busy = false;
  const close = () => { preview?.dispose(); preview = null; root.remove(); };
  const input = el('textarea', { class: 'field', rows: 2, maxlength: 600, placeholder: '想要什么元件？越具体越好：型号、几只脚、几伏供电…', 'aria-label': '想要什么元件' }) as HTMLTextAreaElement;
  const status = el('p', { class: 'dim', role: 'status' }), result = el('div', { class: 'labresult' });
  const go = el('button', { class: 'primary', onclick: () => run(input.value) }, '让 AI 做') as HTMLButtonElement;

  async function run(description: string, previous?: unknown, feedback?: string) {
    if (busy || !description.trim()) { if (!description.trim()) status.textContent = '先说说想要什么元件'; return; }
    busy = true; go.disabled = true; status.textContent = '正在请模型写元件说明书…'; result.classList.add('stale');
    try {
      const res = await fetch(`/agent/part?sid=${o.sid}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description, previous, feedback }) });
      if (!res.ok || !res.body) throw new Error('生成服务没有回应（' + res.status + '）');
      const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '', got: any = null;
      for (;;) { const { done, value } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line) continue; const m = JSON.parse(line); if (m.type === 'step') status.textContent = m.text + '…'; else got = m; } }
      if (!got || got.type === 'error') throw new Error(got?.text ?? '没有拿到结果');
      if (!got.ok) { status.textContent = ''; show(null, got.cannot ? { title: '这个元件现在做不了', lines: [got.cannot] } : { title: '三次都没通过检查', lines: got.errors ?? [] }); return; }
      // 服务器给的结果在页面里再校验一遍
      const checked = checkSpec(got.def.ai.spec, got.def.id, { prompt: got.def.ai.prompt, model: got.def.ai.model, real: previous ? current?.def.ai.real : undefined });
      if (!checked.ok) throw new Error('结果没通过页面的检查：' + checked.errors[0]);
      current = { def: checked.def, report: selftest(checked.def) }; status.textContent = `做好了${got.rounds > 1 ? `（改了 ${got.rounds - 1} 次才通过格式检查）` : ''}。下面这些要你过目。`; show(current);
    } catch (e: any) { status.textContent = '没做成：' + e.message; }
    finally { busy = false; go.disabled = false; result.classList.remove('stale'); }
  }

  function show(r: typeof current, problem?: { title: string; lines: string[] }) {
    preview?.dispose(); preview = null; result.replaceChildren();
    if (problem) { result.append(el('div', { class: 'warn' }, el('b', {}, problem.title), ...problem.lines.map((t) => el('p', {}, t)))); return; }
    if (!r) return;
    const d = r.def, T = (x: any) => x?.['zh-CN'] ?? '', canvas = el('canvas', { class: 'labview', 'aria-label': '元件外形预览，可以拖动转着看' }) as HTMLCanvasElement;
    const change = el('input', { class: 'field', placeholder: '哪里不对？说一句让它改，例如：引脚顺序应该是 VCC、GND、OUT', maxlength: 600, 'aria-label': '修改意见' }) as HTMLInputElement;
    result.append(
      el('div', { class: 'labcols' },
        el('div', {}, canvas, el('h3', {}, T(d.name)), el('p', { class: 'dim' }, T(d.summary)), el('p', {}, T(d.docs)),
          el('p', { class: 'dim' }, d.ai.search ? `想买实物可以搜「${d.ai.search}」。这只是 AI 给的搜索词：它不知道市面上有没有一模一样的东西，引脚顺序、电压、输出方向都以你买到的实物为准。` : 'AI 没有给出搜索词。'),
          el('p', { class: 'dim' }, '仿真里能跑，不代表买得到。放进元件库以后，可以在元件面板里记下它是「有现成货」「要自己拼」还是「只能仿真」。')),
        el('div', {},
          el('h4', {}, '引脚（从左到右）'), ...[...d.pins].sort((a: any, b: any) => a.col - b.col).map((p: any) => el('div', { class: 'row' }, el('span', { class: 'mono' }, p.id), el('span', {}, T(p.name)), el('small', { class: 'mono' }, `第 ${p.col + 1} 列`))),
          el('h4', {}, '仿真里它是哪种行为'), el('p', {}, KIND[d.ai.behaviour] ?? d.ai.behaviour),
          el('h4', {}, '放进测试电路实测'), ...r.report.rows.map((x) => el('div', { class: 'row two' }, el('span', {}, x.when), el('small', { class: 'mono' }, x.reads))),
          r.report.warnings.length ? el('div', { class: 'warn' }, el('b', {}, '自检提醒'), ...r.report.warnings.map((t) => el('p', {}, t))) : null,
          el('div', { class: 'warn amber' }, el('b', {}, '要你核对（对照数据手册）'), el('p', {}, '同一句话让它做两次，结果可能不一样，连「数值变大时输出是升还是降」都可能相反。先看上面实测那几行的方向对不对。'), ...(d.ai.uncertain.length ? d.ai.uncertain : ['模型没有列出不确定的地方，但这不代表数字是对的']).map((t: string) => el('p', {}, t))),
          el('details', {}, el('summary', {}, '看完整的元件说明书（JSON）'), el('pre', { class: 'src mono' }, JSON.stringify(d.ai.spec, null, 2))))),
      el('div', { class: 'labfoot' }, change,
        el('button', { class: 'small', onclick: () => run(d.ai.prompt || input.value, d.ai.spec, change.value) }, '让它改'),
        el('button', { class: 'primary', onclick: () => { o.onAdd(d); close(); } }, '放进我的元件库')),
      el('p', { class: 'dim' }, '自检只说明仿真里它怎么表现，说明不了和实物一不一样。文字说明也是模型写的，可能和实际数字对不上，以「实测」那几行为准。放进库以后它会一直标着「AI 做的 · 未核对」。'));
    try { preview = startPreview(canvas, d); } catch { canvas.replaceWith(el('p', { class: 'dim' }, '这个浏览器画不了 3D 预览')); }
  }

  body.append(el('div', { class: 'labhead' }, el('b', {}, '让 AI 做一个元件'), el('button', { class: 'x', 'aria-label': '关掉', onclick: close }, '×')),
    el('p', { class: 'dim' }, 'AI 只填一份元件说明书（引脚、哪种电气行为、用基本形状拼的外形），不写任何代码。现在能做：耗电的东西、阻值会变的元件、输出电压的传感器、开关和按钮。需要通信协议、精确时序、电容电机之类的做不了，它会直接说。'),
    el('div', { class: 'labask' }, input, go), el('div', { class: 'btnrow' }, ...EXAMPLES.map((t) => el('button', { class: 'small', onclick: () => { input.value = t; } }, t))), status, result);
  root.append(body); document.body.append(root);
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  if (current) show(current); else input.focus();
  return { close, run: (t: string) => { input.value = t; return run(t); }, get current() { return current; } };
}
