// 3D 工作台：桌面、面包板、Uno、元件、导线。单位是毫米。
// 元件都是程序化生成的（尺寸按实物），所以每只脚、每个孔的位置都是准的，接线图里的端点能直接换成坐标。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Diagram, PartDef } from '../../../packages/board/src/index.ts';
import { buildUno, UNO_PINS, UNO_SIZE } from './models/uno.ts';
import { buildC3DevKitM1, C3_PINS, C3_SIZE } from './models/esp32c3-devkitm1.ts';
import { buildBreadboard, BB_SIZE, ROWZ, RAILZ, railCol } from './models/breadboard.ts';
import { buildLed, buildResistor, buildButton, buildPlug, wireCurve } from './models/parts.ts';
import { buildOled, buildAht20, buildBatteryHolder, batteryLead, buildRouter } from './models/modules.ts';
import { SHAPES, type Live } from './models/parts2.ts';
import { buildCustom } from './models/custom.ts';
import { buildKeypad } from './models/keypad.ts';
import { buildPerfboard, PERF, perfX, perfZ } from './models/perfboard.ts';
import { attrsOf } from '../../../packages/board/src/index.ts';

export type Moment = { light: Record<string, number>; state: Record<string, string>; amps: Record<string, number>; pins: Record<string, 0 | 1>; pressed?: Record<string, boolean>; /** 这一刻空中有没有 Wi-Fi 帧在飞（路由器的天线上画一圈圈电波） */ air?: boolean; /** 小车这一刻在场地的哪里（厘米、度） */ car?: { x: number; y: number; deg: number; hit?: boolean; path?: number }; /** 通电中途改过的元件属性、负载动没动 */ attrs?: Record<string, Record<string, any>>; states?: Record<string, boolean>; screens?: Record<string, { on: boolean; invert: boolean; ram: Uint8Array }> };
type Hit = { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string };
type Opts = { defs: Record<string, PartDef>; onPick: (hit: Hit | null) => void; onHover?: (hole: string | null) => void; /** 按下的那一刻问一声：这一下是不是要拖东西（拉线、拖插头、拖元件）。返回 true 就不转镜头，后面由问的人接管 */ onGrab?: (hit: Hit & { near: string | null }, e: PointerEvent) => boolean; /** 现在点一下是不是优先算点孔（万用表放表笔时：元件的脚所在的孔也要点得到） */ preferHole?: () => boolean };

const P = 2.54;
const BB = { x: 28, z: 0, cols: BB_SIZE.cols, w: BB_SIZE.w, d: BB_SIZE.d };   // 第一块面包板的中心；外形见 models/breadboard.ts
const UNO = { x: -76, z: 0 };                                // Uno 中心；板上坐标 (bx, by) → 世界 (UNO.x − w/2 + bx, UNO.z + d/2 − by)
const TOP = BB_SIZE.h;                                       // 面包板顶面高度
/** 每块面包板的中心。第一块在老位置；后面的按 attrs.dock 拼在前一块的后面（back，默认）、前面（front）或右边（right），和实物靠燕尾槽拼接一样紧挨着 */
const BBS = new Map<string, { x: number; z: number; perf?: boolean }>([['bb', { x: BB.x, z: BB.z }]]);
/** 洞洞板上的孔：'pb:c12' → [行, 列]；不是洞洞板的孔返回 null */
export function perfHole(t: string): [string, number] | null { const [part, pin] = t.split(':'), m = /^([a-r])(\d+)$/.exec(pin ?? ''); return BBS.get(part)?.perf && m && +m[2] >= 1 && +m[2] <= PERF.cols ? [m[1], +m[2]] : null; }
/** 同一块洞洞板上挨着的两个孔（上下或左右）：它们之间可以直接用焊锡连 */
export function perfAdjacent(a: string, b: string): boolean { const p = perfHole(a), q = perfHole(b); return !!p && !!q && a.split(':')[0] === b.split(':')[0] && Math.abs(PERF.rows.indexOf(p[0]) - PERF.rows.indexOf(q[0])) + Math.abs(p[1] - q[1]) === 1; }
export function layoutBoards(d: Diagram, defs: Record<string, PartDef>): boolean {
  const next = new Map<string, { x: number; z: number; perf?: boolean }>(); let prev = { x: BB.x, z: BB.z }, first = true;
  for (const p of d.parts) {
    if (!defs[p.type]?.breadboard) continue;
    const dock = p.attrs?.dock ?? 'back', at = first ? prev : dock === 'right' ? { x: prev.x + BB.w, z: prev.z } : dock === 'front' ? { x: prev.x, z: prev.z + BB.d } : { x: prev.x, z: prev.z - BB.d };
    next.set(p.id, defs[p.type].breadboard.isolated ? { ...at, perf: true } : at); prev = at; first = false;
  }
  if (!next.size) next.set('bb', { x: BB.x, z: BB.z });
  const same = next.size === BBS.size && [...next].every(([k, v]) => BBS.get(k)?.x === v.x && BBS.get(k)?.z === v.z && !!BBS.get(k)?.perf === !!v.perf);
  if (!same) { BBS.clear(); for (const [k, v] of next) BBS.set(k, v); }
  return !same;
}
export const boardIds = () => [...BBS.keys()];
/** 一个孔属于哪条金属片：'bb:e12' → 'bb:g0c12'，'bb:tp.3' → 'bb:tp' */
export function stripOf(t: string): string | null {
  const [part, pin] = t.split(':'), m = /^([a-j])(\d+)$/.exec(pin ?? ''), r = /^([a-z]{2})\.(\d+)$/.exec(pin ?? '');
  if (!BBS.has(part)) return null;
  if (BBS.get(part)!.perf) return perfHole(t) ? `${part}:h${pin}` : null;
  return m ? `${part}:g${'abcde'.includes(m[1]) ? 0 : 1}c${m[2]}` : r && RAILZ[r[1]] != null ? `${part}:${r[1]}` : null;
}

/** 元件自己的接线点（螺丝端子）：'k1:COM' → 位置。每次重建场景时由元件的模型报上来 */
const EXTRA = new Map<string, THREE.Vector3>();
/** 这些接线点是排针（插杜邦头），不是螺丝端子（塞剥出来的线芯） */
const HEADER = new Set<string>();
/** 端点 → 世界坐标（毫米）。'bb:e12'、'bb:tp.3'、'uno:D13'、'uno:GND'、'k1:COM' */
export function terminalPos(t: string): THREE.Vector3 | null {
  const x = EXTRA.get(t); if (x) return x.clone();
  const [part, pin] = t.split(':'), at = BBS.get(part);
  if (at?.perf) { const h = perfHole(t); return h ? new THREE.Vector3(at.x + perfX(h[1]), TOP, at.z + perfZ(h[0])) : null; }
  if (at) {
    const m = /^([a-j])(\d+)$/.exec(pin), r = /^([a-z]{2})\.(\d+)$/.exec(pin);
    if (m && +m[2] >= 1 && +m[2] <= BB.cols) return new THREE.Vector3(at.x + (+m[2] - 15.5) * P, TOP, at.z + ROWZ[m[1]]);
    if (r && RAILZ[r[1]] != null && +r[2] >= 1 && +r[2] <= 25) return new THREE.Vector3(at.x + (railCol(+r[2]) - 15.5) * P, TOP, at.z + RAILZ[r[1]]);
    return null;
  }
  if (part === 'uno') {
    const p = UNO_PINS[pin]; if (!p) return null;
    return new THREE.Vector3(UNO.x - UNO_SIZE.w / 2 + p[0], UNO_SIZE.lift + UNO_SIZE.t + UNO_SIZE.header, UNO.z + UNO_SIZE.d / 2 - p[1]);
  }
  return null;
}
export function allHoles(): string[] {
  const out: string[] = [];
  for (const [id, at] of BBS) {
    if (at.perf) { for (const r of PERF.rows) for (let c = 1; c <= PERF.cols; c++) out.push(`${id}:${r}${c}`); continue; }
    for (const r of Object.keys(ROWZ)) for (let c = 1; c <= BB.cols; c++) out.push(`${id}:${r}${c}`);
    for (const r of Object.keys(RAILZ)) for (let i = 1; i <= 25; i++) out.push(`${id}:${r}.${i}`);
  }
  return out;
}

