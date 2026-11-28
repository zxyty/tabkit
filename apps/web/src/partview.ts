// 单个元件的近景核对页：把模型插在一小块面包板（或摆在桌面上）单独看。
//   model.html?m=led|resistor|button|plug|breadboard|oled|aht20|battery|router[&view=top|front]
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBreadboard, BB_SIZE, ROWZ } from './models/breadboard.ts';
import { buildLed, buildResistor, buildButton, buildPlug, wireCurve } from './models/parts.ts';
import { buildOled, buildAht20, buildBatteryHolder, batteryLead, buildRouter } from './models/modules.ts';
import { SHAPES } from './models/parts2.ts';

const PARTS = import.meta.glob('../../../parts/*/part.json', { eager: true, import: 'default' }) as Record<string, any>;
const defOf = (id: string) => Object.values(PARTS).find((d: any) => d.id === id) as any;
const P = 2.54, TOP = BB_SIZE.h;
/** 面包板上第 c 列、row 行那个孔 */
const hole = (c: number, row: string) => new THREE.Vector3((c - 15.5) * P, TOP, ROWZ[row]);

type View = { note: string; target: [number, number, number]; dist: number; board: boolean; add: (scene: THREE.Scene) => void };
export const PART_VIEWS: Record<string, View> = {
  breadboard: { note: '400 孔面包板：孔距 2.54，带倒角的方孔，中间是凹槽，电源轨 5 个一组', target: [-16, 8, 6], dist: 62, board: true, add: () => {} },
  led: { note: '5mm LED：透镜、带平边的凸缘、里面的支架、反光碗、芯片和金线；左红亮着，右绿没亮', target: [0, 15, 3], dist: 38, board: true, add: (s) => {
    const a = buildLed(hole(13, 'c'), hole(14, 'c'), '#ff3b30'); a.dome.emissiveIntensity = 0.7; a.dome.color.copy(a.tint); a.light.intensity = 220; const b = buildLed(hole(17, 'c'), hole(18, 'c'), '#34c759'); b.dome.color.copy(b.tint).multiplyScalar(0.45); s.add(a.group, b.group); } },
  resistor: { note: '1/4W 色环电阻：220Ω（红红棕金）和 10kΩ（棕黑橙金）', target: [0, 10, 5], dist: 36, board: true, add: (s) => { s.add(buildResistor(hole(13, 'c'), hole(17, 'c'), 220), buildResistor(hole(13, 'a'), hole(17, 'a'), 10000)); } },
  button: { note: '6×6 轻触按键：钢盖板、铆点、按帽、折弯的扁脚；右边那个按下去了', target: [0, 11, 0], dist: 40, board: true, add: (s) => {
    for (const [c, down] of [[12, false], [18, true]] as const) { const m = buildButton([hole(c, 'e'), hole(c, 'f'), hole(c + 2, 'e'), hole(c + 2, 'f')]); if (down) m.cap.position.y -= 0.55; s.add(m.group); } } },
  plug: { note: '杜邦线：黑色胶壳、压线小窗、插针', target: [0, 16, 5], dist: 58, board: true, add: (s) => {
    for (const [from, to, color] of [[hole(11, 'c'), hole(19, 'c'), '#ff453a'], [hole(12, 'a'), hole(13, 'a'), '#30d158'], [hole(20, 'b'), hole(21, 'b'), '#ffd60a']] as const) {
      const a = buildPlug(from, color), b = buildPlug(to, color); s.add(a.group, b.group, new THREE.Mesh(new THREE.TubeGeometry(wireCurve(a.exit, b.exit), 64, 0.7, 12), new THREE.MeshStandardMaterial({ color, roughness: 0.4 }))); } } },
  oled: { note: '0.96 寸 OLED 模块（SSD1306，四针 I2C）', target: [-1, 11, 17], dist: 66, board: true, add: (s) => {
    const def = defOf('oled-ssd1306'), m = buildOled([0, 1, 2, 3].map((k) => hole(14 + k, 'a')), def), g = m.canvas.getContext('2d')!;
    g.fillStyle = '#04060a'; g.fillRect(0, 0, 128, 64); g.fillStyle = '#7fe3ff'; g.font = 'bold 13px ui-monospace, monospace'; g.fillText('Hello, Tabkit!', 4, 16); g.fillText('count: 12', 4, 36); g.strokeStyle = '#7fe3ff'; g.strokeRect(0.5, 46.5, 127, 16); g.fillRect(3, 49, 52, 11); m.tex.needsUpdate = true; s.add(m.group); } },
  aht20: { note: 'AHT20 温湿度传感器模块', target: [-1, 11, 17], dist: 42, board: true, add: (s) => { s.add(buildAht20([0, 1, 2, 3].map((k) => hole(14 + k, 'a')), defOf('aht20')).group); } },
  battery: { note: '三节 5 号电池盒：首尾交替装，负极顶弹簧，正极顶弹片', target: [-62, 7, 4], dist: 118, board: true, add: (s) => {
    const def = defOf('battery-3aa'), [bw] = def.mechanical.holder, m = buildBatteryHolder(new THREE.Vector3(-BB_SIZE.w / 2 - 12 - bw / 2, 0, 4), def);
    s.add(m.group, batteryLead(m.red, new THREE.Vector3(-13.5 * P + P, TOP, 22.14), '#d92b2b'), batteryLead(m.black, new THREE.Vector3(-13.5 * P + P, TOP, 19.6), '#151517')); } },
  trimpot: { note: '3362P 微调电位器：左边旋在 20%，右边旋在 85%', target: [0, 11, 6], dist: 34, board: true, add: (s) => { [[11, 0.2], [17, 0.85]].forEach(([c, pos]) => { const m = SHAPES.trimpot([0, 1, 2].map((k) => hole(c + k, 'c')), defOf('pot-10k')); m.update!({ attrs: { pos }, phase: 0 }); s.add(m.group); }); } },
  ldr: { note: 'GL5528 光敏电阻（左）和 NTC 热敏电阻（右）', target: [0, 12, 6], dist: 30, board: true, add: (s) => { s.add(SHAPES.ldr([hole(13, 'c'), hole(14, 'c')], defOf('ldr-gl5528')).group, SHAPES.ntc([hole(18, 'c'), hole(19, 'c')], defOf('ntc-10k')).group); } },
  buzzer: { note: '12mm 有源蜂鸣器：右边那个在响', target: [0, 13, 6], dist: 52, board: true, add: (s) => { [[10, false], [19, true]].forEach(([c, on]: any) => { const m = SHAPES.buzzer([hole(c, 'c'), hole(c + 3, 'c')], defOf('buzzer-active')); m.update!({ attrs: {}, on, phase: 0.3 }); s.add(m.group); }); } },
  slide: { note: 'SS12D00 拨动开关：左边拨在左，右边拨在右', target: [0, 11, 6], dist: 36, board: true, add: (s) => { [[11, 1], [18, 2]].forEach(([c, pos]) => { const m = SHAPES.slide([0, 1, 2].map((k) => hole(c + k, 'c')), defOf('switch-slide')); m.update!({ attrs: { pos }, phase: 0 }); s.add(m.group); }); } },
  pir: { note: 'AM312 迷你人体感应模块', target: [0, 13, 6], dist: 36, board: true, add: (s) => { s.add(SHAPES.pir([0, 1, 2].map((k) => hole(14 + k, 'c')), defOf('pir-am312')).group); } },
  router: { note: '迷你路由器（示意外形，不对应具体型号）', target: [0, 34, -6], dist: 215, board: false, add: (s) => { const m = buildRouter(defOf('wifi-router'), 'Tabkit-Home', true); m.group.rotation.y = -0.4; m.lights[0].emissiveIntensity = 2; m.lights[1].emissiveIntensity = 1.4; s.add(m.group); } },
};

