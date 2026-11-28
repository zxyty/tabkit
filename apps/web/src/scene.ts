// 3D 工作台：桌面、面包板、Uno、元件、导线。单位是毫米。
// 元件都是程序化生成的（尺寸按实物），所以每只脚、每个孔的位置都是准的，接线图里的端点能直接换成坐标。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Diagram, PartDef } from '../../../packages/board/src/index.ts';
import { buildUno, UNO_PINS, UNO_SIZE } from './models/uno.ts';
import { buildC3DevKitM1, C3_PINS, C3_SIZE } from './models/esp32c3-devkitm1.ts';

export type Moment = { light: Record<string, number>; state: Record<string, string>; amps: Record<string, number>; pins: Record<string, 0 | 1>; pressed?: Record<string, boolean>; screens?: Record<string, { on: boolean; invert: boolean; ram: Uint8Array }> };
type Opts = { defs: Record<string, PartDef>; onPick: (hit: { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string } | null) => void };

const P = 2.54;
const BB = { x: 28, z: 0, cols: 30 };                       // 面包板中心
const UNO = { x: -76, z: 0 };                                // Uno 中心；板上坐标 (bx, by) → 世界 (UNO.x − w/2 + bx, UNO.z + d/2 − by)
const ROWZ: Record<string, number> = { a: 13.97, b: 11.43, c: 8.89, d: 6.35, e: 3.81, f: -3.81, g: -6.35, h: -8.89, i: -11.43, j: -13.97 };
const RAILZ: Record<string, number> = { bn: 19.6, bp: 22.14, tn: -19.6, tp: -22.14 };
const TOP = 9.6;                                             // 面包板顶面高度

