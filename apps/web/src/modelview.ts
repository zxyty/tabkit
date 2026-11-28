// 模型查看页：model.html?m=esp32c3|uno|led|resistor|button|plug|breadboard|oled|aht20|battery|router&view=iso|top|front
// 用来对着官方尺寸核对模型：俯视图是正交投影，带毫米网格和尺寸标注（标注的数是从模型里量出来的，不是写死的）。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildUno, UNO_PINS, UNO_SIZE } from './models/uno.ts';
import { buildC3DevKitM1, C3_PINS, C3_SIZE, C3_MODULE } from './models/esp32c3-devkitm1.ts';
import { showPart, PART_VIEWS } from './partview.ts';

const q = new URLSearchParams(location.search), which = q.get('m') ?? 'esp32c3', view = q.get('view') ?? 'iso';
const canvas = document.getElementById('scene') as HTMLCanvasElement;
if (PART_VIEWS[which]) { showPart(canvas, which, view); } else {
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = view !== 'top';
const scene = new THREE.Scene(); scene.background = new THREE.Color('#e9eaec');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.7;
const sun = new THREE.DirectionalLight('#ffffff', 2.0); sun.position.set(-60, 140, 90); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80 }); scene.add(sun);

type Dim = { from: [number, number]; to: [number, number]; off: number; text?: string };
let group: THREE.Group, size: { w: number; d: number }, dims: Dim[], facts: string[];
if (which === 'uno') {
  const u = buildUno(); group = u.group; size = { w: UNO_SIZE.w, d: UNO_SIZE.d };
  const d0 = UNO_PINS.D0, d7 = UNO_PINS.D7, a0 = UNO_PINS.A0;
  dims = [{ from: [0, 0], to: [size.w, 0], off: 9 }, { from: [0, 0], to: [0, size.d], off: -14 }, { from: [d7[0], d7[1]], to: [d0[0], d0[1]], off: -7 }, { from: [a0[0], a0[1]], to: [a0[0], d0[1]], off: 12 }];
  facts = ['Arduino Uno R3', `外形 ${size.w.toFixed(2)} × ${size.d.toFixed(2)} mm（官方机械图 2700 × 2100 mil）`, '排母针距 2.54 mm；D0–D7 共 7 个间距', '上下两排排母相距 48.26 mm（1900 mil）'];
} else {
  const c = buildC3DevKitM1(); group = c.group; size = { w: C3_SIZE.w, d: C3_SIZE.d };
  const p = (id: string) => { const x = C3_PINS.find((k) => k.id === id)!; return [x.x, x.y] as [number, number]; };
  dims = [{ from: [0, 0], to: [size.w, 0], off: 7 }, { from: [0, 0], to: [0, size.d], off: -9 }, { from: p('J1.8'), to: p('J3.8'), off: 0 }, { from: p('J3.15'), to: p('J3.14'), off: 6 },
    { from: [C3_MODULE.cx - C3_MODULE.w / 2, C3_MODULE.y0 + C3_MODULE.d], to: [C3_MODULE.cx + C3_MODULE.w / 2, C3_MODULE.y0 + C3_MODULE.d], off: -4 }, { from: [C3_MODULE.cx + C3_MODULE.w / 2, C3_MODULE.y0], to: [C3_MODULE.cx + C3_MODULE.w / 2, C3_MODULE.y0 + C3_MODULE.d], off: 12 }];
  facts = ['ESP32-C3-DevKitM-1', '板 25.40 × 38.91 mm、两排针中心距 22.86、针距 2.54：官方尺寸图上印的数', '模组 ESP32-C3-MINI-1：13.2 × 16.6 × 2.4 mm（模组数据手册）', '元件位置、模组伸出量、圆角：从官方尺寸图上量的，约 ±0.3 mm；板厚 1.6 是假定'];
}
group.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = true; m.receiveShadow = true; } });
group.position.set(-size.w / 2, which === 'uno' ? 0 : C3_SIZE.pinBelow, size.d / 2); scene.add(group);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.18 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

// 尺寸标注（俯视）：两端小横线 + 中间数字，数字是两点间的实际距离
const text = (s: string, px = 64) => { const c = document.createElement('canvas'), g = c.getContext('2d')!; g.font = `600 ${px}px ui-monospace, Consolas, monospace`; c.width = g.measureText(s).width + 24; c.height = px * 1.4; g.font = `600 ${px}px ui-monospace, Consolas, monospace`; g.fillStyle = '#c0261d'; g.textBaseline = 'middle'; g.fillText(s, 12, c.height / 2); const t = new THREE.CanvasTexture(c); const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); sp.scale.set(c.width / px * 2.0, c.height / px * 2.0, 1); sp.renderOrder = 10; return sp; };
if (view === 'top') {
  const grid = new THREE.GridHelper(120, 120, '#b9bcc2', '#d6d8dc'); grid.position.y = 0.02; scene.add(grid);
  const grid10 = new THREE.GridHelper(120, 12, '#8e9197', '#a9acb2'); grid10.position.y = 0.03; scene.add(grid10);
  const Y = 30, mat = new THREE.LineBasicMaterial({ color: '#c0261d', depthTest: false });
  for (const d of dims) {
    const a = new THREE.Vector3(d.from[0] - size.w / 2, Y, size.d / 2 - d.from[1]), b = new THREE.Vector3(d.to[0] - size.w / 2, Y, size.d / 2 - d.to[1]);
    const dir = b.clone().sub(a).normalize(), nrm = new THREE.Vector3(dir.z, 0, -dir.x), o = nrm.clone().multiplyScalar(-d.off), a2 = a.clone().add(o), b2 = b.clone().add(o);
    const pts = [a, a2, a2, b2, b2, b]; const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat); line.renderOrder = 9; scene.add(line);
    const label = text(d.text ?? a.distanceTo(b).toFixed(2)); label.position.copy(a2.clone().add(b2).multiplyScalar(0.5)).add(nrm.clone().multiplyScalar(-Math.sign(d.off || -1) * 1.8)); scene.add(label);
  }
}

let camera: THREE.Camera;
const fit = () => {
  const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false);
  if (view === 'top') { const span = Math.max(size.d + 34, (size.w + 44) * h / w) / 2, k = w / h; camera = new THREE.OrthographicCamera(-span * k, span * k, span, -span, 1, 500); camera.position.set(0, 200, which === 'uno' ? 0 : -3); camera.up.set(0, 0, -1); camera.lookAt(0, 0, which === 'uno' ? 0 : -3); }
  else { const p = new THREE.PerspectiveCamera(32, w / h, 1, 2000), k = Math.max(size.w, size.d) / 40; p.position.set(-42 * k, 52 * k, 62 * k); camera = p; const c = new OrbitControls(p, canvas); c.target.set(0, 4, 0); c.update(); }
};
fit(); addEventListener('resize', fit);
document.getElementById('facts')!.innerHTML = facts.map((f, i) => (i ? `<li>${f}</li>` : `<b>${f}</b><ul>`)).join('') + '</ul>';
renderer.setAnimationLoop(() => renderer.render(scene, camera));
(window as any).tk = { model: which };
}
