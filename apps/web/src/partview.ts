// 单个元件的近景核对页：把模型插在一小块面包板（或摆在桌面上）单独看。
//   model.html?m=led|resistor|button|plug|breadboard|oled|aht20|battery|router[&view=top|front]
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBreadboard, BB_SIZE, ROWZ } from './models/breadboard.ts';
import { buildLed, buildResistor, buildButton, buildPlug, wireCurve } from './models/parts.ts';
import { buildOled, buildAht20, buildBatteryHolder, batteryLead, buildRouter } from './models/modules.ts';
import { SHAPES } from './models/parts2.ts';
import { buildCustom } from './models/custom.ts';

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
  trimpot: { note: '3362P 微调电位器：左边旋在 20%，右边旋在 85%', target: [0, 11, 6], dist: 34, board: true, add: (s) => { [[11, 0.2], [17, 0.85]].forEach(([c, pos]) => { const m = SHAPES.trimpot([hole(c, 'c'), hole(c + 1, 'd'), hole(c + 2, 'c')], defOf('pot-10k')); m.update!({ attrs: { pos }, phase: 0 }); s.add(m.group); }); } },
  ldr: { note: 'GL5528 光敏电阻（左）和 NTC 热敏电阻（右）', target: [0, 12, 6], dist: 30, board: true, add: (s) => { s.add(SHAPES.ldr([hole(13, 'c'), hole(14, 'c')], defOf('ldr-gl5528')).group, SHAPES.ntc([hole(18, 'c'), hole(19, 'c')], defOf('ntc-10k')).group); } },
  buzzer: { note: '12mm 有源蜂鸣器：右边那个在响', target: [0, 13, 6], dist: 52, board: true, add: (s) => { [[10, false], [19, true]].forEach(([c, on]: any) => { const m = SHAPES.buzzer([hole(c, 'c'), hole(c + 3, 'c')], defOf('buzzer-active')); m.update!({ attrs: {}, on, phase: 0.3 }); s.add(m.group); }); } },
  slide: { note: 'SS12D00 拨动开关：左边拨在左，右边拨在右', target: [0, 11, 6], dist: 36, board: true, add: (s) => { [[11, 1], [18, 2]].forEach(([c, pos]) => { const m = SHAPES.slide([0, 1, 2].map((k) => hole(c + k, 'c')), defOf('switch-slide')); m.update!({ attrs: { pos }, phase: 0 }); s.add(m.group); }); } },
  pir: { note: 'AM312 迷你人体感应模块', target: [0, 13, 6], dist: 36, board: true, add: (s) => { s.add(SHAPES.pir([0, 1, 2].map((k) => hole(14 + k, 'c')), defOf('pir-am312')).group); } },
  tplboard: { note: '自做元件的外形模板 · 电路板：土壤湿度（带探针）、红外避障、人体感应', target: [0, 10, 14], dist: 92, board: true, add: (s) => {
    const mk = (c0: number, ids: string[], template: any) => { const def = { pins: ids.map((id, col) => ({ id, col })), model: {}, attrs: {}, visual: { shapes: [], template } }, m = buildCustom(ids.map((_, k) => hole(c0 + k, 'a')), def); m.update?.({ attrs: {}, on: false, phase: 0 }); s.add(m.group); };
    mk(4, ['VCC', 'GND', 'AO'], { type: 'board', size: [16, 20], color: '#1a1a1d', label: 'SOIL', holes: false, probe: 30, on: [{ kind: 'chip', at: [0, 9], size: [5, 4], mark: 'LM393' }, { kind: 'led', at: [-5.5, 5], color: '#ff3b30', lights: 'power' }, { kind: 'r', at: [5, 5], mark: '103', along: 'x' }, { kind: 'c', at: [5, 8], mark: '', along: 'x' }, { kind: 'r', at: [-5, 13], mark: '102', along: 'z' }] });
    mk(13, ['OUT', 'GND', 'VCC'], { type: 'board', size: [14, 31], color: '#1d3f8f', label: 'IR', holes: true, on: [{ kind: 'trimpot', at: [0, 9] }, { kind: 'chip', at: [0, 17.5], size: [5, 4], mark: 'LM393' }, { kind: 'led', at: [-4.5, 14], color: '#34c759', lights: 'low' }, { kind: 'led', at: [4.5, 14], color: '#ff3b30', lights: 'power' }, { kind: 'led5', at: [-3, 24], color: '#e8eef2', dark: false }, { kind: 'led5', at: [3, 24], color: '#141416', dark: true }] });
    mk(23, ['VCC', 'OUT', 'GND'], { type: 'board', size: [24, 24], color: '#1f6b3a', label: 'PIR', holes: true, on: [{ kind: 'dome', at: [0, 12], r: 9, h: 12 }, { kind: 'c', at: [-10, 4], mark: '', along: 'z' }] });
  } },
  tplboard2: { note: '自做元件的外形模板 · 电路板：气体传感器（钢网）、声音（话筒）、继电器（方块 + 接线端子）', target: [0, 10, 14], dist: 92, board: true, add: (s) => {
    const mk = (c0: number, ids: string[], template: any) => { const def = { pins: ids.map((id, col) => ({ id, col })), model: {}, attrs: {}, visual: { shapes: [], template } }, m = buildCustom(ids.map((_, k) => hole(c0 + k, 'a')), def); m.update?.({ attrs: {}, on: false, phase: 0 }); s.add(m.group); };
    mk(3, ['VCC', 'GND', 'DO', 'AO'], { type: 'board', size: [20, 32], color: '#1d3f8f', label: 'MQ-2', holes: true, on: [{ kind: 'can', at: [0, 20], r: 8, h: 12, top: 'mesh', color: '#c9ccd2', metal: true }, { kind: 'trimpot', at: [-5, 7] }, { kind: 'chip', at: [5, 6.5], size: [5, 4], mark: 'LM393' }] });
    mk(13, ['AO', 'G', '+', 'DO'], { type: 'board', size: [15, 34], color: '#b3261e', label: 'SOUND', holes: true, on: [{ kind: 'mic', at: [0, 28], r: 4.8 }, { kind: 'trimpot', at: [0, 9] }, { kind: 'chip', at: [0, 18], size: [5, 4], mark: 'LM393' }, { kind: 'led', at: [-5, 22], color: '#ff3b30', lights: 'power' }, { kind: 'led', at: [5, 22], color: '#34c759', lights: 'high' }] });
    mk(22, ['S', '+', '-'], { type: 'board', size: [26, 36], color: '#1a1a1d', label: 'RELAY', holes: true, on: [{ kind: 'block', at: [0, 15], size: [15.5, 15, 19], color: '#2460c8', label: 'SRD-05VDC' }, { kind: 'terminal', at: [0, 30], ways: 3, color: '#2a62c4' }, { kind: 'led', at: [-10, 5], color: '#ff3b30', lights: 'on' }, { kind: 'r', at: [9, 4], mark: '102', along: 'x' }] });
  } },
  tplsmall: { note: '自做元件的外形模板 · 小元件：圆壳、圆片（躺 / 立）、小珠子、TO-92、干簧管、二极管样子的管子', target: [0, 10, 5], dist: 62, board: true, add: (s) => {
    const mk = (c0: number, cols: number[], template: any, row = 'c') => { const def = { pins: cols.map((col, k) => ({ id: String(k + 1), col })), model: {}, attrs: {}, visual: { shapes: [], template } }, m = buildCustom(cols.map((k) => hole(c0 + k, row)), def); m.update?.({ attrs: {}, on: false, phase: 0 }); s.add(m.group); };
    mk(2, [0, 2], { type: 'can', r: 5, h: 8, color: '#151517', metal: false, top: 'hole', label: '', plus: true, lights: false });
    mk(7, [0, 1], { type: 'can', r: 3.2, h: 9, color: '#c9ccd2', metal: true, top: 'flat', label: '', plus: false, lights: false });
    mk(10, [0, 1], { type: 'disc', r: 2.55, t: 2, color: '#ded5c0', face: 'track', stand: 'flat' });
    mk(13, [0, 2], { type: 'disc', r: 4, t: 1.2, color: '#c98a3a', face: 'plain', stand: 'edge' });
    mk(17, [0, 1], { type: 'bead', r: 1.6, len: 4.5, color: '#18181b', glossy: true });
    mk(20, [0, 1, 2], { type: 'to92', mark: 'A3144 E' });
    mk(24, [0, 6], { type: 'axial', len: 13, r: 1.2, body: 'glass', color: '#bfe3ea', band: '', reeds: true });
    mk(24, [0, 4], { type: 'axial', len: 7, r: 1.3, body: 'plastic', color: '#1b1b1f', band: '#c9ccd2', reeds: false }, 'a');
  } },
  tplfan: { note: '自做元件的外形模板 · 小风扇（通电时扇叶会转）', target: [0, 18, 0], dist: 84, board: true, add: (s) => {
    const def = { pins: [{ id: 'P', col: 0 }, { id: 'N', col: 1 }], model: {}, attrs: {}, visual: { shapes: [], template: { type: 'fan', size: 30, color: '#17171a', label: '5V 0.15A' } } }, m = buildCustom([hole(15, 'c'), hole(16, 'c')], def); m.update?.({ attrs: {}, on: true, phase: 0.02 }); s.add(m.group);
  } },
  rgb: { note: '共阴 RGB 灯：左边没亮，中间红 + 绿 = 黄，右边三色全亮 = 白', target: [0, 12, 6], dist: 62, board: true, add: (s) => { [[9, 0, 0, 0], [15, 1, 1, 0], [21, 1, 1, 1]].forEach(([c, r, g, b]) => { const m = SHAPES.rgb([0, 1, 2, 3].map((k) => hole(c + k, 'c')), defOf('led-rgb')); m.update!({ attrs: {}, phase: 0, glow: { r, g, b } }); s.add(m.group); }); } },
  relay: { note: '5V 继电器模块：三只控制脚是排针，三个触点在前面的螺丝端子上', target: [4, 10, 24], dist: 150, board: true, add: (s) => { const def = defOf('relay-5v'), m = buildCustom(def.pins.filter((p: any) => !p.terminal).map((p: any) => hole(10 + p.col, 'a')), def); m.update?.({ attrs: {}, on: true, phase: 0 }); s.add(m.group); } },
  ecap: { note: '铝电解电容：10µF、100µF、470µF、1000µF；最右边是瓷片电容 100nF', target: [0, 12, 6], dist: 60, board: true, add: (s) => { ['10u', '100u', '470u', '1000u'].forEach((value, k) => s.add(SHAPES.ecap([hole(5 + k * 6, 'c'), hole(6 + k * 6, 'c')], defOf('cap-electrolytic'), { value }).group)); s.add(buildCustom([hole(27, 'c'), hole(28, 'c')], defOf('cap-ceramic')).group); } },
  motor: { note: '130 小马达（轴上套了个小风扇，看得出转没转）和 S8050 三极管', target: [0, 12, 0], dist: 84, board: true, add: (s) => { const m = SHAPES.motor([hole(12, 'c'), hole(13, 'c')], defOf('motor-130')); m.update!({ attrs: {}, phase: 0.05, speed: 600 }); s.add(m.group, buildCustom([0, 1, 2].map((k) => hole(22 + k, 'c')), defOf('npn-s8050')).group); } },
  servo: { note: 'SG90 舵机：左边在 0 度，右边在 120 度', target: [0, 16, -2], dist: 96, board: true, add: (s) => { [[4, 0], [18, 120]].forEach(([c, angle]) => { const m = SHAPES.servo([0, 1, 2].map((k) => hole(c + k, 'c')), defOf('servo-sg90')); m.update!({ attrs: {}, phase: 0, angle }); s.add(m.group); }); } },
  timed: { note: 'HC-SR04 超声波测距模块和 DHT11 温湿度模块（都是立着插，正面朝前）', target: [2, 14, 2], dist: 96, board: true, add: (s) => { s.add(SHAPES.hcsr04([0, 1, 2, 3].map((k) => hole(8 + k, 'c')), defOf('hcsr04')).group); const m = SHAPES.dht11([0, 1, 2].map((k) => hole(24 + k, 'c')), defOf('dht11')); m.update!({ attrs: {}, phase: 0 }); s.add(m.group); } },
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
