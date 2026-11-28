// 3D 工作台：桌面、面包板、Uno、元件、导线。单位是毫米。
// 元件都是程序化生成的（尺寸按实物），所以每只脚、每个孔的位置都是准的，接线图里的端点能直接换成坐标。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Diagram, PartDef } from '../../../packages/board/src/index.ts';
import { buildUno, UNO_PINS, UNO_SIZE } from './models/uno.ts';
import { buildC3DevKitM1, C3_PINS, C3_SIZE } from './models/esp32c3-devkitm1.ts';

export type Moment = { light: Record<string, number>; state: Record<string, string>; amps: Record<string, number>; pins: Record<string, 0 | 1>; pressed?: Record<string, boolean>; /** 这一刻空中有没有 Wi-Fi 帧在飞（路由器的天线上画一圈圈电波） */ air?: boolean; screens?: Record<string, { on: boolean; invert: boolean; ram: Uint8Array }> };
type Opts = { defs: Record<string, PartDef>; onPick: (hit: { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string } | null) => void; onHover?: (hole: string | null) => void };

const P = 2.54;
const BB = { x: 28, z: 0, cols: 30, w: 30 * P + 6, d: 54 };   // 第一块面包板的中心和外形（400 孔的半尺寸板：约 82 × 54 × 8.5mm）
const UNO = { x: -76, z: 0 };                                // Uno 中心；板上坐标 (bx, by) → 世界 (UNO.x − w/2 + bx, UNO.z + d/2 − by)
const ROWZ: Record<string, number> = { a: 13.97, b: 11.43, c: 8.89, d: 6.35, e: 3.81, f: -3.81, g: -6.35, h: -8.89, i: -11.43, j: -13.97 };
const RAILZ: Record<string, number> = { bn: 19.6, bp: 22.14, tn: -19.6, tp: -22.14 };
const TOP = 8.5;                                             // 面包板顶面高度
/** 电源轨上第 i 个孔（1–25）对着第几列：5 个一组，组和组之间空一列，从第 2 列排到第 30 列 */
const railCol = (i: number) => i + Math.floor((i - 1) / 5) + 1;
/** 每块面包板的中心。第一块在老位置；后面的按 attrs.dock 拼在前一块的后面（back，默认）、前面（front）或右边（right），和实物靠燕尾槽拼接一样紧挨着 */
const BBS = new Map<string, { x: number; z: number }>([['bb', { x: BB.x, z: BB.z }]]);
export function layoutBoards(d: Diagram, defs: Record<string, PartDef>): boolean {
  const next = new Map<string, { x: number; z: number }>(); let prev = { x: BB.x, z: BB.z }, first = true;
  for (const p of d.parts) {
    if (!defs[p.type]?.breadboard) continue;
    const dock = p.attrs?.dock ?? 'back', at = first ? prev : dock === 'right' ? { x: prev.x + BB.w, z: prev.z } : dock === 'front' ? { x: prev.x, z: prev.z + BB.d } : { x: prev.x, z: prev.z - BB.d };
    next.set(p.id, at); prev = at; first = false;
  }
  if (!next.size) next.set('bb', { x: BB.x, z: BB.z });
  const same = next.size === BBS.size && [...next].every(([k, v]) => BBS.get(k)?.x === v.x && BBS.get(k)?.z === v.z);
  if (!same) { BBS.clear(); for (const [k, v] of next) BBS.set(k, v); }
  return !same;
}
export const boardIds = () => [...BBS.keys()];
/** 一个孔属于哪条金属片：'bb:e12' → 'bb:g0c12'，'bb:tp.3' → 'bb:tp' */
export function stripOf(t: string): string | null {
  const [part, pin] = t.split(':'), m = /^([a-j])(\d+)$/.exec(pin ?? ''), r = /^([a-z]{2})\.(\d+)$/.exec(pin ?? '');
  if (!BBS.has(part)) return null;
  return m ? `${part}:g${'abcde'.includes(m[1]) ? 0 : 1}c${m[2]}` : r && RAILZ[r[1]] != null ? `${part}:${r[1]}` : null;
}