export function showPart(canvas: HTMLCanvasElement, which: string, view: string) {
  const v = PART_VIEWS[which], renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#2b3330');
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2); sun.position.set(-60, 130, 70); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -110, right: 110, top: 110, bottom: -110, near: 10, far: 400 }); sun.shadow.bias = -0.0003;
  scene.add(sun, new THREE.HemisphereLight('#cfd8ff', '#2a2420', 0.35));
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ color: '#33403a', roughness: 0.92 })); desk.rotation.x = -Math.PI / 2; desk.position.y = -0.02; desk.receiveShadow = true; scene.add(desk);
  if (v.board) scene.add(buildBreadboard());
  v.add(scene);
  scene.traverse((m) => { if ((m as THREE.Mesh).isMesh && m !== desk && !m.userData.noShadow) { m.castShadow = true; m.receiveShadow = true; } });
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 2000), t = new THREE.Vector3(...v.target);
  const dir = view === 'top' ? new THREE.Vector3(0, 1, 0.02) : view === 'front' ? new THREE.Vector3(0, 0.22, 1) : view === 'back' ? new THREE.Vector3(0.45, 0.35, -0.82) : new THREE.Vector3(-0.38, 0.62, 0.69);
  camera.position.copy(t).addScaledVector(dir.normalize(), v.dist);
  const controls = new OrbitControls(camera, canvas); controls.target.copy(t); controls.update();
  const fit = () => { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  fit(); addEventListener('resize', fit);
  document.getElementById('facts')!.innerHTML = `<b>${v.note}</b>`;
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
  (window as any).tk = { model: which };
}