export function createScene(canvas: HTMLCanvasElement, opts: Opts) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#17140f');      // 桌子外面是暗的房间
  scene.fog = new THREE.Fog('#17140f', 520, 1100);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(36, 1, 1, 3000);
  camera.position.set(-28, 150, 190);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(-28, 6, 2); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.48; controls.minDistance = 60; controls.maxDistance = 520;
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2); sun.position.set(-120, 260, 140); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 10, far: 700 }); sun.shadow.bias = -0.0004;
  sun.shadow.radius = 5; sun.shadow.blurSamples = 16;
  // 补光：从右后方来的一点冷光，把背光面提起来一些，物体的边缘才分得清
  const fill = new THREE.DirectionalLight('#bcd2ff', 0.55); fill.position.set(190, 150, -160);
  scene.add(sun, fill, new THREE.HemisphereLight('#dfe6ff', '#3a2c20', 0.42));

  // 桌面：防静电垫的灰绿色，带一点网格
  {
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!;
    g.fillStyle = '#26302c'; g.fillRect(0, 0, 512, 512); g.strokeStyle = 'rgba(255,255,255,.045)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
    for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`; g.fillRect(Math.random() * 512, Math.random() * 512, 1, 1); }
    const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(12, 12); tex.colorSpace = THREE.SRGBColorSpace;
    void tex;
    // 木桌面：几块拼板，每块深浅不一样，顺着长边有细木纹和几处木节
    const wc = document.createElement('canvas'); wc.width = wc.height = 1024; const w2 = wc.getContext('2d')!; let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const planks = 5; for (let k = 0; k < planks; k++) { const y0 = (k * 1024) / planks, hh = 1024 / planks, tone = 0.9 + rnd() * 0.2; w2.fillStyle = `rgb(${Math.round(164 * tone)},${Math.round(124 * tone)},${Math.round(82 * tone)})`; w2.fillRect(0, y0, 1024, hh);
      for (let i = 0; i < 90; i++) { const yy = y0 + rnd() * hh, amp = 1 + rnd() * 3, ph = rnd() * 6; w2.strokeStyle = `rgba(${rnd() < 0.5 ? '70,44,20' : '225,190,140'},${0.05 + rnd() * 0.1})`; w2.lineWidth = 0.6 + rnd() * 1.4; w2.beginPath(); for (let x = 0; x <= 1024; x += 32) { const y = yy + Math.sin(x / 140 + ph) * amp; if (x) w2.lineTo(x, y); else w2.moveTo(x, y); } w2.stroke(); }
      if (rnd() < 0.7) { const kx = rnd() * 1024, ky = y0 + hh * (0.25 + rnd() * 0.5); for (let r = 16; r > 2; r -= 3) { w2.strokeStyle = `rgba(74,44,20,${0.1 + (16 - r) * 0.02})`; w2.lineWidth = 1.4; w2.beginPath(); w2.ellipse(kx, ky, r * 1.8, r, 0, 0, 7); w2.stroke(); } }
      w2.fillStyle = 'rgba(40,24,10,.35)'; w2.fillRect(0, y0, 1024, 1.5); }
    const wood = new THREE.CanvasTexture(wc); wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(2, 2.4); wood.colorSpace = THREE.SRGBColorSpace; wood.anisotropy = 8;
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.62 }));
    desk.rotation.x = -Math.PI / 2; desk.position.y = -2.4; desk.receiveShadow = true; scene.add(desk);
    // 切割垫：做手工、搭电路的人桌上常铺的那种绿垫子，A3 大小，印着 1 厘米的格子，每 5 厘米一条粗线，边上有刻度
    const MW = 520, MD = 340, S = 4, mc = document.createElement('canvas'); mc.width = MW * S; mc.height = MD * S; const m2 = mc.getContext('2d')!;
    m2.fillStyle = '#1d4437'; m2.fillRect(0, 0, mc.width, mc.height);
    for (let i = 0; i < 9000; i++) { m2.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${rnd() * 0.035})`; m2.fillRect(rnd() * mc.width, rnd() * mc.height, 2, 2); }
    const pad = 20 * S; m2.strokeStyle = 'rgba(235,245,225,.15)';
    for (let x = 0; x <= MW - 40; x += 10) { m2.lineWidth = x % 50 === 0 ? 2.2 : 0.9; m2.beginPath(); m2.moveTo(pad + x * S, pad); m2.lineTo(pad + x * S, mc.height - pad); m2.stroke(); }
    for (let y = 0; y <= MD - 40; y += 10) { m2.lineWidth = y % 50 === 0 ? 2.2 : 0.9; m2.beginPath(); m2.moveTo(pad, pad + y * S); m2.lineTo(mc.width - pad, pad + y * S); m2.stroke(); }
    m2.strokeStyle = 'rgba(235,245,225,.3)'; m2.lineWidth = 3; m2.strokeRect(pad, pad, mc.width - pad * 2, mc.height - pad * 2);
    m2.fillStyle = 'rgba(235,245,225,.34)'; m2.font = `${7 * S}px ui-sans-serif, system-ui, sans-serif`; m2.textAlign = 'center'; m2.textBaseline = 'middle';
    for (let x = 0; x <= MW - 40; x += 50) m2.fillText(String(x / 10), pad + x * S, mc.height - pad / 2); for (let y = 50; y <= MD - 40; y += 50) m2.fillText(String(y / 10), pad / 2, mc.height - pad - y * S);
    m2.textAlign = 'right'; m2.fillText('A3 CUTTING MAT · cm', mc.width - pad, pad / 2);
    const matTex = new THREE.CanvasTexture(mc); matTex.colorSpace = THREE.SRGBColorSpace; matTex.anisotropy = 8;
    const edge = new THREE.MeshStandardMaterial({ color: '#173a2e', roughness: 0.9 }), topM = new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.86 });
    const cut = new THREE.Mesh(new THREE.BoxGeometry(MW, 2.4, MD), [edge, edge, topM, edge, edge, edge]); cut.position.set(30, -1.2, 6); cut.receiveShadow = true; cut.castShadow = true; scene.add(cut);
  }
  const metal = new THREE.MeshStandardMaterial({ color: '#c9ccd2', metalness: 0.9, roughness: 0.28 }), tin = new THREE.MeshStandardMaterial({ color: '#d5d9dc', metalness: 0.85, roughness: 0.25 });
  const shadow = (o: THREE.Object3D) => { o.traverse((m) => { if ((m as THREE.Mesh).isMesh && !m.userData.noShadow) { m.castShadow = true; m.receiveShadow = true; } }); return o; };

  // 面包板：白色塑料体 + 孔（实例化的小方孔）+ 电源轨色线 + 行列标记 + 里面的金属片（透视时才看得见）
  let holes: string[] = [], holeIM: THREE.InstancedMesh = null as any;
  /** Uno 排母上的每个孔也能点（接线用），和面包板的孔放在同一组里 */
  let unoPins: string[] = [], extraPins: string[] = [];
  const bbGroup = new THREE.Group(); scene.add(bbGroup);
  const strips = new Map<string, THREE.Mesh>(); let xrayOn = false, hot: string | null = null;
  const copper = () => new THREE.MeshStandardMaterial({ color: '#f0a23c', metalness: 0.55, roughness: 0.35, emissive: '#ff9a1f', emissiveIntensity: 0.25, transparent: true, opacity: 0.78, depthWrite: false });
  function paintStrips() { for (const [k, m] of strips) { const on = k === hot; m.visible = xrayOn || on; const mat = m.material as THREE.MeshStandardMaterial; mat.emissiveIntensity = on ? 2.4 : 0.25; mat.opacity = on ? 1 : 0.7; mat.color.set(on ? '#ffd27a' : '#f0a23c'); m.scale.set(on ? 1.5 : 1, on ? 3 : 1, 1); m.renderOrder = on ? 6 : 3; (mat as any).depthTest = !on; } }
  function buildBoards() {
    bbGroup.clear(); strips.clear(); holes = [...allHoles(), ...unoPins, ...extraPins];
    for (const [id, at] of BBS) {
      if (at.perf) { const pb = buildPerfboard(); pb.position.set(at.x, 0, at.z); bbGroup.add(shadow(pb)); continue; }      // 洞洞板：没有里面的金属片
      const board = buildBreadboard(); board.position.set(at.x, 0, at.z); bbGroup.add(shadow(board));
      // 金属片：中间每列上下各一条（5 个孔），电源轨每条一整根
      for (let c = 1; c <= BB.cols; c++) for (const [g, z] of [[0, (ROWZ.a + ROWZ.e) / 2], [1, (ROWZ.f + ROWZ.j) / 2]] as const) { const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 4 * P + 1.7), copper()); m.position.set(at.x + (c - 15.5) * P, TOP + 0.14, at.z + z); m.visible = false; m.renderOrder = 3; bbGroup.add(m); strips.set(`${id}:g${g}c${c}`, m); }
      for (const [r, z] of Object.entries(RAILZ)) { const m = new THREE.Mesh(new THREE.BoxGeometry(28 * P + 1.7, 0.22, 1.5), copper()); m.position.set(at.x + 0.5 * P, TOP + 0.14, at.z + z); m.visible = false; m.renderOrder = 3; bbGroup.add(m); strips.set(`${id}:${r}`, m); }
    }
    holeIM = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 0.06, 1.02), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75 }), holes.length);
    const m = new THREE.Matrix4();
    holes.forEach((h, i) => { const p = terminalPos(h)!; m.setPosition(p.x, p.y - 0.005, p.z); holeIM.setMatrixAt(i, m); holeIM.setColorAt(i, new THREE.Color('#201f1b')); });
    bbGroup.add(holeIM); paintStrips();
  }
  buildBoards();
  // Uno：按官方机械尺寸建的模型（models/uno.ts）
  // 开发板在 build 里按接线图放：Uno 摆在面包板左边；ESP32-C3-DevKitM-1 直接插在面包板上
  let uno: ReturnType<typeof buildUno> | null = null, esp: ReturnType<typeof buildC3DevKitM1> | null = null;
  const boards = new THREE.Group(); scene.add(boards);

  // 元件和导线：每次接线图变了就重建
  const dyn = new THREE.Group(); scene.add(dyn);
  const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.45, 'rgba(255,255,255,.7)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const leds: Record<string, { dome: THREE.MeshPhysicalMaterial; light: THREE.PointLight; tint: THREE.Color }> = {};
  const wires: Record<string, { mat: THREE.MeshStandardMaterial; flow: THREE.Points; curve: THREE.Curve<THREE.Vector3>; color: THREE.Color }> = {};
  const smoke: Array<{ mesh: THREE.Mesh; born: number; at: THREE.Vector3 }> = [];
  const buttons: Record<string, { cap: THREE.Object3D; y: number }> = {};
  const screens: Record<string, { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; shown: unknown }> = {};
  let espAt: THREE.Vector3 | null = null;
  /** 会动的元件（旋钮、拨杆、声波）：每一帧按当前的属性和状态摆一下 */
  const live: Record<string, { base: Record<string, any>; update: (l: Live) => void }> = {};
  const routers: Array<{ rings: THREE.Mesh[]; leds: THREE.MeshStandardMaterial[]; at: THREE.Vector3 }> = [];
  let diagram: Diagram = { parts: [], wires: [] };
  const leg = (from: THREE.Vector3, to: THREE.Vector3, r = 0.28) => { const d = to.clone().sub(from), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), metal); m.position.copy(from).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };

  /** 一个插在板上的元件的模型（会把灯、按键帽、屏幕这些要逐帧更新的东西登记到上面几张表里） */
  function makePart(p: Diagram['parts'][number]): THREE.Group | null {
    const def = opts.defs[p.type]; if (!def?.model || !p.at) return null;
    const g = new THREE.Group(); g.userData.part = p.id;
    const pins = () => def.pins.filter((q: any) => p.at![q.id]).map((q: any) => terminalPos(p.at![q.id])!).filter(Boolean) as THREE.Vector3[];
    const note = (m: { terminals?: Record<string, THREE.Vector3> }) => { for (const [pin, pos] of Object.entries(m.terminals ?? {})) if (!p.at![pin]) EXTRA.set(`${p.id}:${pin}`, pos); };
    const tag = (list: THREE.Object3D[]) => { for (const o of list) o.userData.part = p.id; };
    if (def.shape && (SHAPES[def.shape] || def.shape === 'custom' || def.shape === 'template')) {
      const m = !SHAPES[def.shape] ? buildCustom(pins(), def) : SHAPES[def.shape](pins(), def, attrsOf(def, p)); note(m); g.add(m.group); tag(m.pickable); if (m.update) { live[p.id] = { base: attrsOf(def, p), update: m.update }; m.update({ attrs: live[p.id].base, on: false, powered: false, phase: 0 }); }
    } else if (def.model.kind === 'battery') {
      // 三节 5 号电池的电池盒：放在面包板左前方的桌面上，红黑两根引线插到板子上
      const pos = terminalPos(p.at[def.model.pos])!, neg = terminalPos(p.at[def.model.neg])!, b0 = BBS.get(p.at[def.model.pos].split(':')[0])!;
      const [bw, bd] = def.mechanical.holder, beside = !diagram.parts.some((q) => q.type === 'arduino-uno'), m = buildBatteryHolder(beside ? new THREE.Vector3(b0.x - BB.w / 2 - 12 - bw / 2, 0, b0.z + BB.d / 2 - bd / 2 + 6) : new THREE.Vector3(b0.x - BB.w / 2 - 14, 0, b0.z + BB.d / 2 + 12 + bd / 2), def);                    // 靠左前方：别挡住板上的东西
      g.add(m.group, batteryLead(m.red, pos, '#d92b2b'), batteryLead(m.black, neg, '#151517')); tag(m.pickable);
    } else if (def.model.kind === 'i2c' && def.model.screen) {
      const m = buildOled(pins(), def); g.add(m.group); tag(m.pickable); screens[p.id] = { canvas: m.canvas, tex: m.tex, shown: null };
    } else if (def.model.kind === 'i2c') {
      const m = buildAht20(pins(), def); g.add(m.group); tag(m.pickable);
    } else if (def.model.kind === 'switch') {
      const m = buildButton(Object.values(p.at).map((h) => terminalPos(h)!)); g.add(m.group); tag(m.pickable); buttons[p.id] = { cap: m.cap, y: m.capY };
    } else if (def.model.kind === 'diode') {
      const m = buildLed(terminalPos(p.at[def.model.a])!, terminalPos(p.at[def.model.k])!, def.variants.color[p.attrs?.color ?? def.variants.default.color].tint);
      g.add(m.group); tag(m.pickable); leds[p.id] = { dome: m.dome, light: m.light, tint: m.tint };
    } else if (def.model.kind === 'resistor') {
      const m = buildResistor(terminalPos(p.at[def.model.a])!, terminalPos(p.at[def.model.b])!, +(p.attrs?.ohms ?? 220)); g.add(m);
    }
    return g;
  }
  function build(d: Diagram) {
    if (layoutBoards(d, opts.defs)) buildBoards();
    diagram = d; dyn.clear(); EXTRA.clear(); HEADER.clear(); for (const k of Object.keys(leds)) delete leds[k]; for (const k of Object.keys(wires)) delete wires[k]; for (const k of Object.keys(buttons)) delete buttons[k]; for (const k of Object.keys(screens)) delete screens[k]; for (const k of Object.keys(live)) delete live[k]; routers.length = 0;
    const first = boards.children.length === 0 && !uno && !esp;
    for (const p of d.parts) {
      const def = opts.defs[p.type];
      if (def?.mcu?.core === 'avr' && !uno) { uno = buildUno(); uno.group.position.set(UNO.x - UNO_SIZE.w / 2, 0, UNO.z + UNO_SIZE.d / 2); uno.group.userData.part = p.id; boards.add(shadow(uno.group)); }
      if (def?.mcu?.core === 'esp32c3' && p.at) {
        // 板上坐标 (x, y) 转到面包板上：板子的长边顺着面包板的列，USB 口朝左。绕竖轴转 −90° 后，板的 y 变成世界的 x，板的 x 变成世界的 z。
        const j315 = C3_PINS.find((q) => q.id === 'J3.15')!, hole = terminalPos(p.at['J3.15']);
        if (hole) { if (esp) boards.remove(esp.group); esp = buildC3DevKitM1(); esp.group.rotation.y = -Math.PI / 2; esp.group.position.set(hole.x - j315.y, TOP, hole.z - j315.x); esp.group.userData.part = p.id; boards.add(shadow(esp.group)); espAt = new THREE.Vector3(hole.x + C3_SIZE.d / 2, TOP + 6, hole.z - C3_SIZE.w / 2 + 1.27); }
      }
    }
    if (uno && !unoPins.length) { unoPins = Object.keys(UNO_PINS).filter((k) => k !== 'NC').map((k) => 'uno:' + k); buildBoards(); }
    if (first) view('desk');
    for (const p of d.parts) {
      const def = opts.defs[p.type];
      if (def?.model?.kind === 'wifi-ap') {
        // 路由器：放在面包板右后方的桌面上。白色机身、两根天线、正面一排指示灯；天线顶上的圆环是「电波」，有帧在飞的时候才出现
        const b0 = [...BBS.values()][0], bw = def.mechanical.body[0], withGarden = diagram.parts.some((q) => q.type === 'soil-sensor' || q.type === 'water-pump'), at = new THREE.Vector3(b0.x + BB.w / 2 + 22 + bw / 2, 0, b0.z - 12);
        if (withGarden) at.set(b0.x - 6, 0, b0.z - 92);                    // 右边摆着花盆，路由器挪到后面
        const m = buildRouter(def, String(p.attrs?.ssid ?? def.attrs.ssid.default), !!(p.attrs?.password ?? def.attrs.password?.default));
        m.group.position.copy(at); m.group.rotation.y = -0.32; m.group.userData.part = p.id;
        dyn.add(shadow(m.group)); routers.push({ rings: m.rings, leds: m.lights, at });
        continue;
      }
      if (def?.model?.kind === 'keypad') {
        // 矩阵键盘：平放在面包板前面的桌面上，后沿的排针直接插杜邦线；每个键帽按下去会沉一点
        const b0 = [...BBS.values()][0] ?? BB, m = buildKeypad(def), at = new THREE.Vector3(uno ? (UNO.x + b0.x) / 2 : b0.x, 0, b0.z + BB.d / 2 + 16 + def.mechanical.body[1] / 2);
        m.group.position.copy(at); m.group.userData.part = p.id; for (const o of m.pickable) o.userData.part = p.id;
        for (const [pin, pos] of Object.entries(m.pins)) { EXTRA.set(`${p.id}:${pin}`, pos.clone().add(at)); HEADER.add(`${p.id}:${pin}`); }
        for (const [k, c] of Object.entries(m.caps)) buttons[`${p.id}#${k}`] = c;
        dyn.add(shadow(m.group)); continue;
      }
      const g = makePart(p); if (g) dyn.add(shadow(g));
    }
    { const now = [...EXTRA.keys()]; if (now.join() !== extraPins.join()) { extraPins = now; buildBoards(); } }      // 端子变了：能点的接线点跟着变
    for (const w of d.wires) {
      const a = terminalPos(w.from), b = terminalPos(w.to); if (!a || !b) continue;
      const color = new THREE.Color(w.color ?? '#e5c07b'), hex = '#' + color.getHexString();
      const ends = ([['from', a], ['to', b]] as const).map(([end, hole]) => { if (EXTRA.has(w[end]) && !HEADER.has(w[end])) { const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.4, 10), metal); tip.rotation.x = Math.PI / 2; tip.position.set(hole.x, hole.y, hole.z - 1.0); tip.userData.wire = w.id; tip.userData.end = end; dyn.add(tip); return hole.clone().add(new THREE.Vector3(0, 0, 0.6)); }      // 接在螺丝端子上的那一头：剥出来的线芯插进进线口，没有杜邦头
        if (w.solder || perfHole(w[end])) { const dot = new THREE.Mesh(new THREE.SphereGeometry(1.25, 16, 12), tin); dot.scale.y = 0.6; dot.position.set(hole.x, hole.y + 0.3, hole.z); dot.userData.wire = w.id; dot.userData.end = end; dyn.add(dot); return hole.clone().add(new THREE.Vector3(0, w.solder ? 0.3 : 0.5, 0)); }
        const m = buildPlug(hole, hex); m.group.traverse((o) => { o.userData.wire = w.id; o.userData.end = end; }); dyn.add(shadow(m.group)); return m.exit; });
      if (w.solder) { const line = new THREE.LineCurve3(ends[0], ends[1]), smat = new THREE.MeshStandardMaterial({ color: '#cfd4d8', metalness: 0.85, roughness: 0.3, emissive: new THREE.Color('#cfd4d8'), emissiveIntensity: 0 }), bar = new THREE.Mesh(new THREE.TubeGeometry(line, 4, 1.05, 12), smat); bar.scale.y = 0.55; bar.position.y = ends[0].y * 0.45; bar.userData.wire = w.id; dyn.add(bar);
        const fl = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 3), 3)), new THREE.PointsMaterial({ color: '#fff2c4', size: 3.4, map: dotTex, alphaTest: 0.02, sizeAttenuation: true, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending })); fl.renderOrder = 5; dyn.add(fl);
        wires[w.id] = { mat: smat, flow: fl, curve: line, color: new THREE.Color('#cfd4d8') }; continue; }
      const curve = wireCurve(ends[0], ends[1], [...w.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7));
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0 });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.7, 12), mat); tube.userData.wire = w.id; dyn.add(shadow(tube));
      // 电流：沿线跑的小亮点，密度和速度跟电流大小走
      const n = 14, flow = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)), new THREE.PointsMaterial({ color: '#fff2c4', size: 3.4, map: dotTex, alphaTest: 0.02, sizeAttenuation: true, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending }));
      flow.renderOrder = 5; dyn.add(flow);
      wires[w.id] = { mat, flow, curve, color };
    }
  }

  let moment: Moment = { light: {}, state: {}, amps: {}, pins: {} }, phase = 0, selected: string | null = null, armed = false, powered = false;
  function setMoment(m: Moment, burst?: string) {
    moment = m;
    if (burst && leds[burst]) { const at = leds[burst].light.position.clone(); for (let i = 0; i < 9; i++) { const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.2 + Math.random() * 1.4, 10, 8), new THREE.MeshBasicMaterial({ color: '#b9b9b9', transparent: true, opacity: 0.5, depthWrite: false })); mesh.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 3, 0, (Math.random() - 0.5) * 3)); scene.add(mesh); smoke.push({ mesh, born: performance.now() + i * 60, at }); } }
  }
  function frame(dt: number) {
    for (const [id, l] of Object.entries(leds)) {
      const b = moment.light[id] ?? 0, dead = moment.state[id] === 'open' || moment.state[id] === 'short';
      const over = Math.max(0, (moment.amps[id] ?? 0) / 0.02 - 1);                 // 过流时发白、过亮
      l.dome.emissiveIntensity = dead ? 0 : b * 0.7 + over * 0.8; l.dome.emissive.copy(l.tint).lerp(new THREE.Color('#fff'), Math.min(0.7, over * 0.25));
      l.dome.color.copy(dead ? new THREE.Color('#3a2a22') : l.tint).multiplyScalar(dead ? 1 : 0.32 + 0.68 * Math.min(1, b + over));   // 不亮的时候是暗的有色塑料，亮了才鲜艳 l.dome.opacity = dead ? 0.95 : 0.82;
      l.light.intensity = dead ? 0 : b * 900 * (1 + over);
    }
    if (uno) { uno.led.L.emissiveIntensity = moment.pins['uno:D13'] ? 3.5 : 0; uno.led.ON.emissiveIntensity = powered ? 2.5 : 0; }
    if (esp) esp.led.power.emissiveIntensity = powered ? 2.5 : 0;
    for (const r of routers) {
      r.leds.forEach((m, k) => { m.emissiveIntensity = !powered || (moment as any).routerOff ? 0 : k === 0 ? 2.2 : k === 1 ? (moment.air ? (Math.sin(phase * 40) > 0 ? 2.6 : 0.2) : 1.2) : 0; });
      r.rings.forEach((ring, k) => { const u = (phase * 0.9 + k / 3) % 1; ring.visible = !!moment.air; ring.scale.setScalar(0.4 + u * 4.2); (ring.material as THREE.MeshBasicMaterial).opacity = moment.air ? 0.75 * (1 - u) : 0; });
    }
    for (const [id, l] of Object.entries(live)) l.update({ attrs: { ...l.base, ...(moment.attrs?.[id] ?? {}) }, on: !!moment.states?.[id], powered, phase, glow: { r: moment.light[id + '#r'] ?? 0, g: moment.light[id + '#g'] ?? 0, b: moment.light[id + '#b'] ?? 0 }, speed: (moment as any).speed?.[id] ?? 0, angle: (moment as any).servo?.[id]?.angle, dead: ['r', 'g', 'b'].filter((k) => moment.state[id + '#' + k] === 'open' || moment.state[id + '#' + k] === 'short') });
    if (moment.car) placeCar(moment.car);
    for (const [id, b] of Object.entries(buttons)) b.cap.position.y = b.y - (moment.pressed?.[id] ? 0.7 : 0);
    for (const [id, sc] of Object.entries(screens)) {
      const fr = moment.screens?.[id] ?? null; if (fr === sc.shown) continue; sc.shown = fr;
      const g2 = sc.canvas.getContext('2d')!, img = g2.createImageData(128, 64);
      for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) { const on = !!fr?.on && ((((fr.ram[(y >> 3) * 128 + x] >> (y & 7)) & 1) === 1) !== fr.invert), k = (y * 128 + x) * 4; img.data[k] = on ? 127 : 3; img.data[k + 1] = on ? 227 : 4; img.data[k + 2] = on ? 255 : 7; img.data[k + 3] = 255; }
      g2.putImageData(img, 0, 0); sc.tex.needsUpdate = true;
    }
    phase += dt;
    for (const [id, w] of Object.entries(wires)) {
      const a = Math.abs(moment.amps[`wire:${id}`] ?? 0), on = a > 1e-4, pos = w.flow.geometry.getAttribute('position') as THREE.BufferAttribute, n = pos.count;
      const speed = 0.25 + Math.min(1.6, a * 18), dir = (moment.amps[`wire:${id}`] ?? 0) >= 0 ? 1 : -1;
      for (let i = 0; i < n; i++) { let u = ((i / n + phase * speed * 0.35 * dir) % 1 + 1) % 1; const p = w.curve.getPoint(u); pos.setXYZ(i, p.x, p.y + 0.9, p.z); }
      pos.needsUpdate = true;
      (w.flow.material as THREE.PointsMaterial).opacity = on ? Math.min(1, 0.35 + a * 12) : 0;
      (w.flow.material as THREE.PointsMaterial).color.set(a > 0.04 ? '#ff7a5c' : '#fff2c4');
      w.mat.emissiveIntensity = selected === `wire:${id}` ? 0.5 : 0;
    }
    const now = performance.now();
    for (let i = pulses.length - 1; i >= 0; i--) { const q = pulses[i], k = (now - q.born) / 420; if (k > 1) { scene.remove(q.mesh); q.mesh.geometry.dispose(); pulses.splice(i, 1); continue; } q.mesh.scale.setScalar(1 + k * 3.2); (q.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - k; }
    for (let i = smoke.length - 1; i >= 0; i--) { const s = smoke[i], k = (now - s.born) / 1800; if (k < 0) { s.mesh.visible = false; continue; } s.mesh.visible = true; if (k > 1) { scene.remove(s.mesh); smoke.splice(i, 1); continue; } s.mesh.position.y = s.at.y + k * 26; s.mesh.scale.setScalar(1 + k * 3); (s.mesh.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - k); }
  }

  // 孔高亮：摆元件 / 挪导线时，能插的孔亮起来
  const cBase = new THREE.Color('#201f1b'), cArm = new THREE.Color('#3ad17f'), cBad = new THREE.Color('#ff5f72');
  function armHoles(on: boolean, bad: Set<string> = new Set(), busy: Set<string> = new Set()) {
    armed = on;
    holes.forEach((h, i) => holeIM.setColorAt(i, !on || busy.has(h) ? cBase : bad.has(h) ? cBad : cArm));
    holeIM.instanceColor!.needsUpdate = true; (holeIM.material as THREE.MeshStandardMaterial).emissive.set(on ? '#1d6b43' : '#000'); (holeIM.material as THREE.MeshStandardMaterial).emissiveIntensity = on ? 0.6 : 0;
  }
  /** 只让这几个孔 / 针脚亮起来（拖线时提示「这只脚该接到哪」）；null = 都不亮 */
  const hintG = new THREE.Group(); scene.add(hintG);
  function lightHoles(set: Set<string> | null) {
    hintG.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); hintG.clear();
    if (set && set.size <= 160) { const geo = new THREE.CylinderGeometry(1.15, 1.15, 0.5, 14), mat = new THREE.MeshBasicMaterial({ color: '#3ad17f', transparent: true, opacity: 0.95, depthTest: false }), im = new THREE.InstancedMesh(geo, mat, set.size), mx = new THREE.Matrix4(); let k = 0; for (const h of set) { const p = terminalPos(h); if (p) { mx.setPosition(p.x, p.y + 0.5, p.z); im.setMatrixAt(k++, mx); } } im.count = k; im.renderOrder = 7; hintG.add(im); }
    holes.forEach((h, i) => holeIM.setColorAt(i, set?.has(h) ? cArm : cBase));
    holeIM.instanceColor!.needsUpdate = true; (holeIM.material as THREE.MeshStandardMaterial).emissive.set(set ? '#1d6b43' : '#000'); (holeIM.material as THREE.MeshStandardMaterial).emissiveIntensity = set ? 0.9 : 0;
  }
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down: [number, number] | null = null, grabbed = false;
  const aim = (x: number, y: number) => { const r = canvas.getBoundingClientRect(); ptr.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, camera); };
  /** 页面上这一点底下是什么：元件、导线（哪一头的插头）、孔 */
  function hitAt(x: number, y: number): Hit | null {
    aim(x, y);
    for (const hit of ray.intersectObjects([dyn, boards], true)) {
      let o: THREE.Object3D | null = hit.object; while (o && !o.userData.part && !o.userData.wire) o = o.parent;
      if (o?.userData.wire) return { wire: o.userData.wire, end: o.userData.end };
      if (o?.userData.part) return { part: o.userData.part };
    }
    const bare = ray.intersectObject(holeIM)[0]; return bare?.instanceId != null ? { hole: holes[bare.instanceId] } : null;
  }
  /** 离页面上这一点最近的孔 / 针脚（max 像素以内）。孔很小，拖的时候靠它吸附 */
  let holeXY: Array<[number, number]> | null = null;
  function holeNear(x: number, y: number, max = 16): string | null {
    if (!holeXY) { camera.updateMatrixWorld(); const r = canvas.getBoundingClientRect(), v = new THREE.Vector3(); holeXY = holes.map((h) => { v.copy(terminalPos(h)!).project(camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }); }
    let best = -1, bd = max * max; holeXY.forEach(([hx, hy], i) => { const d = (hx - x) ** 2 + (hy - y) ** 2; if (d < bd) { bd = d; best = i; } });
    return best < 0 ? null : holes[best];
  }
  // 捕获阶段先问：要拖东西的话，赶在转镜头的控制器看到这次按下之前把它停掉
  canvas.addEventListener('pointerdown', (e) => {
    down = [e.clientX, e.clientY]; holeXY = null; grabbed = false;
    if (!opts.onGrab || e.button > 0) return;
    const hit = hitAt(e.clientX, e.clientY) ?? {};
    if (opts.onGrab({ ...hit, near: holeNear(e.clientX, e.clientY, e.pointerType === 'touch' ? 22 : 12) }, e)) { grabbed = true; controls.enabled = false; }
  }, { capture: true });
  canvas.addEventListener('pointerup', (e) => {
    const moved = !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6;
    if (grabbed) { grabbed = false; controls.enabled = true; }
    if (moved) return;                                                                   // 拖动是转视角（或者在拖东西），不算点
    if (opts.preferHole?.()) { const h = holeNear(e.clientX, e.clientY, e.pointerType === 'touch' ? 24 : 16); if (h) { opts.onPick({ hole: h }); return; } }
    aim(e.clientX, e.clientY);
    if (armed) { const hit = ray.intersectObject(holeIM)[0]; if (hit?.instanceId != null) { opts.onPick({ hole: holes[hit.instanceId] }); return; } }
    opts.onPick(hitAt(e.clientX, e.clientY));
  });
  canvas.addEventListener('pointercancel', () => { if (grabbed) { grabbed = false; controls.enabled = true; } });
  // 拖的时候画的东西：一根跟着手走的线、落点上的圈、元件的影子、接上那一下的光圈
  const dragG = new THREE.Group(), ghostG = new THREE.Group(); scene.add(dragG, ghostG);
  const wipe = (g: THREE.Group) => { g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); g.clear(); };
  const glowMat = (c: string, opacity = 0.9) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.7, roughness: 0.4, transparent: true, opacity, depthWrite: false });
  function rubber(from: string | null, to: string | null, xy: [number, number] | null, color = '#3ad17f') {
    wipe(dragG); const a = from && terminalPos(from); if (!a) return;
    let b = to ? terminalPos(to) : null;
    if (!b && xy) { aim(xy[0], xy[1]); b = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP), new THREE.Vector3()); }
    if (!b) return;
    const lift = 7, mat = glowMat(color), up = (p: THREE.Vector3) => p.clone().setY(p.y + lift);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(wireCurve(up(a), up(b)), 28, 0.75, 8), mat); tube.renderOrder = 7; dragG.add(tube);
    for (const p of [a, b]) { const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, lift, 8), glowMat(color)); pin.position.set(p.x, p.y + lift / 2, p.z); dragG.add(pin); }
    if (to) { const ring = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.32, 8, 28), glowMat(color, 1)); ring.rotation.x = Math.PI / 2; ring.position.set(b.x, b.y + 0.4, b.z); ring.renderOrder = 8; dragG.add(ring); }
  }
  /** 元件的影子：每只脚一根针，上面一块半透明的身子。ok 决定绿还是红 */
  function ghost(list: string[], ok = true, part?: { type: string; attrs?: Record<string, any>; at: Record<string, string> }) {
    wipe(ghostG); const pts = list.map((h) => terminalPos(h)).filter(Boolean) as THREE.Vector3[]; if (!pts.length) return;
    const c = ok ? '#3ad17f' : '#ff5f72';
    // 有元件本身的模型就用它：半透明、带一点绿 / 红；造不出来再退回方块
    let real: THREE.Group | null = null;
    if (part) { try { real = makePart({ id: '__ghost', type: part.type, attrs: part.attrs, at: part.at } as any); } catch { real = null; } for (const t of [leds, live, buttons, screens] as Array<Record<string, unknown>>) delete t.__ghost; for (const k of [...EXTRA.keys()]) if (k.startsWith('__ghost:')) EXTRA.delete(k); }
    if (real) {
      real.traverse((o) => { o.userData = {}; const l = o as THREE.Light; if (l.isLight) l.intensity = 0; const m = o as THREE.Mesh; if (!m.isMesh) return; const one = (x: THREE.Material) => { const y = x.clone() as THREE.MeshStandardMaterial; y.transparent = true; y.opacity = 0.88; y.depthWrite = false; if (y.emissive) { y.emissive.set(c); y.emissiveIntensity = 0.75; } return y; }; m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material); m.castShadow = false; });
      ghostG.add(real);
      { const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z), halo = new THREE.Mesh(new THREE.BoxGeometry(Math.max(...xs) - Math.min(...xs) + 6, 0.3, Math.max(...zs) - Math.min(...zs) + 6), glowMat(c, 0.38)); halo.position.set((Math.max(...xs) + Math.min(...xs)) / 2, pts[0].y + 0.25, (Math.max(...zs) + Math.min(...zs)) / 2); halo.renderOrder = 6; ghostG.add(halo); }
      for (const p of pts) { const ring = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.34, 8, 20), glowMat(c, 1)); ring.rotation.x = Math.PI / 2; ring.position.set(p.x, p.y + 0.4, p.z); ghostG.add(ring); }
      return;
    }
    for (const p of pts) { const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 6, 8), glowMat(c)); pin.position.set(p.x, p.y + 3, p.z); ghostG.add(pin); const ring = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.25, 8, 20), glowMat(c, 1)); ring.rotation.x = Math.PI / 2; ring.position.set(p.x, p.y + 0.4, p.z); ghostG.add(ring); }
    const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z), w = Math.max(...xs) - Math.min(...xs) + 3.2, d = Math.max(...zs) - Math.min(...zs) + 3.2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, 4.5, d), glowMat(c, 0.45)); body.position.set((Math.max(...xs) + Math.min(...xs)) / 2, pts[0].y + 8, (Math.max(...zs) + Math.min(...zs)) / 2); ghostG.add(body);
  }
  /** 万用表的两支表笔：针尖扎在孔上，笔杆斜着朝人这边 */
  const probeG = new THREE.Group(); scene.add(probeG);
  function probes(red: string | null, black: string | null) {
    wipe(probeG);
    for (const [t, color, lean] of [[red, '#e5332a', 1], [black, '#1b1b1f', -1]] as const) {
      const p = t ? terminalPos(t) : null; if (!p) continue;
      const dir = new THREE.Vector3(lean * 0.34, 0.86, 0.38).normalize(), seg = (from: number, to: number, r: number, m: THREE.Material) => { const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, to - from, 14), m); mesh.position.copy(p).addScaledVector(dir, (from + to) / 2); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); mesh.castShadow = true; probeG.add(mesh); };
      seg(0, 9, 0.38, new THREE.MeshStandardMaterial({ color: '#d7dae0', metalness: 0.9, roughness: 0.25 }));
      seg(9, 12, 1.0, new THREE.MeshStandardMaterial({ color, roughness: 0.5 })); seg(12, 44, 1.9, new THREE.MeshStandardMaterial({ color, roughness: 0.45 }));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.3, 8, 24), glowMat(color === '#1b1b1f' ? '#9aa0aa' : color, 1)); ring.rotation.x = Math.PI / 2; ring.position.set(p.x, p.y + 0.4, p.z); ring.renderOrder = 8; probeG.add(ring);
    }
  }
  const pulses: Array<{ mesh: THREE.Mesh; born: number }> = [];
  function pulse(t: string, color = '#3ad17f') { const p = terminalPos(t); if (!p) return; const mesh = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.3, 8, 28), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthTest: false })); mesh.rotation.x = Math.PI / 2; mesh.position.set(p.x, p.y + 0.6, p.z); mesh.renderOrder = 9; scene.add(mesh); pulses.push({ mesh, born: performance.now() }); }
  // 鼠标滑过一个孔：它所在的那条金属片亮一下（触屏上靠点）
  let hoverAt = 0;
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons || performance.now() - hoverAt < 60) return; hoverAt = performance.now();
    const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObject(holeIM)[0], hole = hit?.instanceId != null ? holes[hit.instanceId] : null;
    opts.onHover?.(hole);
  });

  /** 画面上被浮层盖住的边（像素）：镜头的中心挪到剩下看得见的地方 */
  let covered = { left: 0, top: 0, bottom: 0 };
  function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w / h < 1 ? 50 : 36; if (covered.left || covered.top || covered.bottom) camera.setViewOffset(w, h, -covered.left / 2, (covered.bottom - covered.top) / 2, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix(); }
  new ResizeObserver(resize).observe(canvas); resize();
  let last = performance.now();
  renderer.setAnimationLoop(() => { const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; controls.update(); frame(dt); renderer.render(scene, camera); });
  const VIEWS: Record<string, [THREE.Vector3, THREE.Vector3]> = {
    desk: [new THREE.Vector3(-19, 168, 214), new THREE.Vector3(-19, 6, 8)],
    top: [new THREE.Vector3(-28, 320, 1), new THREE.Vector3(-28, 0, 0)],
    uno: [new THREE.Vector3(-70, 70, 78), new THREE.Vector3(-74, 6, 0)],
    board: [new THREE.Vector3(34, 62, 72), new THREE.Vector3(28, 10, 2)],
  };
  // ── 小车的场地：桌子右边的一块地板，按实际大小（毫米）。小车是照常见的两轮底盘画的 ──
  const FLOOR_Y = -750, FIELD_X = 950, fieldG = new THREE.Group(); scene.add(fieldG);
  let fieldCfg: any = null, carG: THREE.Group | null = null, wheels: THREE.Object3D[] = [], lastPath = 0;
  const fieldPos = (x: number, y: number) => new THREE.Vector3(FIELD_X + x * 10, FLOOR_Y, (fieldCfg.arena[1] / 2 - y) * 10);
  function field(c: any | null) {
    fieldG.clear(); fieldCfg = c; carG = null; wheels = []; if (!c) return;
    const [W, H] = c.arena as [number, number], cx = FIELD_X + W * 5;
    const fc = document.createElement('canvas'); fc.width = 1024; fc.height = Math.round((1024 * H) / W); const g = fc.getContext('2d')!;
    g.fillStyle = '#b8a888'; g.fillRect(0, 0, fc.width, fc.height); let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const plank = 1024 / 10; for (let k = 0; k < 10; k++) { const tone = 0.9 + rnd() * 0.18; g.fillStyle = `rgb(${Math.round(186 * tone)},${Math.round(160 * tone)},${Math.round(120 * tone)})`; g.fillRect(k * plank, 0, plank, fc.height); g.fillStyle = 'rgba(60,40,20,.3)'; g.fillRect(k * plank, 0, 1.5, fc.height); for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(90,60,30,${0.04 + rnd() * 0.07})`; g.lineWidth = 1; const x0 = k * plank + rnd() * plank; g.beginPath(); g.moveTo(x0, 0); g.lineTo(x0 + (rnd() - 0.5) * 8, fc.height); g.stroke(); } }
    const tex = new THREE.CanvasTexture(fc); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * 10 + 600, H * 10 + 600), new THREE.MeshStandardMaterial({ color: '#6f6a62', roughness: 0.9 })); floor.rotation.x = -Math.PI / 2; floor.position.set(cx, FLOOR_Y - 1, 0); floor.receiveShadow = true;
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(W * 10, H * 10), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 })); pad.rotation.x = -Math.PI / 2; pad.position.set(cx, FLOOR_Y, 0); pad.receiveShadow = true;
    fieldG.add(floor, pad);
    const wallM = new THREE.MeshStandardMaterial({ color: '#ece8de', roughness: 0.8 }), wall = (w: number, d: number, x: number, z: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 120, d), wallM); m.position.set(x, FLOOR_Y + 60, z); m.castShadow = true; m.receiveShadow = true; fieldG.add(m); };
    wall(W * 10 + 40, 20, cx, -H * 5 - 10); wall(W * 10 + 40, 20, cx, H * 5 + 10); wall(20, H * 10, FIELD_X - 10, 0); wall(20, H * 10, FIELD_X + W * 10 + 10, 0);
    for (const [bx, by, bw, bh] of (c.boxes ?? []) as number[][]) { const m = new THREE.Mesh(new THREE.BoxGeometry(bw * 10, 150, bh * 10), new THREE.MeshStandardMaterial({ color: '#a47c4f', roughness: 0.85 })); const p = fieldPos(bx + bw / 2, by + bh / 2); m.position.set(p.x, FLOOR_Y + 75, p.z); m.castShadow = true; fieldG.add(m); }
    // 小车：亚克力底板、两只黄色减速马达带轮子、后面一颗万向球、板上是面包板和开发板、车头一只超声波、车尾电池盒
    const car = new THREE.Group(), R = c.wheel * 10, tr = c.track * 10, nose = c.nose * 10, wd = c.width * 10, st = (col: string, rough = 0.5, metal = 0) => new THREE.MeshStandardMaterial({ color: col, roughness: rough, metalness: metal });
    const bx = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; car.add(o); return o; };
    const deck = R + 6; bx(nose + 60, 3, wd - 40, new THREE.MeshPhysicalMaterial({ color: '#e8eef2', roughness: 0.15, transparent: true, opacity: 0.55 }), nose / 2 - 30, deck, 0);
    for (const s of [-1, 1]) {
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 26, 40), st('#1b1b1e', 0.9)), hub = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.72, R * 0.72, 27, 32), st('#f2c21a', 0.5)), w = new THREE.Group();
      tire.rotation.x = Math.PI / 2; hub.rotation.x = Math.PI / 2; w.add(tire, hub); for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(R * 1.3, 5, 28), st('#d9aa12', 0.5)); sp.rotation.z = (k * Math.PI) / 5; w.add(sp); }
      w.position.set(0, R, s * (tr / 2)); tire.castShadow = true; car.add(w); wheels.push(w);
      bx(64, 22, 19, st('#f2c21a', 0.45), 14, R, s * (tr / 2 - 28)); const can = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 10.5, 27, 20), st('#c9ccd2', 0.3, 0.8)); can.rotation.z = Math.PI / 2; can.position.set(58, R, s * (tr / 2 - 28)); car.add(can);
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(7, 16, 12), st('#c9ccd2', 0.25, 0.9)); ball.position.set(nose - 22, 7, 0); car.add(ball); bx(14, deck - 12, 14, st('#2a2a2e', 0.6), nose - 22, (deck + 12) / 2, 0);
    bx(82, 9, 54, st('#f0efe9', 0.75), 30, deck + 6, 0);                                             // 面包板
    bx(69, 2, 53, st('#0b7d86', 0.5), -28, deck + 14, 0); bx(12, 11, 16, st('#c9ccd2', 0.3, 0.8), -56, deck + 21, -14); bx(34, 8, 9, st('#141416', 0.6), -20, deck + 19, 20);      // 开发板
    bx(58, 17, 32, st('#141416', 0.6), -34, deck - 12, 0);                                           // 电池盒吊在底板下面
    bx(1.6, 20, 45, st('#1f55b8', 0.5), nose - 4, deck + 13, 0); for (const s of [-1, 1]) { const eye = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 12, 24), st('#c9ccd2', 0.3, 0.85)); eye.rotation.z = Math.PI / 2; eye.position.set(nose + 3, deck + 13, s * 13); car.add(eye); }      // 超声波
    fieldG.add(car); carG = car; lastPath = 0; placeCar({ x: c.start[0], y: c.start[1], deg: c.start[2] });
  }
  function placeCar(p: { x: number; y: number; deg: number; path?: number }) {
    if (!carG || !fieldCfg) return; const at = fieldPos(p.x, p.y); carG.position.copy(at); carG.rotation.y = (p.deg * Math.PI) / 180;
    if (p.path != null) { const turn = ((p.path - lastPath) * 10) / (fieldCfg.wheel * 10); for (const w of wheels) w.rotation.z -= turn; lastPath = p.path; }
  }
  function view(name: string) {
    if (name === 'field' && fieldCfg) { const [W, H] = fieldCfg.arena as [number, number], cx = FIELD_X + W * 5; controls.maxDistance = 6000; scene.fog = null; camera.far = 12000; camera.updateProjectionMatrix(); controls.target.set(cx, FLOOR_Y + 40, 0); camera.position.set(cx - W * 0.6, FLOOR_Y + W * 10.5, H * 10 * 1.9); return; }
    controls.maxDistance = 520; if (!scene.fog) scene.fog = new THREE.Fog('#17140f', 520, 1100); camera.far = 3000; camera.updateProjectionMatrix();
    if (name === 'esp' && espAt) { camera.position.set(espAt.x - 6, 62, espAt.z + 70); controls.target.copy(espAt); return; }
    if (uno && VIEWS[name]) { camera.position.copy(VIEWS[name][0]); controls.target.copy(VIEWS[name][1]); if (name === 'desk' && diagram.parts.some((p) => opts.defs[p.type]?.model?.kind === 'keypad')) { camera.position.add(new THREE.Vector3(0, 42, 62)); controls.target.add(new THREE.Vector3(0, 0, 34)); }
      if (name === 'desk' || name === 'top') { const far = Math.max(...[...BBS.values()].map((b) => b.x)) - BB.x; if (far > 10) { const k = name === 'top' ? 1.2 : 0.78; camera.position.add(new THREE.Vector3(far / 2, far * k, name === 'top' ? 0 : far * 1.05)); controls.target.add(new THREE.Vector3(far / 2, 0, 0)); } }      // 右边还拼着一块板：镜头往右挪、退远，两块都装下
      return; }      // 键盘摆在前面的桌面上：镜头退远、往前看一点
    // 没有 Uno：按面包板（和电池盒）占的范围取景
    const xs = [...BBS.values()].map((b) => b.x), zs = [...BBS.values()].map((b) => b.z), hasBat = diagram.parts.some((p) => opts.defs[p.type]?.model?.kind === 'battery'), hasAp = diagram.parts.some((p) => opts.defs[p.type]?.model?.kind === 'wifi-ap');
    const hasGarden = diagram.parts.some((p) => p.type === 'soil-sensor' || p.type === 'water-pump');          // 花盆和水箱摆在面包板右边，路由器在这种场景里挪到了后面
    const x0 = Math.min(...xs) - BB.w / 2 - (hasBat ? 78 : 0), x1 = Math.max(...xs) + BB.w / 2 + (hasGarden ? 96 : hasAp ? 98 : 0), z0 = Math.min(...zs) - BB.d / 2 - (hasGarden && hasAp ? 70 : 0), z1 = Math.max(...zs) + BB.d / 2 + (hasBat ? 8 : hasGarden ? 26 : 0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, k = Math.max(hasBat ? 0.85 : 1, (x1 - x0 + 16) / 104, (z1 - z0) / 66) * (camera.aspect < 1 ? 1.02 : 1) * (hasGarden ? 1.3 : 1);      // 花盆和水箱比板子高得多，镜头退远一点才装得下
    if (name === 'top') { camera.position.set(cx, 235 * k, cz + 1); controls.target.set(cx, 0, cz); }
    else if (name === 'close') { const b = [...BBS.values()][0]; camera.position.set(b.x, 128 * (camera.aspect < 1 ? 1.5 : 1), b.z + 34); controls.target.set(b.x, TOP, b.z + 14); }      // 讲解用：凑近了从上往下看第一块面包板，画面下方留给讲解卡片
    else if (name === 'board') { const b = [...BBS.values()][0]; camera.position.set(b.x, 150, b.z + 46); controls.target.set(b.x, TOP, b.z + 2); }
    else { camera.position.set(cx - 2, 100 * k, cz + 118 * k); controls.target.set(cx, 8, cz + 2); }
  }
  return {
    build, setMoment, armHoles, lightHoles, probes, field, hitAt, holeNear, rubber, ghost, pulse,
    /** 现在是不是「看内部」 */
    get xrayOn() { return xrayOn; },
    inset(left: number, top: number, bottom: number) { covered = { left, top, bottom }; resize(); },
    /** 板子有没有通电（电源灯亮不亮） */
    power(on: boolean) { powered = on; },
    /** 端点在页面上的位置（像素），lift 是抬高多少毫米（点插头用）。测试脚本靠它模拟真实点击 */
    screenOf(t: string, lift = 0): [number, number] | null { const p = terminalPos(t); if (!p) return null; camera.updateMatrixWorld(); const v = p.clone().setY(p.y + lift).project(camera), r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
    select(id: string | null) { selected = id; },
    /** 看面包板里面：把所有金属片显示出来 */
    xray(on: boolean) { xrayOn = on; paintStrips(); },
    /** 让一个孔所在的那条金属片亮起来（null = 都不亮） */
    strip(hole: string | null) { const k = hole ? stripOf(hole) : null; if (k === hot) return; hot = k; paintStrips(); },
    view,
    /** 把镜头对准一个不插在面包板上的元件（路由器） */
    focusPart(id: string) { const k = diagram.parts.filter((p) => opts.defs[p.type]?.model?.kind === 'wifi-ap').findIndex((p) => p.id === id), r = routers[k]; if (r) { controls.target.lerp(new THREE.Vector3(r.at.x, 30, r.at.z), 0.85); camera.position.lerp(new THREE.Vector3(r.at.x - 48, 135, r.at.z + 215), 0.9); } },
    focus(t: string) { const p = terminalPos(t); if (p) { controls.target.lerp(p, 0.85); camera.position.lerp(new THREE.Vector3(p.x + 8, 96, p.z + 62), 0.85); } },      // 俯角大一点，前排的插头不会挡住要看的元件
  };
}
