// Arduino Uno R3 的程序化 3D 模型。尺寸按官方机械图（单位毫米，原点在板子左下角：USB 口在左，x 向右，y 向数字排针那一侧）：
// 外形 68.58 × 53.34（右侧带斜角），板厚 1.6，四个 3.2mm 安装孔，排母间距 2.54。
// 所以每个引脚的位置是准的：导线插到哪个孔，就是实物上那个孔。
import * as THREE from 'three';
import { smdChip, roundRect, slab } from './common.ts';

const MIL = 0.0254;
export const UNO_SIZE = { w: 2700 * MIL, d: 2100 * MIL, t: 1.6, lift: 2.0, header: 8.5 };
/** 引脚 → 板上坐标（毫米） */
export const UNO_PINS: Record<string, [number, number]> = (() => {
  const p: Record<string, [number, number]> = {};
  for (let n = 0; n <= 7; n++) p[`D${n}`] = [(2500 - n * 100) * MIL, 2000 * MIL];
  for (let n = 8; n <= 13; n++) p[`D${n}`] = [(1640 - (n - 8) * 100) * MIL, 2000 * MIL];
  Object.assign(p, { GND3: [1040 * MIL, 2000 * MIL], AREF: [940 * MIL, 2000 * MIL], SDA: [840 * MIL, 2000 * MIL], SCL: [740 * MIL, 2000 * MIL] });
  ['NC', 'IOREF', 'RESET', '3V3', '5V', 'GND', 'GND2', 'VIN'].forEach((name, i) => { p[name] = [(1100 + i * 100) * MIL, 100 * MIL]; });
  for (let n = 0; n <= 5; n++) p[`A${n}`] = [(2000 + n * 100) * MIL, 100 * MIL];
  return p;
})();
const HEADERS: string[][] = [['SCL', 'SDA', 'AREF', 'GND3', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8'], ['D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'], ['NC', 'IOREF', 'RESET', '3V3', '5V', 'GND', 'GND2', 'VIN'], ['A0', 'A1', 'A2', 'A3', 'A4', 'A5']];
const LABEL: Record<string, string> = { GND3: 'GND', GND2: 'GND', D0: 'RX←0', D1: 'TX→1', D3: '~3', D5: '~5', D6: '~6', D9: '~9', D10: '~10', D11: '~11', NC: '', RESET: 'RESET', '3V3': '3.3V', VIN: 'Vin' };
const HOLES: Array<[number, number]> = [[550, 100], [600, 2000], [2600, 300], [2600, 1400]].map(([x, y]) => [x * MIL, y * MIL]);
const OUTLINE: Array<[number, number]> = [[0, 0], [2540, 0], [2600, 60], [2600, 100], [2700, 200], [2700, 1490], [2600, 1590], [2600, 2040], [2540, 2100], [0, 2100]].map(([x, y]) => [x * MIL, y * MIL]);

/** 板面贴图：阻焊层、走线、焊盘、白色丝印（引脚名、分区框） */
function topTexture(): THREE.CanvasTexture {
  const S = 24, W = Math.round(UNO_SIZE.w * S), H = Math.round(UNO_SIZE.d * S), c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!, X = (x: number) => x * S, Y = (y: number) => H - y * S;
  g.fillStyle = '#00757c'; g.fillRect(0, 0, W, H);
  // 走线：比阻焊稍亮的细线，从主芯片扇出到排针
  g.strokeStyle = 'rgba(120,220,215,.20)'; g.lineWidth = 0.28 * S; g.lineCap = 'round'; g.lineJoin = 'round';
  const chipX = (k: number) => 30.5 + k * 2.54;
  for (let n = 0; n <= 13; n++) { const [px, py] = UNO_PINS[`D${n}`], k = 13 - n; g.beginPath(); g.moveTo(X(px), Y(py - 1.4)); g.lineTo(X(px), Y(py - 4 - (k % 4) * 1.1)); g.lineTo(X(chipX(k % 14) + 1), Y(22 + (k % 5))); g.lineTo(X(chipX(k % 14) + 1), Y(18.4)); g.stroke(); }
  for (let n = 0; n <= 5; n++) { const [px, py] = UNO_PINS[`A${n}`]; g.beginPath(); g.moveTo(X(px), Y(py + 1.4)); g.lineTo(X(px), Y(py + 3 + n * 0.5)); g.lineTo(X(chipX(8 + n)), Y(8.5)); g.lineTo(X(chipX(8 + n)), Y(10.2)); g.stroke(); }
  for (const [a, b] of [[[9, 38], [20, 38]], [[20, 38], [22, 36]], [[12, 8], [18, 12]], [[18, 12], [36, 6]], [[36, 6], [38.1, 4]], [[24, 30], [30, 26]], [[30, 26], [33, 18.4]]] as Array<[[number, number], [number, number]]>) { g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.stroke(); }
  // 焊盘：排针、主芯片引脚、安装孔的铜环
  const pad = (x: number, y: number, r: number, hole = 0.45) => { g.fillStyle = '#c9b037'; g.beginPath(); g.arc(X(x), Y(y), r * S, 0, 7); g.fill(); g.fillStyle = '#1a1a1a'; g.beginPath(); g.arc(X(x), Y(y), hole * S, 0, 7); g.fill(); };
  for (const [x, y] of Object.values(UNO_PINS)) pad(x, y, 0.85);
  for (let k = 0; k < 14; k++) { pad(chipX(k), 18.0, 0.75); pad(chipX(k), 10.38, 0.75); }
  for (const [x, y] of HOLES) { g.fillStyle = '#d8d2b8'; g.beginPath(); g.arc(X(x), Y(y), 2.6 * S, 0, 7); g.fill(); }
  // 丝印
  g.strokeStyle = g.fillStyle = '#f2f6f6'; g.lineWidth = 0.18 * S; g.textBaseline = 'middle';
  for (const row of HEADERS) { const xs = row.map((n) => UNO_PINS[n][0]), y = UNO_PINS[row[0]][1]; g.strokeRect(X(Math.min(...xs) - 1.35), Y(y + 1.35), (Math.max(...xs) - Math.min(...xs) + 2.7) * S, 2.7 * S); }
  g.font = `600 ${1.25 * S}px ui-monospace, Consolas, monospace`;
  for (const [name, [x, y]] of Object.entries(UNO_PINS)) {
    const text = LABEL[name] ?? name.replace(/^D/, ''); if (!text) continue;
    g.save(); g.translate(X(x), Y(y + (y > 20 ? -2.0 : 2.0))); g.rotate(-Math.PI / 2); g.textAlign = y > 20 ? 'right' : 'left'; g.fillText(text, 0, 0); g.restore();
  }
  g.textAlign = 'left'; g.font = `700 ${1.5 * S}px system-ui, sans-serif`;
  g.fillText('DIGITAL (PWM~)', X(43), Y(42.6)); g.fillText('POWER', X(31), Y(10.6 - 3.2)); g.fillText('ANALOG IN', X(51.5), Y(10.6 - 3.2));
  g.font = `800 ${5.2 * S}px system-ui, sans-serif`; g.fillText('UNO', X(44.5), Y(32.5));
  g.font = `600 ${1.5 * S}px system-ui, sans-serif`; g.fillText('R3 兼容板', X(45), Y(27.6));
  g.font = `600 ${1.1 * S}px ui-monospace, Consolas, monospace`;
  for (const [t, x, y] of [['L', 26.2, 43.2], ['TX', 26.2, 40.6], ['RX', 26.2, 38.0], ['ON', 54.4, 30.2], ['RESET', 2.6, 45.6], ['ICSP', 60.2, 33.6], ['ICSP2', 16.2, 50.6]] as Array<[string, number, number]>) g.fillText(t, X(x), Y(y));
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  // ExtrudeGeometry 顶面的 UV 就是形状坐标（毫米），这里换算成 0–1
  tex.repeat.set(1 / UNO_SIZE.w, 1 / UNO_SIZE.d);
  return tex;
}

export function buildUno(): { group: THREE.Group; led: Record<'L' | 'ON' | 'TX' | 'RX', THREE.MeshStandardMaterial> } {
  const g = new THREE.Group(), { t, lift, header } = UNO_SIZE, top = lift + t;
  const std = (color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...o });
  const steel = std('#c7cad0', { metalness: 0.92, roughness: 0.3 }), gold = std('#d9b84a', { metalness: 0.9, roughness: 0.3 }), black = std('#19191c', { roughness: 0.5 }), dark = std('#0b0b0d', { roughness: 0.8 });
  // 板子里的坐标 (x, y) → 组内坐标：x 向右，y 是高度，板上的 y 变成 −z
  const at = <T extends THREE.Object3D>(o: T, x: number, y: number, h: number) => { o.position.set(x, h, -y); g.add(o); return o; };
  const box = (w: number, hh: number, d: number, m: THREE.Material) => new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m);

  // 电路板：真实外形 + 安装孔
  const shape = new THREE.Shape(OUTLINE.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const [x, y] of HOLES) { const h = new THREE.Path(); h.absarc(x, y, 1.6, 0, Math.PI * 2, true); shape.holes.push(h); }
  const pcb = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 20 }), [new THREE.MeshStandardMaterial({ map: topTexture(), roughness: 0.42, metalness: 0.05 }), std('#00646a', { roughness: 0.6 })]);
  pcb.rotation.x = -Math.PI / 2; pcb.position.y = lift; g.add(pcb);
  // 背面的焊点把板子垫起来一点
  const joints = new THREE.InstancedMesh(new THREE.ConeGeometry(0.55, lift * 0.75, 8), steel, Object.keys(UNO_PINS).length + 28), m4 = new THREE.Matrix4(); let ji = 0;
  const joint = (x: number, y: number) => { m4.makeRotationX(Math.PI).setPosition(x, lift - lift * 0.375, -y); joints.setMatrixAt(ji++, m4); };
  for (const [x, y] of Object.values(UNO_PINS)) joint(x, y);
  for (let k = 0; k < 14; k++) { joint(30.5 + k * 2.54, 18.0); joint(30.5 + k * 2.54, 10.38); }
  g.add(joints);

  // 排母：黑色塑料体，每个孔位一个方孔，孔里能看到金色的簧片
  const holeGeo = new THREE.BoxGeometry(1.1, 0.5, 1.1), contactGeo = new THREE.BoxGeometry(0.7, 5, 0.25);
  for (const row of HEADERS) {
    const xs = row.map((n) => UNO_PINS[n][0]), y = UNO_PINS[row[0]][1], x0 = Math.min(...xs), x1 = Math.max(...xs);
    at(box(x1 - x0 + 2.54, header, 2.5, black), (x0 + x1) / 2, y, top + header / 2);
    for (const x of xs) { at(new THREE.Mesh(holeGeo, dark), x, y, top + header - 0.2); at(new THREE.Mesh(contactGeo, gold), x, y - 0.35, top + header - 2.8); }
  }
  // USB-B 口：金属壳，探出板边 6.3mm，正面是开口
  { // USB-B：折弯的钢壳。开口上面两个角是斜的（B 型的认法），里面是白色方舌片和四个触点；壳顶和侧面有冲压的弹片
    const u = new THREE.Group(), bshape = (ww: number, hh: number, c: number) => { const s = new THREE.Shape(); s.moveTo(-ww / 2, -hh / 2); s.lineTo(ww / 2, -hh / 2); s.lineTo(ww / 2, hh / 2 - c); s.lineTo(ww / 2 - c, hh / 2); s.lineTo(-ww / 2 + c, hh / 2); s.lineTo(-ww / 2, hh / 2 - c); s.closePath(); return s; };
    u.add(box(9.6, 10.9, 12, steel).translateX(3.3));                                                     // 后半截是实心的
    const mouthShape = bshape(8.4, 7.8, 2.0), shell = new THREE.Shape([new THREE.Vector2(-6, -5.45), new THREE.Vector2(6, -5.45), new THREE.Vector2(6, 5.45), new THREE.Vector2(-6, 5.45)]); shell.holes.push(new THREE.Path(mouthShape.getPoints()));
    const front = new THREE.Mesh(new THREE.ExtrudeGeometry(shell, { depth: 6.6, bevelEnabled: false }), steel); front.rotation.y = Math.PI / 2; front.position.x = -8.1; u.add(front);
    const inside = new THREE.Mesh(new THREE.ShapeGeometry(mouthShape), dark); inside.rotation.y = -Math.PI / 2; inside.position.x = -1.7; u.add(inside);
    const tongue = box(5.6, 3.0, 4.2, std('#ecebe6')); tongue.position.set(-4.6, -0.5, 0); u.add(tongue);
    for (const dz of [-1.2, 1.2]) for (const dy of [-2.05, 1.05]) { const c = box(5.0, 0.1, 0.7, gold); c.position.set(-4.8, dy, dz); u.add(c); }
    for (const dz of [-3, 3]) { const spring = box(4.6, 0.16, 1.7, std('#9ea2aa', { metalness: 0.9, roughness: 0.4 })); spring.position.set(-4.4, 5.5, dz); u.add(spring); }
    at(u, -6.3 + 8.1, 38.1, top + 5.45); }
  // 电源插座（5.5×2.1mm 圆孔）
  { const j = new THREE.Group(); j.add(box(13.4, 10.8, 8.9, black)); const hole = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 0.6, 24), dark); hole.rotation.z = Math.PI / 2; hole.position.set(-6.5, 0.6, 0); j.add(hole); const pin = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 5, 12), steel); pin.rotation.z = Math.PI / 2; pin.position.set(-4.4, 0.6, 0); j.add(pin); at(j, -1.9 + 6.7, 7.6, top + 5.4); }
  // 主芯片 ATmega328P（DIP-28，插在座子上）：引脚间距 2.54，两排相距 7.62
  { const cx = 30.5 + 6.5 * 2.54, cy = 14.19;
    at(box(36.2, 3.0, 9.6, std('#222226', { roughness: 0.7 })), cx, cy, top + 1.5);                       // 座子
    const lab = document.createElement('canvas'); lab.width = 712; lab.height = 146; const c = lab.getContext('2d')!; c.fillStyle = '#18181b'; c.fillRect(0, 0, 712, 146); c.fillStyle = '#b9b9bd'; c.font = '600 34px ui-monospace, Consolas, monospace'; c.fillText('ATMEGA328P-PU', 150, 62); c.font = '500 26px ui-monospace, Consolas, monospace'; c.fillText('AVR  16MHz  5V', 150, 104); c.beginPath(); c.arc(0, 73, 22, -Math.PI / 2, Math.PI / 2); c.fillStyle = '#0c0c0e'; c.fill(); c.beginPath(); c.arc(60, 112, 9, 0, 7); c.fill();
    const tex = new THREE.CanvasTexture(lab); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const body = new THREE.Mesh(new THREE.BoxGeometry(35.6, 3.4, 7.3), [black, black, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), black, black, black]); at(body, cx, cy, top + 3.0 + 1.7);
    const legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 3.2, 0.3), steel, 28); for (let k = 0; k < 14; k++) for (const s of [1, -1]) { m4.makeTranslation(30.5 + k * 2.54, top + 3.0 + 0.6, -(cy + s * 3.81)); legs.setMatrixAt(k * 2 + (s > 0 ? 0 : 1), m4); } g.add(legs); }
  // USB 转串口芯片（ATmega16U2，贴片）、晶振、稳压器、两个电解电容
  at(smdChip(5.2, 5.2, 1.0, { sides: 4, perSide: 8, pitch: 0.5, mark: '16U2' }), 21.8, 37.6, top);
  { const x = new THREE.Mesh(new THREE.CapsuleGeometry(1.75, 7.6, 6, 16), steel); x.rotation.z = Math.PI / 2; x.scale.set(1, 1, 1.25); at(x, 27.4, 30.6, top + 1.75); at(box(12, 0.5, 5.2, steel), 27.4, 30.6, top + 0.25); }
  { at(smdChip(6.5, 3.6, 1.7, { mark: '1117-50' }), 14.2, 14.2, top); for (const dx of [-2.3, 0, 2.3]) at(box(0.75, 0.2, 1.3, steel), 14.2 + dx, 11.9, top + 0.1); at(box(3.1, 0.3, 1.8, steel), 14.2, 16.6, top + 0.15); }
  for (const x of [20.2, 27.2]) {   // 贴片铝电解电容：黑色塑料底座、铝壳（根部一道束腰、顶面圆边），顶上印着黑色的负极标记和容量
    const alu = std('#cdd0d6', { metalness: 0.8, roughness: 0.34 });
    const base = slab(roundRect(6.8, 6.8, 0.9), 0.7, black, 0.12); base.position.set(x, top, -6.9); g.add(base);
    at(new THREE.Mesh(new THREE.LatheGeometry([[3.0, 0.7], [3.15, 0.9], [3.15, 1.5], [2.9, 1.8], [3.15, 2.1], [3.15, 5.9], [2.95, 6.2], [0.01, 6.2]].map(([rr, yy]) => new THREE.Vector2(rr, yy)), 40), alu), x, 6.9, top);
    const c = document.createElement('canvas'); c.width = c.height = 256; const t2 = c.getContext('2d')!; t2.clearRect(0, 0, 256, 256); t2.fillStyle = '#1a1a1d'; t2.beginPath(); t2.arc(128, 128, 122, Math.PI * 0.62, Math.PI * 1.38); t2.closePath(); t2.fill(); t2.fillStyle = '#3c3f45'; t2.font = 'bold 46px ui-sans-serif, system-ui'; t2.textAlign = 'center'; t2.fillText('47', 164, 118); t2.fillText('25V', 164, 170);
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const face = new THREE.Mesh(new THREE.PlaneGeometry(5.9, 5.9), new THREE.MeshStandardMaterial({ map: tx, transparent: true, metalness: 0.3, roughness: 0.5 })); face.rotation.x = -Math.PI / 2; at(face, x, 6.9, top + 6.22);
  }
  // 复位键：金属底座 + 红色按帽
  { at(box(6.2, 3.4, 6.2, steel), 6.3, 49.4, top + 1.7); const capm = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 1.3, 20), std('#c8372d', { roughness: 0.45 })); at(capm, 6.3, 49.4, top + 3.4 + 0.65); }
  // ICSP 排针（2×3）两组：黑色底座 + 镀金针
  const icsp = (cx: number, cy: number, alongX: boolean) => { at(box(alongX ? 7.62 : 5.08, 2.5, alongX ? 5.08 : 7.62, black), cx, cy, top + 1.25); for (let i = -1; i <= 1; i++) for (const s of [-1.27, 1.27]) at(box(0.64, 8.4, 0.64, gold), cx + (alongX ? i * 2.54 : s), cy + (alongX ? s : i * 2.54), top + 4.2); };
  icsp(64.2, 27.9, false); icsp(19.0, 47.3, true);
  // 板载 LED（0805 贴片）：L 接 D13，ON 是电源灯
  const led = {} as Record<'L' | 'ON' | 'TX' | 'RX', THREE.MeshStandardMaterial>;
  for (const [name, x, y, color] of [['L', 29.6, 43.2, '#ff9a2e'], ['TX', 29.6, 40.6, '#ffd84a'], ['RX', 29.6, 38.0, '#ffd84a'], ['ON', 58.0, 30.2, '#4dff88']] as Array<['L' | 'ON' | 'TX' | 'RX', number, number, string]>) {
    led[name] = new THREE.MeshStandardMaterial({ color: '#efe9d6', emissive: color, emissiveIntensity: 0, roughness: 0.4 }); at(box(2.0, 0.9, 1.25, led[name]), x, y, top + 0.45);
    for (const s of [-1, 1]) at(box(0.4, 0.92, 1.3, steel), x + s * 1.0, y, top + 0.46);
  }
  // 一些贴片阻容，让板子不那么空
  const smd = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.6, 0.85), std('#3a332b', { roughness: 0.6 }), 22), smdC = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.8, 0.85), std('#b89a6a', { roughness: 0.6 }), 12);
  const spots: Array<[number, number, boolean]> = [[32.4, 43.2, false], [32.4, 40.6, false], [32.4, 38.0, false], [55.2, 30.2, false], [17.5, 41, true], [17.5, 36, true], [25.5, 41.5, false], [25.8, 35.4, true], [12, 44, false], [12.5, 30, true], [15.5, 30, true], [11, 20, false], [18, 20, false], [22, 23, true], [33, 25, false], [36.5, 25, false], [40, 25, false], [9, 27, true], [23.6, 12.5, true], [31, 3.6, false], [45, 22.5, true], [60, 20, true]];
  spots.forEach(([x, y, r], i) => { m4.makeRotationY(r ? Math.PI / 2 : 0).setPosition(x, top + 0.3, -y); smd.setMatrixAt(i, m4); });
  ([[20, 44.5, false], [23.6, 33.4, true], [30.2, 34.4, false], [24.4, 27.2, false], [30.4, 27.2, false], [17, 24, true], [38, 22, false], [52, 22, false], [8.8, 15, true], [33.5, 6.4, false], [48.6, 5.8, true], [62.4, 38, true]] as Array<[number, number, boolean]>).forEach(([x, y, r], i) => { m4.makeRotationY(r ? Math.PI / 2 : 0).setPosition(x, top + 0.4, -y); smdC.setMatrixAt(i, m4); });
  g.add(smd, smdC);
  return { group: g, led };
}
