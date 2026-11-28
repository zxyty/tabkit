// 乐鑫 ESP32-C3-DevKitM-1 的程序化 3D 模型。单位毫米，原点在电路板左下角（俯视，USB 口朝下、模组天线朝上），x 向右，y 向上。
//
// 尺寸来源：
//   · 官方尺寸图 DIMENSION_ESP32-C3-DEVKITM-1_V1_20200915AA：板 25.40 × 38.91，两排针中心距 22.86，针距 2.54（图上只印了这四个数）
//   · 官方原理图 SCH_ESP32-C3-DEVKITM-1_V1_20200915A：每排 15 针、各元件型号和封装
//   · ESP32-C3-MINI-1 模组数据手册 v2.2：模组 13.2 × 16.6 × 2.4
//   · 用户指南：J1 / J3 的引脚顺序（1 号针在模组一端）
// 没有印在图上的位置（元件中心、模组伸出板外多少、圆角）是从官方尺寸图上按比例量的，精度约 ±0.3mm，下面标了「量」。
// 板厚图上没有，按常见的 1.6mm（标了「假定」）。
import * as THREE from 'three';
import { smdChip, roundRect, slab } from './common.ts';

export const C3_SIZE = { w: 25.40, d: 38.91, t: 1.6 /* 假定 */, spacer: 2.54, pinBelow: 6.1 };
const J1 = ['GND', '3V3', '3V3', 'IO2', 'IO3', 'GND', 'RST', 'GND', 'IO0', 'IO1', 'IO10', 'GND', '5V', '5V', 'GND'];
const J3 = ['GND', 'TX', 'RX', 'GND', 'IO9', 'IO8', 'GND', 'IO7', 'IO6', 'IO5', 'IO4', 'GND', 'IO18', 'IO19', 'GND'];
/** 每根针：编号（J1.1 … J3.15）、丝印名、板上坐标。1 号针在模组一端，15 号针离 USB 边 1.27。 */
export const C3_PINS: Array<{ id: string; label: string; x: number; y: number }> = [
  ...J1.map((label, i) => ({ id: `J1.${i + 1}`, label, x: 1.27, y: 1.27 + (14 - i) * 2.54 })),
  ...J3.map((label, i) => ({ id: `J3.${i + 1}`, label, x: 24.13, y: 1.27 + (14 - i) * 2.54 })),
];
export const C3_MODULE = { w: 13.2, d: 16.6, h: 2.4, cx: 12.7, y0: 27.8 /* 量：模组下边缘；上端伸出板外约 5.5 */ };

function topTexture(): THREE.CanvasTexture {
  const S = 40, W = Math.round(C3_SIZE.w * S), H = Math.round(C3_SIZE.d * S), c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!, X = (x: number) => x * S, Y = (y: number) => H - y * S;
  g.fillStyle = '#17181b'; g.fillRect(0, 0, W, H);                                     // 黑色阻焊
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 0.2 * S; g.lineCap = 'round';
  for (const p of C3_PINS) if (p.label.startsWith('IO') || p.label === 'TX' || p.label === 'RX') { g.beginPath(); g.moveTo(X(p.x), Y(p.y)); g.lineTo(X(p.x < 12 ? 4.2 : 21.2), Y(p.y)); g.lineTo(X(p.x < 12 ? 7.5 : 17.9), Y(Math.min(27.4, p.y + 4))); g.stroke(); }
  for (const p of C3_PINS) { g.fillStyle = '#c9b037'; g.beginPath(); g.arc(X(p.x), Y(p.y), 0.85 * S, 0, 7); g.fill(); }
  // 1 号针的焊盘是方的
  for (const p of C3_PINS.filter((q) => q.id.endsWith('.1'))) { g.fillStyle = '#c9b037'; g.fillRect(X(p.x - 0.85), Y(p.y + 0.85), 1.7 * S, 1.7 * S); }
  g.fillStyle = '#f1f3f4'; g.font = `600 ${1.05 * S}px ui-monospace, Consolas, monospace`; g.textBaseline = 'middle';
  for (const p of C3_PINS) { g.textAlign = p.x < 12 ? 'left' : 'right'; g.fillText(p.label.replace('IO', ''), X(p.x + (p.x < 12 ? 1.25 : -1.25)), Y(p.y)); }
  g.textAlign = 'center'; g.font = `700 ${1.15 * S}px system-ui, sans-serif`;
  g.fillText('ESP32-C3-DevKitM-1', X(12.7), Y(25.9));
  g.font = `600 ${0.95 * S}px ui-monospace, Consolas, monospace`;
  for (const [t, x, y] of [['BOOT', 5.2, 6.7], ['RST', 20.4, 6.7], ['RGB', 19.5, 24.6], ['PWR', 4.6, 10.0]] as Array<[string, number, number]>) g.fillText(t, X(x), Y(y));
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.repeat.set(1 / C3_SIZE.w, 1 / C3_SIZE.d);
  return tex;
}