/** 端点 → 世界坐标（毫米）。'bb:e12'、'bb:tp.3'、'uno:D13'、'uno:GND' */
export function terminalPos(t: string): THREE.Vector3 | null {
  const [part, pin] = t.split(':'), at = BBS.get(part);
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
  for (const id of BBS.keys()) {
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
  scene.background = new THREE.Color('#101013');
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(36, 1, 1, 3000);
  camera.position.set(-28, 150, 190);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(-28, 6, 2); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.48; controls.minDistance = 60; controls.maxDistance = 520;
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2); sun.position.set(-120, 260, 140); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 10, far: 700 }); sun.shadow.bias = -0.0004;
  scene.add(sun, new THREE.HemisphereLight('#cfd8ff', '#2a2420', 0.35));

  // 桌面：防静电垫的灰绿色，带一点网格
  {
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!;
    g.fillStyle = '#26302c'; g.fillRect(0, 0, 512, 512); g.strokeStyle = 'rgba(255,255,255,.045)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
    for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`; g.fillRect(Math.random() * 512, Math.random() * 512, 1, 1); }
    const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(12, 12); tex.colorSpace = THREE.SRGBColorSpace;
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
    desk.rotation.x = -Math.PI / 2; desk.receiveShadow = true; scene.add(desk);
  }
  const metal = new THREE.MeshStandardMaterial({ color: '#c9ccd2', metalness: 0.9, roughness: 0.28 });
  const shadow = (o: THREE.Object3D) => { o.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };

  // 面包板：白色塑料体 + 孔（实例化的小方孔）+ 电源轨色线 + 行列标记 + 里面的金属片（透视时才看得见）
  let holes: string[] = [], holeIM: THREE.InstancedMesh = null as any;
  const bbGroup = new THREE.Group(); scene.add(bbGroup);
  const strips = new Map<string, THREE.Mesh>(); let xrayOn = false, hot: string | null = null;
  const bbTex = (() => {
    const w = BB.w, d = BB.d, c = document.createElement('canvas'); c.width = 1640; c.height = 1080; const g = c.getContext('2d')!, sx = c.width / w, sz = c.height / d;
    g.fillStyle = '#f1efe8'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#d9d6cc'; g.fillRect(0, (d / 2 - 1.5) * sz, c.width, 3 * sz);                                 // 中间的槽
    for (const [r, col] of [['bp', '#e5484d'], ['bn', '#3b82f6'], ['tp', '#e5484d'], ['tn', '#3b82f6']] as const) { g.fillStyle = col; g.fillRect((w / 2 - 13.5 * P - 1.6) * sx, (d / 2 + RAILZ[r] + (RAILZ[r] > 0 ? (r === 'bp' ? 1.3 : -1.6) : (r === 'tp' ? -1.6 : 1.3))) * sz, (28 * P + 3.2) * sx, 0.35 * sz); }
    g.font = `bold ${1.7 * sz}px ui-monospace, Consolas, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [r, sign, col] of [['bp', '+', '#e5484d'], ['bn', '−', '#3b82f6'], ['tp', '+', '#e5484d'], ['tn', '−', '#3b82f6']] as const) { g.fillStyle = col; g.fillText(sign, 1.7 * sx, (d / 2 + RAILZ[r]) * sz); g.fillText(sign, c.width - 1.7 * sx, (d / 2 + RAILZ[r]) * sz); }
    g.fillStyle = '#8a877d'; g.font = `${1.5 * sz}px ui-monospace, Consolas, monospace`;
    for (let col = 1; col <= BB.cols; col++) if (col === 1 || col % 5 === 0) { const x = (w / 2 + (col - 15.5) * P) * sx; g.fillText(String(col), x, (d / 2 + 16.3) * sz); g.fillText(String(col), x, (d / 2 - 16.3) * sz); }
    for (const [r, z] of Object.entries(ROWZ)) { g.fillText(r, 1.6 * sx, (d / 2 + z) * sz); g.fillText(r, c.width - 1.6 * sx, (d / 2 + z) * sz); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
  })();
  const copper = () => new THREE.MeshStandardMaterial({ color: '#f0a23c', metalness: 0.55, roughness: 0.35, emissive: '#ff9a1f', emissiveIntensity: 0.25, transparent: true, opacity: 0.78, depthWrite: false });
  function paintStrips() { for (const [k, m] of strips) { const on = k === hot; m.visible = xrayOn || on; const mat = m.material as THREE.MeshStandardMaterial; mat.emissiveIntensity = on ? 2.4 : 0.25; mat.opacity = on ? 1 : 0.7; mat.color.set(on ? '#ffd27a' : '#f0a23c'); m.scale.set(on ? 1.5 : 1, on ? 3 : 1, 1); m.renderOrder = on ? 6 : 3; (mat as any).depthTest = !on; } }
  function buildBoards() {
    bbGroup.clear(); strips.clear(); holes = allHoles();
    const side = new THREE.MeshStandardMaterial({ color: '#e9e6dd', roughness: 0.6 }), top = new THREE.MeshStandardMaterial({ map: bbTex, roughness: 0.55 });
    for (const [id, at] of BBS) {
      const body = new THREE.Mesh(new THREE.BoxGeometry(BB.w, TOP, BB.d), [side, side, top, side, side, side]);
      body.position.set(at.x, TOP / 2, at.z); bbGroup.add(shadow(body));
      // 侧面的燕尾榫：实物靠它一块接一块拼起来
      for (const dx of [-24, 0, 24]) { const tab = new THREE.Mesh(new THREE.BoxGeometry(5, TOP * 0.55, 1.6), side); tab.position.set(at.x + dx, TOP * 0.3, at.z - BB.d / 2 - 0.8); bbGroup.add(tab); }
      for (const dz of [-14, 14]) { const tab = new THREE.Mesh(new THREE.BoxGeometry(1.6, TOP * 0.55, 5), side); tab.position.set(at.x + BB.w / 2 + 0.8, TOP * 0.3, at.z + dz); bbGroup.add(tab); }
      // 金属片：中间每列上下各一条（5 个孔），电源轨每条一整根
      for (let c = 1; c <= BB.cols; c++) for (const [g, z] of [[0, (ROWZ.a + ROWZ.e) / 2], [1, (ROWZ.f + ROWZ.j) / 2]] as const) { const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 4 * P + 1.7), copper()); m.position.set(at.x + (c - 15.5) * P, TOP + 0.14, at.z + z); m.visible = false; m.renderOrder = 3; bbGroup.add(m); strips.set(`${id}:g${g}c${c}`, m); }
      for (const [r, z] of Object.entries(RAILZ)) { const m = new THREE.Mesh(new THREE.BoxGeometry(28 * P + 1.7, 0.22, 1.5), copper()); m.position.set(at.x + 0.5 * P, TOP + 0.14, at.z + z); m.visible = false; m.renderOrder = 3; bbGroup.add(m); strips.set(`${id}:${r}`, m); }
    }
    holeIM = new THREE.InstancedMesh(new THREE.BoxGeometry(1.05, 0.5, 1.05), new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.8 }), holes.length);
    const m = new THREE.Matrix4();
    holes.forEach((h, i) => { const p = terminalPos(h)!; m.setPosition(p.x, TOP - 0.2, p.z); holeIM.setMatrixAt(i, m); holeIM.setColorAt(i, new THREE.Color('#1b1b1d')); });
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
  const buttons: Record<string, { cap: THREE.Mesh; y: number }> = {};
  const screens: Record<string, { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; shown: unknown; glow: THREE.MeshBasicMaterial }> = {};
  let espAt: THREE.Vector3 | null = null;
  const routers: Array<{ rings: THREE.Mesh[]; leds: THREE.MeshStandardMaterial[]; at: THREE.Vector3 }> = [];
  let diagram: Diagram = { parts: [], wires: [] };
  const leg = (from: THREE.Vector3, to: THREE.Vector3, r = 0.28) => { const d = to.clone().sub(from), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), metal); m.position.copy(from).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };

  function build(d: Diagram) {
    if (layoutBoards(d, opts.defs)) buildBoards();
    diagram = d; dyn.clear(); for (const k of Object.keys(leds)) delete leds[k]; for (const k of Object.keys(wires)) delete wires[k]; for (const k of Object.keys(buttons)) delete buttons[k]; for (const k of Object.keys(screens)) delete screens[k]; routers.length = 0;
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
    if (first) view('desk');
    for (const p of d.parts) {
      const def = opts.defs[p.type];
      if (def?.model?.kind === 'wifi-ap') {
        // 路由器：放在面包板右后方的桌面上。白色机身、两根天线、正面一排指示灯；天线顶上的圆环是「电波」，有帧在飞的时候才出现
        const b0 = [...BBS.values()][0], [bw, bh, bd] = def.mechanical.body, [ar, ah] = def.mechanical.antenna, at = new THREE.Vector3(b0.x + BB.w / 2 + 22 + bw / 2, 0, b0.z - 12);
        const g = new THREE.Group(); g.userData.part = p.id; g.position.copy(at); g.rotation.y = -0.32;
        const shell = new THREE.MeshStandardMaterial({ color: '#eceef1', roughness: 0.42 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), shell); body.position.y = bh / 2 + 1.5; body.userData.part = p.id;
        const lid = new THREE.Mesh(new THREE.BoxGeometry(bw - 6, 0.6, bd - 6), new THREE.MeshStandardMaterial({ color: '#dfe2e7', roughness: 0.3 })); lid.position.y = bh + 1.7;
        const c = document.createElement('canvas'); c.width = 512; c.height = 96; const x = c.getContext('2d')!; x.fillStyle = '#eceef1'; x.fillRect(0, 0, 512, 96); x.fillStyle = '#5b6470'; x.font = 'bold 40px ui-sans-serif, system-ui, sans-serif'; x.textBaseline = 'middle'; x.fillText((p.attrs?.password ?? def.attrs.password?.default ? '🔒 ' : 'Wi-Fi  ') + String(p.attrs?.ssid ?? def.attrs.ssid.default), 22, 50);
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
        const label = new THREE.Mesh(new THREE.PlaneGeometry(bw * 0.62, bw * 0.62 * 96 / 512), new THREE.MeshBasicMaterial({ map: tex })); label.rotation.x = -Math.PI / 2; label.position.set(-bw * 0.14, bh + 2.02, bd * 0.18);
        const lights: THREE.MeshStandardMaterial[] = [];
        for (let k = 0; k < 4; k++) { const m = new THREE.MeshStandardMaterial({ color: '#1b3a2a', emissive: '#35e08a', emissiveIntensity: 0 }), led = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1, 0.4), m); led.position.set(-bw / 2 + 12 + k * 6.5, bh * 0.55 + 1.5, bd / 2 + 0.1); g.add(led); lights.push(m); }
        const rings: THREE.Mesh[] = [];
        for (const sx of [-1, 1]) {
          const joint = new THREE.Mesh(new THREE.CylinderGeometry(ar + 0.8, ar + 0.8, 7, 14), new THREE.MeshStandardMaterial({ color: '#2a2c30', roughness: 0.5 })); joint.rotation.x = Math.PI / 2; joint.position.set(sx * (bw / 2 - 12), bh * 0.6 + 1.5, -bd / 2 - 2.5);
          const ant = new THREE.Mesh(new THREE.CapsuleGeometry(ar, ah - 2 * ar, 6, 14), new THREE.MeshStandardMaterial({ color: '#2a2c30', roughness: 0.5 })); ant.position.set(sx * (bw / 2 - 12), bh * 0.6 + 1.5 + ah / 2, -bd / 2 - 4); ant.rotation.z = -sx * 0.1;
          g.add(joint, ant);
        }
        for (let k = 0; k < 3; k++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(10, 0.5, 8, 48), new THREE.MeshBasicMaterial({ color: '#59e3a0', transparent: true, opacity: 0, depthWrite: false })); ring.rotation.x = Math.PI / 2; ring.position.set(0, bh + ah * 0.92, -bd / 2 - 4); g.add(ring); rings.push(ring); }
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const foot = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 1.5, 12), new THREE.MeshStandardMaterial({ color: '#33363b', roughness: 0.8 })); foot.position.set(dx * (bw / 2 - 8), 0.75, dz * (bd / 2 - 8)); g.add(foot); }
        g.add(body, lid, label); dyn.add(shadow(g)); routers.push({ rings, leds: lights, at });
        continue;
      }
      if (!def?.model || !p.at) continue;
      const g = new THREE.Group(); g.userData.part = p.id;
      if (def.model.kind === 'battery') {
        // 三节 5 号电池的电池盒：放在面包板左前方的桌面上，红黑两根引线插到板子上
        const pos = terminalPos(p.at[def.model.pos])!, neg = terminalPos(p.at[def.model.neg])!, b0 = BBS.get(pos && p.at[def.model.pos].split(':')[0])!;
        const [bw, bd, bh] = def.mechanical.holder, cx = b0.x - BB.w / 2 - 12 - bw / 2, cz = b0.z + BB.d / 2 - bd / 2 + 6;
        const tray = new THREE.Mesh(new THREE.BoxGeometry(bw, bh * 0.62, bd), new THREE.MeshStandardMaterial({ color: '#141416', roughness: 0.55 })); tray.position.set(cx, bh * 0.31, cz); tray.userData.part = p.id; g.add(tray);
        const wrap = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d')!; const gr = x.createLinearGradient(0, 0, 512, 0); gr.addColorStop(0, '#1f7a4d'); gr.addColorStop(0.72, '#1f7a4d'); gr.addColorStop(0.74, '#d8a531'); gr.addColorStop(1, '#d8a531'); x.fillStyle = gr; x.fillRect(0, 0, 512, 128); x.fillStyle = '#fff'; x.font = 'bold 44px ui-sans-serif, system-ui, sans-serif'; x.textBaseline = 'middle'; x.fillText('AA  1.5V', 60, 64); x.font = 'bold 60px ui-sans-serif, system-ui'; x.fillText('+', 440, 62); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.center.set(0.5, 0.5); t.rotation = Math.PI / 2; t.anisotropy = 8; return t; })();
        const [cl, cr] = def.mechanical.cell;
        for (let k = 0; k < 3; k++) {
          const dir = k % 2 ? -1 : 1, z = cz + (k - 1) * (bd / 3 - 0.6), cell = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, cl - 1.5, 28), [new THREE.MeshStandardMaterial({ map: wrap, roughness: 0.4, metalness: 0.2 }), metal, metal]);
          cell.rotation.z = -dir * Math.PI / 2; cell.position.set(cx, cr + 1.6, z); cell.userData.part = p.id;
          const nub = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 1.5, 16), metal); nub.rotation.z = Math.PI / 2; nub.position.set(cx + dir * (cl / 2), cr + 1.6, z);
          const spring = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, 3, 12, 1, true), metal); spring.rotation.z = Math.PI / 2; spring.position.set(cx - dir * (cl / 2 + 1), cr + 1.6, z);
          g.add(cell, nub, spring);
        }
        for (const [to, col, dz] of [[pos, '#d92b2b', -bd / 2 + 6], [neg, '#151517', bd / 2 - 6]] as const) {
          const from = new THREE.Vector3(cx + bw / 2, bh * 0.4, cz + dz), mid = from.clone().lerp(to, 0.5);
          const curve = new THREE.CatmullRomCurve3([from, from.clone().add(new THREE.Vector3(7, 3, 0)), mid.clone().setY(TOP + 16), to.clone().setY(TOP + 9), to.clone().setY(TOP + 2.5)], false, 'catmullrom', 0.5);
          const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.65, 8), new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 })); tube.userData.part = p.id;
          g.add(tube, leg(to.clone().setY(TOP - 3), to.clone().setY(TOP + 3), 0.3));
        }
      } else if (def.model.kind === 'i2c' && def.model.screen) {
        // 0.96 寸 OLED 模块（四针 I2C）：排针焊在板子上沿、朝下插进面包板，模块平躺在板子上方，屏幕朝上。
        // 尺寸见 parts/oled-ssd1306/part.json 的 mechanical：玻璃和显示区来自面板规格书，电路板是市面上最常见的那一版。
        const pts = Object.values(p.at).map((h) => terminalPos(h)!), cx = pts.reduce((a, q) => a + q.x, 0) / pts.length, pz = pts[0].z, mech = def.mechanical;
        const [pw, pd, pt] = mech.pcb, [gw, gd, gt] = mech.glass, [aw, ad] = mech.active, z0 = pz - mech.header_from_top, yb = TOP + 2.54, gz = z0 + mech.glass_from_top, names = def.pins.map((q: any) => q.id);
        const S = 24, c = document.createElement('canvas'); c.width = Math.round(pw * S); c.height = Math.round(pd * S); const x = c.getContext('2d')!;
        x.fillStyle = '#10397f'; x.fillRect(0, 0, c.width, c.height);
        x.strokeStyle = 'rgba(120,170,255,.16)'; x.lineWidth = 0.25 * S; for (let k = 0; k < 7; k++) { x.beginPath(); x.moveTo((3 + k * 3.4) * S, 3.4 * S); x.lineTo((3 + k * 3.4) * S, (mech.glass_from_top - 0.2) * S); x.stroke(); }
        for (const [hx, hz] of mech.holes as number[][]) { x.fillStyle = '#d2b24a'; x.beginPath(); x.arc(hx * S, hz * S, 1.75 * S, 0, 7); x.fill(); x.fillStyle = '#0b0b0d'; x.beginPath(); x.arc(hx * S, hz * S, 1.05 * S, 0, 7); x.fill(); }
        x.font = `bold ${1.05 * S}px ui-sans-serif, system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
        names.forEach((n: string, k: number) => { const px = (pw / 2 + (k - (names.length - 1) / 2) * P) * S; x.fillStyle = '#d7dbe0'; x.beginPath(); x.arc(px, mech.header_from_top * S, 0.95 * S, 0, 7); x.fill(); x.fillStyle = '#f2f4f7'; x.fillText(n, px, (mech.header_from_top + 1.9) * S); });
        const ptex = new THREE.CanvasTexture(c); ptex.colorSpace = THREE.SRGBColorSpace; ptex.anisotropy = 8;
        const edge = new THREE.MeshStandardMaterial({ color: '#0d2f69', roughness: 0.6 });
        const pcb = new THREE.Mesh(new THREE.BoxGeometry(pw, pt, pd), [edge, edge, new THREE.MeshStandardMaterial({ map: ptex, roughness: 0.45 }), edge, edge, edge]); pcb.position.set(cx, yb + pt / 2, z0 + pd / 2); pcb.userData.part = p.id;
        const glass = new THREE.Mesh(new THREE.BoxGeometry(gw, gt, gd), new THREE.MeshPhysicalMaterial({ color: '#06070a', roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.35 })); glass.position.set(cx, yb + pt + gt / 2, gz + gd / 2); glass.userData.part = p.id;
        const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 64; canvas.getContext('2d')!.fillRect(0, 0, 128, 64);
        const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter;
        const glow = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
        const az = gz + mech.active_from_glass_top;
        const bezel = new THREE.Mesh(new THREE.PlaneGeometry(aw + 1.6, ad + 1.6), new THREE.MeshBasicMaterial({ color: '#0b0d12' })); bezel.rotation.x = -Math.PI / 2; bezel.position.set(cx, yb + pt + gt + 0.012, az + ad / 2);
        const face = new THREE.Mesh(new THREE.PlaneGeometry(aw, ad), glow); face.rotation.x = -Math.PI / 2; face.position.set(cx, yb + pt + gt + 0.02, az + ad / 2); face.userData.part = p.id;
        // 玻璃下沿：驱动芯片（一条细长的灰色硅片）和折到背面去的软排线
        const chip = new THREE.Mesh(new THREE.PlaneGeometry(13.5, 0.9), new THREE.MeshBasicMaterial({ color: '#3a3f4a' })); chip.rotation.x = -Math.PI / 2; chip.position.set(cx, yb + pt + gt + 0.014, az + ad + 2.3);
        const fpcMat = new THREE.MeshStandardMaterial({ color: '#b8742a', roughness: 0.55, metalness: 0.15 });
        const fpc = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.18, pd - mech.glass_from_top - gd + 1.2), fpcMat); fpc.position.set(cx, yb + pt + 0.1, gz + gd + (pd - mech.glass_from_top - gd) / 2 - 0.6);
        const fold = new THREE.Mesh(new THREE.BoxGeometry(12.2, pt + 0.5, 0.3), fpcMat); fold.position.set(cx, yb + pt / 2, z0 + pd + 0.15);   // 软排线从板子下沿折到背面
        const header = new THREE.Mesh(new THREE.BoxGeometry(pts.length * P, 2.54, 2.5), new THREE.MeshStandardMaterial({ color: '#19191c', roughness: 0.5 })); header.position.set(cx, TOP + 1.27, pz);
        g.add(pcb, glass, bezel, face, chip, fpc, fold, header, ...pts.map((q) => leg(q.clone().setY(TOP - 3), q.clone().setY(yb + pt + 0.9), 0.32)));
        for (const q of pts) { const joint = new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.9, 12), metal); joint.position.set(q.x, yb + pt + 0.45, q.z); g.add(joint); }
        screens[p.id] = { canvas, tex, shown: null, glow };
      } else if (def.model.kind === 'switch') {
        // 6 × 6mm 轻触按键：黑色塑料座 3.5mm 高，上面扣一片金属盖板（四角各一个铆点），中间是 Ø3.5 的圆按帽，总高 5mm。
        // 四只脚从两侧出来往下弯，跨在面包板中缝两边（脚距 6.5 × 4.5mm，插进 7.62 的中缝要稍微掰开一点，实物也是这样）。
        const pts = Object.values(p.at).map((h) => terminalPos(h)!), c = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / pts.length);
        const y0 = TOP + 0.3, plastic = new THREE.MeshStandardMaterial({ color: '#17171a', roughness: 0.5 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(6, 3.3, 6), plastic); body.position.set(c.x, y0 + 1.65, c.z); body.userData.part = p.id;
        const plate = new THREE.Mesh(new THREE.BoxGeometry(6.05, 0.25, 6.05), metal); plate.position.set(c.x, y0 + 3.42, c.z); plate.userData.part = p.id;
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.25, 0.28, 24), plastic); ring.position.set(c.x, y0 + 3.5, c.z);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 1.5, 28), new THREE.MeshStandardMaterial({ color: '#232327', roughness: 0.35 })); cap.position.set(c.x, y0 + 4.25, c.z); cap.userData.part = p.id;
        g.add(body, plate, ring, cap);
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.36, 12), plastic); stud.position.set(c.x + dx * 2.35, y0 + 3.5, c.z + dz * 2.35); g.add(stud); }
        // 脚：从座子侧面出来（宽 0.7 的扁脚），向外一点再折下去插进孔里
        for (const q of pts) { const sz = Math.sign(q.z - c.z) || 1, out = new THREE.Vector3(q.x, y0 + 1.1, c.z + sz * 3), knee = new THREE.Vector3(q.x, y0 + 1.0, q.z); g.add(leg(out, knee, 0.33), leg(knee, q.clone().setY(TOP - 3), 0.33)); }
        buttons[p.id] = { cap, y: y0 + 4.25 };
      } else if (def.model.kind === 'diode') {
        // 5mm 直插 LED：透镜 Ø5.0、底部一圈 Ø5.8 × 1.0 的凸缘（负极一侧削平）、总高约 8.6mm，引脚 0.5mm 见方、间距 2.54。
        // 里面看得见两片金属：大的那片（托着芯片的碗）连负极，小的那片连正极。插到面包板上灯体离板面约 3mm。
        const a = terminalPos(p.at[def.model.a])!, k = terminalPos(p.at[def.model.k])!, mid = a.clone().add(k).multiplyScalar(0.5);
        const tint = new THREE.Color(def.variants.color[p.attrs?.color ?? def.variants.default.color].tint);
        const dome = new THREE.MeshPhysicalMaterial({ color: tint, transparent: true, opacity: 0.78, roughness: 0.12, transmission: 0.45, thickness: 3, emissive: tint, emissiveIntensity: 0 });
        const base = 3, dirK = k.clone().sub(a).setY(0); const ang = Math.atan2(-dirK.z, dirK.x);          // 负极在哪一边（削平的那边）
        const lamp = new THREE.Group(); lamp.position.set(mid.x, TOP + base, mid.z); lamp.rotation.y = ang;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 5.1, 32), dome); body.position.y = 1 + 2.55;
        const cap = new THREE.Mesh(new THREE.SphereGeometry(2.5, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), dome); cap.position.y = 1 + 5.1;
        const flat = 0.62, rim = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 1, 32, 1, false, Math.PI / 2 + flat, Math.PI * 2 - 2 * flat), dome); rim.position.y = 0.5;
        const inner = new THREE.MeshStandardMaterial({ color: '#b9bcc4', metalness: 0.85, roughness: 0.3 });
        const anvil = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.6, 0.45), inner); anvil.position.set(0.55, 2.9, 0);                    // 负极：大的那片
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.6, 0.6, 16), inner); cup.position.set(0.35, 4.4, 0);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.9, 0.45), inner); post.position.set(-1.05, 3.05, 0);                    // 正极：小的那片
        lamp.add(body, cap, rim, anvil, cup, post); g.add(lamp);
        g.add(leg(a.clone().setY(TOP - 3), new THREE.Vector3(a.x, TOP + base + 1.6, a.z), 0.27), leg(k.clone().setY(TOP - 3), new THREE.Vector3(k.x, TOP + base + 1.6, k.z), 0.27));
        const light = new THREE.PointLight(tint, 0, 90, 1.6); light.position.set(mid.x, TOP + base + 5, mid.z); g.add(light);
        leds[p.id] = { dome, light, tint };
        body.userData.part = cap.userData.part = rim.userData.part = p.id;
      } else if (def.model.kind === 'resistor') {
        // 1/4W 色环电阻：瓷体 Ø2.3 × 6.3mm，两头略鼓（压上去的金属帽），引线 Ø0.55，弯成门形跨 4 个孔（10.16mm）。
        const a = terminalPos(p.at[def.model.a])!, b = terminalPos(p.at[def.model.b])!, mid = a.clone().add(b).multiplyScalar(0.5), dir = b.clone().sub(a).normalize(), h = TOP + 1.9;
        const prof = [[0, -3.15], [0.75, -3.15], [1.15, -2.95], [1.2, -2.3], [1.05, -1.9], [1.0, -1.5], [1.0, 1.5], [1.05, 1.9], [1.2, 2.3], [1.15, 2.95], [0.75, 3.15], [0, 3.15]].map(([r, y]) => new THREE.Vector2(r, y));
        const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 24), new THREE.MeshStandardMaterial({ color: '#d8c08f', roughness: 0.55 }));
        body.position.set(mid.x, h, mid.z); body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); body.userData.part = p.id; g.add(body);
        // 四环：两位有效数字 + 倍率，隔开一点是金色的误差环（5%）
        const ohms = +(p.attrs?.ohms ?? 220), exp = Math.floor(Math.log10(ohms)) - 1, digits = Math.round(ohms / 10 ** exp);
        const COL = ['#111', '#7a4a21', '#d11', '#f08a1c', '#f2d21b', '#2a9d3a', '#2456d6', '#8a3fc2', '#888', '#fff'];
        [[COL[Math.floor(digits / 10)], -2.3, 1.23], [COL[digits % 10], -1.2, 1.03], [COL[Math.max(0, exp)], -0.3, 1.03], ['#c9a227', 2.3, 1.23]].forEach(([col, off, r]: any) => { const band = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.6, 20), new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, metalness: col === '#c9a227' ? 0.6 : 0 })); band.position.copy(mid).setY(h).addScaledVector(dir, off); band.quaternion.copy(body.quaternion); g.add(band); });
        const ea = a.clone().setY(h), eb = b.clone().setY(h);
        g.add(leg(a.clone().setY(TOP - 3), a.clone().setY(h - 0.5), 0.275), leg(b.clone().setY(TOP - 3), b.clone().setY(h - 0.5), 0.275), leg(a.clone().setY(h - 0.5), ea.clone().addScaledVector(dir, 0.5), 0.275), leg(b.clone().setY(h - 0.5), eb.clone().addScaledVector(dir, -0.5), 0.275), leg(ea.clone().addScaledVector(dir, 0.5), mid.clone().setY(h).addScaledVector(dir, -3.1), 0.275), leg(eb.clone().addScaledVector(dir, -0.5), mid.clone().setY(h).addScaledVector(dir, 3.1), 0.275));
      }
      dyn.add(shadow(g));
    }
    for (const w of d.wires) {
      const a = terminalPos(w.from), b = terminalPos(w.to); if (!a || !b) continue;
      const dist = a.distanceTo(b), lift = Math.min(38, 10 + dist * 0.22), up = (p: THREE.Vector3, h: number) => p.clone().setY(p.y + h);
      const curve = new THREE.CatmullRomCurve3([a.clone().setY(a.y - 2), up(a, 4), up(a.clone().lerp(b, 0.25), lift), up(a.clone().lerp(b, 0.75), lift), up(b, 4), b.clone().setY(b.y - 2)], false, 'catmullrom', 0.4);
      const color = new THREE.Color(w.color ?? '#e5c07b');
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: 0 });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.75, 10), mat); tube.userData.wire = w.id; dyn.add(shadow(tube));
      for (const [end, p] of [['from', a], ['to', b]] as const) { const plug = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 7, 12), new THREE.MeshStandardMaterial({ color: '#1c1c1f', roughness: 0.6 })); plug.position.copy(p).setY(p.y + 3.5); plug.userData.wire = w.id; plug.userData.end = end; dyn.add(shadow(plug)); }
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
      l.dome.emissiveIntensity = dead ? 0 : b * 2.2 + over * 1.5; l.dome.emissive.copy(l.tint).lerp(new THREE.Color('#fff'), Math.min(0.7, over * 0.25));
      l.dome.color.copy(dead ? new THREE.Color('#3a2a22') : l.tint).multiplyScalar(dead ? 1 : 0.32 + 0.68 * Math.min(1, b + over));   // 不亮的时候是暗的有色塑料，亮了才鲜艳 l.dome.opacity = dead ? 0.95 : 0.82;
      l.light.intensity = dead ? 0 : b * 900 * (1 + over);
    }
    if (uno) { uno.led.L.emissiveIntensity = moment.pins['uno:D13'] ? 3.5 : 0; uno.led.ON.emissiveIntensity = powered ? 2.5 : 0; }
    if (esp) esp.led.power.emissiveIntensity = powered ? 2.5 : 0;
    for (const r of routers) {
      r.leds.forEach((m, k) => { m.emissiveIntensity = !powered ? 0 : k === 0 ? 2.2 : k === 1 ? (moment.air ? (Math.sin(phase * 40) > 0 ? 2.6 : 0.2) : 1.2) : 0; });
      r.rings.forEach((ring, k) => { const u = (phase * 0.9 + k / 3) % 1; ring.scale.setScalar(0.4 + u * 4.2); (ring.material as THREE.MeshBasicMaterial).opacity = moment.air ? 0.75 * (1 - u) : 0; });
    }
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
    for (let i = smoke.length - 1; i >= 0; i--) { const s = smoke[i], k = (now - s.born) / 1800; if (k < 0) { s.mesh.visible = false; continue; } s.mesh.visible = true; if (k > 1) { scene.remove(s.mesh); smoke.splice(i, 1); continue; } s.mesh.position.y = s.at.y + k * 26; s.mesh.scale.setScalar(1 + k * 3); (s.mesh.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - k); }
  }

  // 孔高亮：摆元件 / 挪导线时，能插的孔亮起来
  const cBase = new THREE.Color('#1b1b1d'), cArm = new THREE.Color('#3ad17f'), cBad = new THREE.Color('#ff5f72');
  function armHoles(on: boolean, bad: Set<string> = new Set(), busy: Set<string> = new Set()) {
    armed = on;
    holes.forEach((h, i) => holeIM.setColorAt(i, !on || busy.has(h) ? cBase : bad.has(h) ? cBad : cArm));
    holeIM.instanceColor!.needsUpdate = true; (holeIM.material as THREE.MeshStandardMaterial).emissive.set(on ? '#1d6b43' : '#000'); (holeIM.material as THREE.MeshStandardMaterial).emissiveIntensity = on ? 0.6 : 0;
  }
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down: [number, number] | null = null;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;       // 拖动是转视角，不算点
    const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, camera);
    if (armed) { const hit = ray.intersectObject(holeIM)[0]; if (hit?.instanceId != null) { opts.onPick({ hole: holes[hit.instanceId] }); return; } }
    for (const hit of ray.intersectObjects([dyn, boards], true)) {
      let o: THREE.Object3D | null = hit.object; while (o && !o.userData.part && !o.userData.wire) o = o.parent;
      if (o?.userData.wire) { opts.onPick({ wire: o.userData.wire, end: o.userData.end }); return; }
      if (o?.userData.part) { opts.onPick({ part: o.userData.part }); return; }
    }
    const bare = ray.intersectObject(holeIM)[0]; if (bare?.instanceId != null) { opts.onPick({ hole: holes[bare.instanceId] }); return; }
    opts.onPick(null);
  });
  // 鼠标滑过一个孔：它所在的那条金属片亮一下（触屏上靠点）
  let hoverAt = 0;
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons || performance.now() - hoverAt < 60) return; hoverAt = performance.now();
    const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObject(holeIM)[0], hole = hit?.instanceId != null ? holes[hit.instanceId] : null;
    opts.onHover?.(hole);
  });

  function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w / h < 1 ? 50 : 36; camera.updateProjectionMatrix(); }
  new ResizeObserver(resize).observe(canvas); resize();
  let last = performance.now();
  renderer.setAnimationLoop(() => { const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; controls.update(); frame(dt); renderer.render(scene, camera); });
  const VIEWS: Record<string, [THREE.Vector3, THREE.Vector3]> = {
    desk: [new THREE.Vector3(-28, 150, 190), new THREE.Vector3(-28, 6, 2)],
    top: [new THREE.Vector3(-28, 320, 1), new THREE.Vector3(-28, 0, 0)],
    uno: [new THREE.Vector3(-70, 70, 78), new THREE.Vector3(-74, 6, 0)],
    board: [new THREE.Vector3(34, 62, 72), new THREE.Vector3(28, 10, 2)],
  };
  function view(name: string) {
    if (name === 'esp' && espAt) { camera.position.set(espAt.x - 6, 62, espAt.z + 70); controls.target.copy(espAt); return; }
    if (uno && VIEWS[name]) { camera.position.copy(VIEWS[name][0]); controls.target.copy(VIEWS[name][1]); return; }
    // 没有 Uno：按面包板（和电池盒）占的范围取景
    const xs = [...BBS.values()].map((b) => b.x), zs = [...BBS.values()].map((b) => b.z), hasBat = diagram.parts.some((p) => opts.defs[p.type]?.model?.kind === 'battery'), hasAp = diagram.parts.some((p) => opts.defs[p.type]?.model?.kind === 'wifi-ap');
    const x0 = Math.min(...xs) - BB.w / 2 - (hasBat ? 78 : 0), x1 = Math.max(...xs) + BB.w / 2 + (hasAp ? 98 : 0), z0 = Math.min(...zs) - BB.d / 2, z1 = Math.max(...zs) + BB.d / 2 + (hasBat ? 8 : 0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, k = Math.max(hasBat ? 0.85 : 1, (x1 - x0 + 16) / 104, (z1 - z0) / 66) * (camera.aspect < 1 ? 1.25 : 1);
    if (name === 'top') { camera.position.set(cx, 235 * k, cz + 1); controls.target.set(cx, 0, cz); }
    else if (name === 'close') { const b = [...BBS.values()][0]; camera.position.set(b.x, 128 * (camera.aspect < 1 ? 1.5 : 1), b.z + 34); controls.target.set(b.x, TOP, b.z + 14); }      // 讲解用：凑近了从上往下看第一块面包板，画面下方留给讲解卡片
    else if (name === 'board') { const b = [...BBS.values()][0]; camera.position.set(b.x, 150, b.z + 46); controls.target.set(b.x, TOP, b.z + 2); }
    else { camera.position.set(cx - 2, 100 * k, cz + 118 * k); controls.target.set(cx, 8, cz + 2); }
  }
  return {
    build, setMoment, armHoles,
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
    focusPart(id: string) { const k = diagram.parts.filter((p) => opts.defs[p.type]?.model?.kind === 'wifi-ap').findIndex((p) => p.id === id), r = routers[k]; if (r) { controls.target.lerp(new THREE.Vector3(r.at.x, 30, r.at.z), 0.85); camera.position.lerp(new THREE.Vector3(r.at.x - 34, 96, r.at.z + 150), 0.85); } },
    focus(t: string) { const p = terminalPos(t); if (p) { controls.target.lerp(p, 0.8); camera.position.lerp(new THREE.Vector3(p.x + 10, 70, p.z + 80), 0.8); } },
  };
}
