// 3D 工作台：桌面、面包板、Uno、元件、导线。单位是毫米。
// 元件都是程序化生成的（尺寸按实物），所以每只脚、每个孔的位置都是准的，接线图里的端点能直接换成坐标。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Diagram, PartDef } from '../../../packages/board/src/index.ts';

export type Moment = { light: Record<string, number>; state: Record<string, string>; amps: Record<string, number>; pins: Record<string, 0 | 1> };
type Opts = { defs: Record<string, PartDef>; onPick: (hit: { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string } | null) => void };

const P = 2.54;
const BB = { x: 28, z: 0, cols: 30 };                       // 面包板中心
const UNO = { x: -72, z: 0, w: 68.6, d: 53.4 };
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
    const d = /^D(\d+)$/.exec(pin), a = /^A(\d)$/.exec(pin), y = 11;
    // 数字排针在远侧（z 负），从左到右 D13…D8、空一格、D7…D0；电源和模拟排针在近侧
    if (d) { const n = +d[1]; return new THREE.Vector3(UNO.x - 9.5 + (n >= 8 ? (13 - n) * P : (13 - n) * P + 1.6), y, UNO.z - UNO.d / 2 + 2.5); }
    if (a) return new THREE.Vector3(UNO.x + 16 + +a[1] * P, y, UNO.z + UNO.d / 2 - 2.5);
    const pw: Record<string, number> = { '3V3': 0, '5V': 1, GND: 2, GND2: 3 };
    if (pw[pin] != null) return new THREE.Vector3(UNO.x - 4 + pw[pin] * P, y, UNO.z + UNO.d / 2 - 2.5);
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
  camera.position.set(-24, 165, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(-24, 6, 4); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.48; controls.minDistance = 60; controls.maxDistance = 520;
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
  // Uno：蓝色板、排母、USB 口、电源口、主芯片、丝印
  {
    const g = new THREE.Group(); g.position.set(UNO.x, 0, UNO.z);
    const c = document.createElement('canvas'); c.width = 1372; c.height = 1068; const x = c.getContext('2d')!, s = 20;
    x.fillStyle = '#0d5c75'; x.fillRect(0, 0, c.width, c.height);
    x.strokeStyle = 'rgba(160,230,240,.22)'; x.lineWidth = 2; for (let i = 0; i < 26; i++) { x.beginPath(); const y0 = 120 + i * 30; x.moveTo(300, y0); x.lineTo(700 + (i % 5) * 40, y0); x.lineTo(760 + (i % 5) * 40, y0 + 60); x.stroke(); }
    x.fillStyle = '#e8f6f8'; x.font = '700 64px system-ui, sans-serif'; x.fillText('UNO', 820, 620); x.font = '500 30px system-ui, sans-serif'; x.fillText('ARDUINO', 820, 665);
    x.font = '600 24px ui-monospace, Consolas, monospace'; x.textAlign = 'center';
    for (let n = 0; n <= 13; n++) { const p = terminalPos(`uno:D${n}`)!; x.fillText(String(n), (p.x - UNO.x + UNO.w / 2) * s, 118); }
    x.fillText('DIGITAL (PWM~)', 900, 160);
    for (const [name, label] of [['3V3', '3V3'], ['5V', '5V'], ['GND', 'GND'], ['GND2', 'GND']]) { const p = terminalPos(`uno:${name}`)!; x.save(); x.translate((p.x - UNO.x + UNO.w / 2) * s + 8, c.height - 110); x.rotate(-Math.PI / 2); x.textAlign = 'left'; x.fillText(label, 0, 0); x.restore(); }
    for (let n = 0; n <= 5; n++) { const p = terminalPos(`uno:A${n}`)!; x.fillText(`A${n}`, (p.x - UNO.x + UNO.w / 2) * s, c.height - 110); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const edge = new THREE.MeshStandardMaterial({ color: '#0b4a5e', roughness: 0.6 });
    const pcb = new THREE.Mesh(new THREE.BoxGeometry(UNO.w, 1.6, UNO.d), [edge, edge, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }), edge, edge, edge]); pcb.position.y = 3; g.add(pcb);
    const black = new THREE.MeshStandardMaterial({ color: '#17171a', roughness: 0.55 });
    const header = (x0: number, x1: number, z: number) => { const h = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + P, 8.5, 2.5), black); h.position.set((x0 + x1) / 2 - UNO.x, 3.8 + 4.25, z - UNO.z); g.add(h); };
    header(terminalPos('uno:D13')!.x - P * 2, terminalPos('uno:D8')!.x, terminalPos('uno:D13')!.z); header(terminalPos('uno:D7')!.x, terminalPos('uno:D0')!.x, terminalPos('uno:D0')!.z);
    header(terminalPos('uno:3V3')!.x - P * 2, terminalPos('uno:GND2')!.x + P, terminalPos('uno:5V')!.z); header(terminalPos('uno:A0')!.x, terminalPos('uno:A5')!.x, terminalPos('uno:A0')!.z);
    const usb = new THREE.Mesh(new THREE.BoxGeometry(16, 11, 12), metal); usb.position.set(-UNO.w / 2 + 5, 3.8 + 5.5, -UNO.d / 2 + 16); g.add(usb);
    const jack = new THREE.Mesh(new THREE.BoxGeometry(14, 11, 9), black); jack.position.set(-UNO.w / 2 + 6, 3.8 + 5.5, UNO.d / 2 - 9); g.add(jack);
    const chip = new THREE.Mesh(new THREE.BoxGeometry(35, 4, 8), black); chip.position.set(12, 3.8 + 2 + 2.5, 10); g.add(chip);
    const sock = new THREE.Mesh(new THREE.BoxGeometry(37, 2.5, 10), new THREE.MeshStandardMaterial({ color: '#2a2a2e', roughness: 0.7 })); sock.position.set(12, 3.8 + 1.25, 10); g.add(sock);
    const xtal = new THREE.Mesh(new THREE.CapsuleGeometry(1.8, 7, 4, 12), metal); xtal.rotation.z = Math.PI / 2; xtal.position.set(-12, 3.8 + 1.8, -2); g.add(xtal);
    for (const [fx, fz] of [[-UNO.w / 2 + 3, -UNO.d / 2 + 3], [UNO.w / 2 - 3, -UNO.d / 2 + 6], [-UNO.w / 2 + 3, UNO.d / 2 - 3], [UNO.w / 2 - 3, UNO.d / 2 - 6]]) { const f = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 2.2, 16), new THREE.MeshStandardMaterial({ color: '#2b2b2f', roughness: 0.9 })); f.position.set(fx, 1.1, fz); g.add(f); }
    g.userData.part = 'uno'; scene.add(shadow(g));
    // 板载 L 灯（接在 D13 上）
    const l = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 0.9), new THREE.MeshStandardMaterial({ color: '#3a2a10', emissive: '#ff9d2e', emissiveIntensity: 0 })); l.position.set(UNO.x + 2, 4.2, UNO.z - 12); l.name = 'uno-L'; scene.add(l);
  }

  // 元件和导线：每次接线图变了就重建
  const dyn = new THREE.Group(); scene.add(dyn);
  const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.45, 'rgba(255,255,255,.7)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const leds: Record<string, { dome: THREE.MeshPhysicalMaterial; light: THREE.PointLight; tint: THREE.Color }> = {};
  const wires: Record<string, { mat: THREE.MeshStandardMaterial; flow: THREE.Points; curve: THREE.Curve<THREE.Vector3>; color: THREE.Color }> = {};
  const smoke: Array<{ mesh: THREE.Mesh; born: number; at: THREE.Vector3 }> = [];
  let diagram: Diagram = { parts: [], wires: [] };
  const leg = (from: THREE.Vector3, to: THREE.Vector3, r = 0.28) => { const d = to.clone().sub(from), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), metal); m.position.copy(from).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m; };

  function build(d: Diagram) {
    diagram = d; dyn.clear(); for (const k of Object.keys(leds)) delete leds[k]; for (const k of Object.keys(wires)) delete wires[k];
    for (const p of d.parts) {
      const def = opts.defs[p.type]; if (!def?.model || !p.at) continue;
      const g = new THREE.Group(); g.userData.part = p.id;
      if (def.model.kind === 'diode') {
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

  let moment: Moment = { light: {}, state: {}, amps: {}, pins: {} }, phase = 0, selected: string | null = null, armed = false;
  function setMoment(m: Moment, burst?: string) {
    moment = m;
    if (burst && leds[burst]) { const at = leds[burst].light.position.clone(); for (let i = 0; i < 9; i++) { const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.2 + Math.random() * 1.4, 10, 8), new THREE.MeshBasicMaterial({ color: '#b9b9b9', transparent: true, opacity: 0.5, depthWrite: false })); mesh.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 3, 0, (Math.random() - 0.5) * 3)); scene.add(mesh); smoke.push({ mesh, born: performance.now() + i * 60, at }); } }
  }
  function frame(dt: number) {
    for (const [id, l] of Object.entries(leds)) {
      const b = moment.light[id] ?? 0, dead = moment.state[id] === 'open' || moment.state[id] === 'short';
      const over = Math.max(0, (moment.amps[id] ?? 0) / 0.02 - 1);                 // 过流时发白、过亮
      l.dome.emissiveIntensity = dead ? 0 : b * 2.2 + over * 1.5; l.dome.emissive.copy(l.tint).lerp(new THREE.Color('#fff'), Math.min(0.7, over * 0.25));
      l.dome.color.copy(dead ? new THREE.Color('#3a2a22') : l.tint); l.dome.opacity = dead ? 0.95 : 0.82;
      l.light.intensity = dead ? 0 : b * 900 * (1 + over);
    }
    const L = scene.getObjectByName('uno-L') as THREE.Mesh; if (L) (L.material as THREE.MeshStandardMaterial).emissiveIntensity = moment.pins['uno:D13'] ? 3 : 0;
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
    for (const hit of ray.intersectObjects([dyn, ...scene.children.filter((c) => c.userData.part)], true)) {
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
    desk: [new THREE.Vector3(-24, 165, 200), new THREE.Vector3(-24, 6, 4)],
    top: [new THREE.Vector3(-24, 330, 1), new THREE.Vector3(-24, 0, 0)],
    board: [new THREE.Vector3(34, 62, 72), new THREE.Vector3(28, 10, 2)],
  };
  return {
    build, setMoment, armHoles,
    select(id: string | null) { selected = id; },
    view(name: string) { const v = VIEWS[name]; if (v) { camera.position.copy(v[0]); controls.target.copy(v[1]); } },
    focus(t: string) { const p = terminalPos(t); if (p) { controls.target.lerp(p, 0.8); camera.position.lerp(new THREE.Vector3(p.x + 10, 70, p.z + 80), 0.8); } },
  };
}