/** 返回的组：原点在板子左下角、插针塑料座的底面（也就是坐在面包板顶面上的那个面），y 是高度，板上的 y 变成 −z */
export function buildC3DevKitM1(): { group: THREE.Group; led: { rgb: THREE.MeshStandardMaterial; power: THREE.MeshStandardMaterial }; glow: THREE.PointLight } {
  const g = new THREE.Group(), { w, d, t, spacer, pinBelow } = C3_SIZE, bottom = spacer, top = spacer + t;
  const std = (color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...o });
  const steel = std('#c7cad0', { metalness: 0.92, roughness: 0.3 }), gold = std('#d9b84a', { metalness: 0.9, roughness: 0.3 }), black = std('#19191c', { roughness: 0.5 }), tin = std('#b9bcc2', { metalness: 0.85, roughness: 0.38 });
  const at = <T extends THREE.Object3D>(o: T, x: number, y: number, h: number) => { o.position.set(x, h, -y); g.add(o); return o; };
  const box = (bw: number, bh: number, bd: number, m: THREE.Material) => new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), m);

  // 电路板：圆角 0.8（量）
  const r = 0.8, shape = new THREE.Shape(); shape.moveTo(r, 0); shape.lineTo(w - r, 0); shape.absarc(w - r, r, r, -Math.PI / 2, 0, false); shape.lineTo(w, d - r); shape.absarc(w - r, d - r, r, 0, Math.PI / 2, false); shape.lineTo(r, d); shape.absarc(r, d - r, r, Math.PI / 2, Math.PI, false); shape.lineTo(0, r); shape.absarc(r, r, r, Math.PI, Math.PI * 1.5, false);
  const pcb = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 12 }), [new THREE.MeshStandardMaterial({ map: topTexture(), roughness: 0.45 }), std('#101113', { roughness: 0.6 })]);
  pcb.rotation.x = -Math.PI / 2; pcb.position.y = bottom; g.add(pcb);

  // 两排排针：板下是黑色塑料座 + 镀金针，板上露出一小截焊点
  const m4 = new THREE.Matrix4(), n = C3_PINS.length;
  const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.64, pinBelow + spacer + t + 0.6, 0.64), gold, n), joints = new THREE.InstancedMesh(new THREE.ConeGeometry(0.7, 0.9, 10), tin, n);
  C3_PINS.forEach((p, i) => { m4.makeTranslation(p.x, (-pinBelow + top + 0.6) / 2, -p.y); pins.setMatrixAt(i, m4); m4.makeTranslation(p.x, top + 0.45, -p.y); joints.setMatrixAt(i, m4); });
  g.add(pins, joints);
  for (const x of [1.27, 24.13]) at(box(2.5, spacer, 15 * 2.54, black), x, 1.27 + 7 * 2.54, spacer / 2);

  // 模组 ESP32-C3-MINI-1：13.2 × 16.6 × 2.4，小板 + 屏蔽罩 + 板载天线
  { const M = C3_MODULE, pcbT = 0.8, canH = M.h - pcbT, canD = 10.6, antD = M.d - canD;                 // 屏蔽罩和天线区的分界手册里没有标注：按图比例取（量）
    at(box(M.w, pcbT, M.d, std('#15161a', { roughness: 0.6 })), M.cx, M.y0 + M.d / 2, top + pcbT / 2);
    const lab = document.createElement('canvas'); lab.width = 528; lab.height = 424; const c = lab.getContext('2d')!;
    c.fillStyle = '#c4c7cc'; c.fillRect(0, 0, 528, 424); c.fillStyle = '#3a3d42'; c.textAlign = 'center';
    c.font = '700 44px system-ui, sans-serif'; c.fillText('ESPRESSIF', 264, 120); c.font = '600 40px ui-monospace, Consolas, monospace'; c.fillText('ESP32-C3-MINI-1', 264, 200);
    c.font = '500 26px ui-monospace, Consolas, monospace'; c.fillText('RISC-V  2.4GHz Wi-Fi + BLE 5', 264, 262); c.strokeStyle = '#8e9197'; c.lineWidth = 3; c.strokeRect(18, 18, 492, 388);
    const tex = new THREE.CanvasTexture(lab); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const can = new THREE.Mesh(new THREE.BoxGeometry(M.w - 1.0, canH, canD - 0.6), [tin, tin, new THREE.MeshStandardMaterial({ map: tex, metalness: 0.75, roughness: 0.4 }), tin, tin, tin]);
    at(can, M.cx, M.y0 + canD / 2, top + pcbT + canH / 2);
    // 天线：蛇形走线画在天线区的贴图上
    const ant = document.createElement('canvas'); ant.width = 528; ant.height = Math.round(528 * antD / M.w); const a = ant.getContext('2d')!, AH = ant.height;
    a.fillStyle = '#15161a'; a.fillRect(0, 0, 528, AH); a.strokeStyle = '#c9b037'; a.lineWidth = 16; a.lineJoin = 'miter'; a.beginPath(); a.moveTo(60, AH - 8);
    for (let k = 0; k < 6; k++) { const x0 = 60 + k * 72; a.lineTo(x0, 40); a.lineTo(x0 + 36, 40); a.lineTo(x0 + 36, AH - 40); a.lineTo(x0 + 72, AH - 40); } a.lineTo(492, 40); a.stroke();
    const atex = new THREE.CanvasTexture(ant); atex.colorSpace = THREE.SRGBColorSpace; atex.anisotropy = 8;
    const antTop = new THREE.Mesh(new THREE.PlaneGeometry(M.w, antD), new THREE.MeshStandardMaterial({ map: atex, roughness: 0.55 })); antTop.rotation.x = -Math.PI / 2; at(antTop, M.cx, M.y0 + canD + antD / 2, top + pcbT + 0.01);
    // 模组四周的邮票孔焊盘
    const pad = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.82, 0.25), gold, 44); let k = 0;
    for (let i = 0; i < 12; i++) for (const sx of [-1, 1]) { m4.makeRotationY(Math.PI / 2).setPosition(M.cx + sx * M.w / 2, top + 0.41, -(M.y0 + 0.9 + i * 0.8)); pad.setMatrixAt(k++, m4); }
    for (let i = 0; i < 20 && k < 44; i++) { m4.makeTranslation(M.cx - M.w / 2 + 1.0 + i * 0.59, top + 0.41, -M.y0); pad.setMatrixAt(k++, m4); }
    g.add(pad); }

  // Micro-USB 口：下边缘居中，探出板边 0.7（量）
  { // 冲压的钢壳：开口是上宽下窄的梯形（Micro-B 的认法），里面有一片白色舌片和五个金触点，两侧有焊脚
    const u = new THREE.Group(), trap = (wt: number, wb: number, hh: number) => { const s = new THREE.Shape(); s.moveTo(-wb / 2, -hh / 2); s.lineTo(wb / 2, -hh / 2); s.lineTo(wt / 2, -hh / 6); s.lineTo(wt / 2, hh / 2); s.lineTo(-wt / 2, hh / 2); s.lineTo(-wt / 2, -hh / 6); s.closePath(); return s; };
    const shell = trap(7.5, 6.3, 2.7), cut = trap(6.7, 5.6, 2.0), path = new THREE.Path(cut.getPoints()); shell.holes.push(path);
    const tube = new THREE.Mesh(new THREE.ExtrudeGeometry(shell, { depth: 5.6, bevelEnabled: false }), steel); tube.position.z = -2.8; u.add(tube);
    const back = new THREE.Mesh(new THREE.ShapeGeometry(cut), std('#0b0b0d', { roughness: 0.8 })); back.position.z = -1.6; u.add(back);
    const tongue = box(5.0, 0.55, 3.6, std('#eceae4')); tongue.position.set(0, 0.1, 0.4); u.add(tongue);
    for (let i = -2; i <= 2; i++) { const c = box(0.34, 0.08, 2.6, gold); c.position.set(i * 0.65, -0.2, 0.8); u.add(c); }
    for (const sx of [-1, 1]) for (const z of [-1.6, 1.6]) { const tab = box(0.9, 0.35, 1.1, steel); tab.position.set(sx * 4.0, -1.18, z); u.add(tab); }
    at(u, 12.7, -0.7 + 2.8, top + 1.35); }
  // 两个按键（原理图型号 NTC013，贴片侧按 3 × 5）：BOOT 接 GPIO9，RST 接 CHIP_PU（位置：量）
  for (const x of [5.2, 20.4]) {   // 米色塑料座 + 钢盖板 + 黑色圆按帽，四只贴片脚
    const base = slab(roundRect(3.0, 4.6, 0.3), 1.1, std('#d9d4c4'), 0.1); base.position.set(x, top, -3.4); g.add(base);
    const plate = slab(roundRect(2.9, 3.6, 0.25), 0.3, steel, 0.05); plate.position.set(x, top + 1.1, -3.4); g.add(plate);
    at(new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, 0.75, 24), std('#202024', { roughness: 0.4 })), x, 3.4, top + 1.75);
    for (const sx of [-1, 1]) for (const dy of [-1.5, 1.5]) at(box(0.9, 0.18, 0.55, tin), x + sx * 1.75, 3.4 + dy, top + 0.09);
  }
  // RGB 灯 SK68XXMINI-HS（3.5 × 3.5，数据脚接 GPIO8）
  const rgb = new THREE.MeshStandardMaterial({ color: '#f4f2ea', emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.35 });
  at(box(3.5, 0.9, 3.5, std('#e9e7df')), 19.5, 22.1, top + 0.45); { const lens = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.5, 24), rgb); at(lens, 19.5, 22.1, top + 0.9 + 0.2); }
  const glow = new THREE.PointLight('#ffffff', 0, 60, 1.8); at(glow, 19.5, 22.1, top + 3);
  // 稳压器 SGM2212-3.3（SOT-223）、USB 转串口 CP2102N（QFN28 5 × 5）、自动下载三极管（SOT-23 × 2）
  at(smdChip(6.5, 3.5, 1.6, { mark: 'SGM2212' }), 11.9, 20.5, top);
  for (const dx of [-2.3, 0, 2.3]) at(box(0.75, 0.2, 1.3, tin), 11.9 + dx, 18.2, top + 0.1);
  at(box(3.0, 0.25, 1.5, tin), 11.9, 22.9, top + 0.12);                                                  // SOT-223 的散热脚
  at(smdChip(5.0, 5.0, 0.85, { sides: 4, perSide: 7, pitch: 0.5, mark: 'CP2102N' }), 10.6, 13.0, top);
  for (const y of [9.7, 13.7]) { const q = smdChip(2.9, 1.3, 1.0, {}); at(q, 20.3, y, top); for (const [dx, dy] of [[-0.95, -0.95], [0.95, -0.95], [0, 0.95]]) at(box(0.42, 0.16, 0.65, tin), 20.3 + dx, y + dy, top + 0.08); }
  // 电源灯（红色 0603）
  const power = new THREE.MeshStandardMaterial({ color: '#efe9d6', emissive: '#ff3b30', emissiveIntensity: 0, roughness: 0.4 });
  at(box(1.6, 0.6, 0.8, power), 4.6, 8.5, top + 0.3);
  // 贴片阻容和肖特基二极管
  const smd = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.45, 0.5), std('#3a332b', { roughness: 0.6 }), 16), cap = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.55, 0.5), std('#b89a6a', { roughness: 0.6 }), 12);
  ([[6.4, 8.5, 0], [16.5, 22.1, 1], [16.5, 19.6, 1], [7.4, 17.2, 0], [14.4, 16.8, 0], [15.2, 10.2, 1], [6.3, 12.2, 1], [6.3, 14.4, 1], [17.4, 9.7, 0], [17.4, 13.7, 0], [9.2, 24.6, 0], [15.6, 25.2, 0], [8.2, 7.0, 0], [16.9, 6.6, 1], [14.6, 13.2, 1], [6.9, 20.4, 1]] as Array<[number, number, number]>).forEach(([x, y, rot], i) => { m4.makeRotationY(rot ? Math.PI / 2 : 0).setPosition(x, top + 0.225, -y); smd.setMatrixAt(i, m4); });
  ([[7.8, 22.6, 0], [16.2, 17.2, 1], [7.4, 10.4, 0], [14.2, 8.4, 0], [9.6, 17.4, 1], [12.6, 17.2, 0], [17.9, 16.2, 0], [5.4, 17.6, 0], [18.6, 25.2, 0], [6.6, 25.4, 0], [10.6, 8.6, 1], [12.6, 24.8, 0]] as Array<[number, number, number]>).forEach(([x, y, rot], i) => { m4.makeRotationY(rot ? Math.PI / 2 : 0).setPosition(x, top + 0.275, -y); cap.setMatrixAt(i, m4); });
  g.add(smd, cap); at(box(2.7, 1.1, 1.6, black), 12.6, 6.4, top + 0.55);
  return { group: g, led: { rgb, power }, glow };
}