/** 端点 → 世界坐标（毫米）。'bb:e12'、'bb:tp.3'、'uno:D13'、'uno:GND' */
export function terminalPos(t: string): THREE.Vector3 | null {
  const [part, pin] = t.split(':');
  if (part === 'bb') {
    const m = /^([a-j])(\d+)$/.exec(pin), r = /^([a-z]{2})\.(\d+)$/.exec(pin);
    if (m) return new THREE.Vector3(BB.x + (+m[2] - 15.5) * P, TOP, BB.z + ROWZ[m[1]]);
    if (r && RAILZ[r[1]] != null) return new THREE.Vector3(BB.x + (+r[2] - 13) * P * 1.2, TOP, BB.z + RAILZ[r[1]]);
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
  for (const r of Object.keys(ROWZ)) for (let c = 1; c <= BB.cols; c++) out.push(`bb:${r}${c}`);
  for (const r of Object.keys(RAILZ)) for (let i = 1; i <= 25; i++) out.push(`bb:${r}.${i}`);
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

  // 面包板：白色塑料体 + 孔（实例化的小方孔）+ 电源轨色线 + 行列标记
  const holeMeshes: THREE.InstancedMesh[] = [];
  const holes = allHoles();
  {
    const w = BB.cols * P + 6, d = 54;
    const c = document.createElement('canvas'); c.width = 1640; c.height = 1080; const g = c.getContext('2d')!, sx = c.width / w, sz = c.height / d;
    g.fillStyle = '#f1efe8'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#d9d6cc'; g.fillRect(0, (d / 2 - 1.5) * sz, c.width, 3 * sz);                                 // 中间的槽
    for (const [r, col] of [['bp', '#e5484d'], ['bn', '#3b82f6'], ['tp', '#e5484d'], ['tn', '#3b82f6']] as const) { g.fillStyle = col; g.fillRect(3 * sx, (d / 2 + RAILZ[r] + (RAILZ[r] > 0 ? (r === 'bp' ? 1.3 : -1.6) : (r === 'tp' ? -1.6 : 1.3))) * sz, c.width - 6 * sx, 0.35 * sz); }
    g.fillStyle = '#8a877d'; g.font = `${1.5 * sz}px ui-monospace, Consolas, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let col = 1; col <= BB.cols; col++) if (col === 1 || col % 5 === 0) { const x = (w / 2 + (col - 15.5) * P) * sx; g.fillText(String(col), x, (d / 2 + 16.3) * sz); g.fillText(String(col), x, (d / 2 - 16.3) * sz); }
    for (const [r, z] of Object.entries(ROWZ)) { g.fillText(r, 1.6 * sx, (d / 2 + z) * sz); g.fillText(r, c.width - 1.6 * sx, (d / 2 + z) * sz); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const side = new THREE.MeshStandardMaterial({ color: '#e9e6dd', roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, TOP, d), [side, side, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }), side, side, side]);
    body.position.set(BB.x, TOP / 2, BB.z); scene.add(shadow(body));
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1.05, 0.5, 1.05), new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.8 }), holes.length);
    const m = new THREE.Matrix4();
    holes.forEach((h, i) => { const p = terminalPos(h)!; m.setPosition(p.x, TOP - 0.2, p.z); im.setMatrixAt(i, m); im.setColorAt(i, new THREE.Color('#1b1b1d')); });
    im.userData.holes = holes; scene.add(im); holeMeshes.push(im);
  }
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
  let diagram: Diagram = { parts: [], wires: [] };
  const leg = (from: THREE.Vector3, to: THREE.Vector3, r = 0.28) => { const d = to.clone().sub(from), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), metal); m.position.copy(from).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };

  function build(d: Diagram) {
    diagram = d; dyn.clear(); for (const k of Object.keys(leds)) delete leds[k]; for (const k of Object.keys(wires)) delete wires[k]; for (const k of Object.keys(buttons)) delete buttons[k]; for (const k of Object.keys(screens)) delete screens[k];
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
      const def = opts.defs[p.type]; if (!def?.model || !p.at) continue;
      const g = new THREE.Group(); g.userData.part = p.id;
      if (def.model.kind === 'i2c' && def.model.screen) {
        // 0.96 寸 OLED 模块：排针在模块上沿，模块朝人这边平躺在面包板上方，画面正对着看的人
        const pts = Object.values(p.at).map((h) => terminalPos(h)!), cx = pts.reduce((a, q) => a + q.x, 0) / pts.length, pz = pts[0].z, mech = def.mechanical;
        const [pw, pd, pt] = mech.pcb, [gw, gd, gt] = mech.glass, [aw, ad] = mech.active, z0 = pz - mech.header_from_top, yb = TOP + 2.54;
        const pcb = new THREE.Mesh(new THREE.BoxGeometry(pw, pt, pd), new THREE.MeshStandardMaterial({ color: '#16408f', roughness: 0.5 })); pcb.position.set(cx, yb + pt / 2, z0 + pd / 2); pcb.userData.part = p.id;
        const glass = new THREE.Mesh(new THREE.BoxGeometry(gw, gt, gd), new THREE.MeshStandardMaterial({ color: '#050608', roughness: 0.35, metalness: 0, envMapIntensity: 0.12 })); glass.position.set(cx, yb + pt + gt / 2, z0 + 4.6 + gd / 2); glass.userData.part = p.id;
        const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 64; canvas.getContext('2d')!.fillRect(0, 0, 128, 64);
        const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter;
        const glow = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
        const face = new THREE.Mesh(new THREE.PlaneGeometry(aw, ad), glow); face.rotation.x = -Math.PI / 2; face.position.set(cx, yb + pt + gt + 0.02, z0 + 4.6 + 2.2 + ad / 2); face.userData.part = p.id;
        const header = new THREE.Mesh(new THREE.BoxGeometry(pts.length * P, 2.54, 2.5), new THREE.MeshStandardMaterial({ color: '#19191c', roughness: 0.5 })); header.position.set(cx, TOP + 1.27, pz);
        const flex = new THREE.Mesh(new THREE.BoxGeometry(12, 0.2, 3.2), new THREE.MeshStandardMaterial({ color: '#b5651d', roughness: 0.6 })); flex.position.set(cx, yb + pt + 0.1, z0 + 4.6 + gd + 1.6);
        g.add(pcb, glass, face, header, flex, ...pts.map((q) => leg(q.clone().setY(TOP - 3), q.clone().setY(yb + pt + 0.6), 0.32)));
        for (const [dx, dz] of [[-1, 2.2], [1, 2.2], [-1, pd - 2.2], [1, pd - 2.2]]) { const hole = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, pt + 0.1, 16), new THREE.MeshStandardMaterial({ color: '#c9b037', metalness: 0.8, roughness: 0.35 })); hole.position.set(cx + dx * (pw / 2 - 2.2), yb + pt / 2, z0 + dz); g.add(hole); }
        screens[p.id] = { canvas, tex, shown: null, glow };
      } else if (def.model.kind === 'switch') {
        // 6×6 轻触按键：四只脚跨在中缝两边，黑色方壳，上面是圆按帽（按下去会沉一点）
        const pts = Object.values(p.at).map((h) => terminalPos(h)!), c = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / pts.length);
        const body = new THREE.Mesh(new THREE.BoxGeometry(6, 3.5, 6), new THREE.MeshStandardMaterial({ color: '#1b1b1e', roughness: 0.55 })); body.position.set(c.x, TOP + 1.75 + 0.4, c.z); body.userData.part = p.id;
        const plate = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.3, 6.1), metal); plate.position.set(c.x, TOP + 3.9 + 0.15, c.z);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 1.6, 24), new THREE.MeshStandardMaterial({ color: '#2f2f34', roughness: 0.4 })); cap.position.set(c.x, TOP + 4.2 + 0.8, c.z); cap.userData.part = p.id;
        g.add(body, plate, cap, ...pts.map((q) => leg(q.clone().setY(TOP - 3), new THREE.Vector3(q.x + (q.x < c.x ? 0.3 : -0.3), TOP + 1.2, q.z), 0.3)));
        buttons[p.id] = { cap, y: TOP + 4.2 + 0.8 };
      } else if (def.model.kind === 'diode') {
        const a = terminalPos(p.at[def.model.a])!, k = terminalPos(p.at[def.model.k])!, mid = a.clone().add(k).multiplyScalar(0.5);
        const tint = new THREE.Color(def.variants.color[p.attrs?.color ?? def.variants.default.color].tint);
        const dome = new THREE.MeshPhysicalMaterial({ color: tint, transparent: true, opacity: 0.82, roughness: 0.15, transmission: 0.35, thickness: 3, emissive: tint, emissiveIntensity: 0 });
        const base = 7;                                                         // 灯体离板面的高度
        const body = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 5.2, 28), dome); body.position.set(mid.x, TOP + base + 3.6, mid.z);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(2.5, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), dome); cap.position.set(mid.x, TOP + base + 6.2, mid.z);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 1, 28), dome); rim.position.set(mid.x, TOP + base + 0.5, mid.z);
        g.add(body, cap, rim, leg(a.clone().setY(TOP - 3), new THREE.Vector3(a.x, TOP + base + 1.5, a.z)), leg(k.clone().setY(TOP - 3), new THREE.Vector3(k.x, TOP + base + 1.5, k.z)));
        const light = new THREE.PointLight(tint, 0, 90, 1.6); light.position.set(mid.x, TOP + base + 5, mid.z); g.add(light);
        leds[p.id] = { dome, light, tint };
        body.userData.part = cap.userData.part = rim.userData.part = p.id;
      } else if (def.model.kind === 'resistor') {
        const a = terminalPos(p.at[def.model.a])!, b = terminalPos(p.at[def.model.b])!, mid = a.clone().add(b).multiplyScalar(0.5), dir = b.clone().sub(a).normalize(), h = TOP + 2.2;
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 4.4, 6, 16), new THREE.MeshStandardMaterial({ color: '#d9c39a', roughness: 0.6 }));
        body.position.set(mid.x, h, mid.z); body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); body.userData.part = p.id; g.add(body);
        // 四环：两位有效数字 + 倍率 + 金（5%）
        const ohms = +(p.attrs?.ohms ?? 220), exp = Math.floor(Math.log10(ohms)) - 1, digits = Math.round(ohms / 10 ** exp);
        const COL = ['#111', '#7a4a21', '#d11', '#f08a1c', '#f2d21b', '#2a9d3a', '#2456d6', '#8a3fc2', '#888', '#fff'];
        [COL[Math.floor(digits / 10)], COL[digits % 10], COL[Math.max(0, exp)], '#c9a227'].forEach((col, i) => { const band = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.55, 16), new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 })); band.position.copy(mid).setY(h).addScaledVector(dir, [-1.9, -0.9, 0.1, 1.7][i]); band.quaternion.copy(body.quaternion); g.add(band); });
        g.add(leg(a.clone().setY(TOP - 3), a.clone().setY(h)), leg(b.clone().setY(TOP - 3), b.clone().setY(h)), leg(a.clone().setY(h), mid.clone().setY(h).addScaledVector(dir, -3)), leg(b.clone().setY(h), mid.clone().setY(h).addScaledVector(dir, 3)));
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
  const holeIM = holeMeshes[0], cBase = new THREE.Color('#1b1b1d'), cArm = new THREE.Color('#3ad17f'), cBad = new THREE.Color('#ff5f72');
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
    opts.onPick(null);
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
    const v = !uno && name === 'desk' ? [new THREE.Vector3(BB.x - 2, 100, 118), new THREE.Vector3(BB.x, 8, 2)] : !uno && name === 'top' ? [new THREE.Vector3(BB.x, 235, 1), new THREE.Vector3(BB.x, 0, 0)] : VIEWS[name];
    if (v) { camera.position.copy(v[0]); controls.target.copy(v[1]); }
  }
  return {
    build, setMoment, armHoles,
    /** 板子有没有通电（电源灯亮不亮） */
    power(on: boolean) { powered = on; },
    /** 端点在页面上的位置（像素），lift 是抬高多少毫米（点插头用）。测试脚本靠它模拟真实点击 */
    screenOf(t: string, lift = 0): [number, number] | null { const p = terminalPos(t); if (!p) return null; camera.updateMatrixWorld(); const v = p.clone().setY(p.y + lift).project(camera), r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
    select(id: string | null) { selected = id; },
    view,
    focus(t: string) { const p = terminalPos(t); if (p) { controls.target.lerp(p, 0.8); camera.position.lerp(new THREE.Vector3(p.x + 10, 70, p.z + 80), 0.8); } },
  };
}
