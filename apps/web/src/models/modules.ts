// 带小电路板的模块（OLED 屏、温湿度传感器），和放在桌面上的东西（电池盒、路由器）。单位：毫米。
// 尺寸数据在各自的 parts/<id>/part.json 的 mechanical 里（里面写明了哪些来自规格书、哪些是照实物比例估的）。
import * as THREE from 'three';
import { P, V, mat, std, box, cyl, rod, bar, bentWire, roundRect, slab, canvasTexture, decal } from './common.ts';

/** 排针：一条黑色塑料座 + 每脚一根 0.64 见方的镀金方针，上面是焊点 */
export function header(pins: THREE.Vector3[], boardTop: number, group: THREE.Group) {
  const top = pins[0].y;
  for (const q of pins) {
    group.add(box(2.44, 2.5, 2.44, mat.blackPlastic, q.x, top + 1.26, q.z));
    group.add(bar(V(q.x, top - 3, q.z), V(q.x, boardTop + 0.85, q.z), 0.64, 0.64, mat.gold));
    const joint = cyl(0.28, 0.55, mat.solder, q.x, boardTop + 0.28, q.z, 18, 1.0); group.add(joint);
  }
}
/** 贴片阻容：两头银色焊端，中间黑色（电阻，印着数字）或土黄色（电容） */
export function smd(group: THREE.Group, x: number, y: number, z: number, kind: 'r' | 'c', along: 'x' | 'z' = 'x', mark = '') {
  const g = new THREE.Group(); g.position.set(x, y, z); if (along === 'z') g.rotation.y = Math.PI / 2;
  g.add(box(0.9, kind === 'r' ? 0.45 : 0.62, 0.82, std(kind === 'r' ? '#141416' : '#a98760', 0.55), 0, kind === 'r' ? 0.23 : 0.31, 0));
  for (const s of [-1, 1]) { g.add(box(0.36, kind === 'r' ? 0.47 : 0.64, 0.84, mat.solder, s * 0.62, kind === 'r' ? 0.235 : 0.32, 0)); }
  if (mark) { const d = decal(0.86, 0.62, canvasTexture(96, 70, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = '#e8e8ea'; c.font = 'bold 46px ui-monospace, Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(mark, w / 2, h / 2); }), 0.47, { transparent: true }); g.add(d); }
  group.add(g);
}
function pcb(w: number, d: number, t: number, cx: number, y: number, z0: number, face: THREE.Texture, edge: string, group: THREE.Group) {
  const side = std(edge, 0.62), body = box(w, t, d, side, cx, y + t / 2, z0 + d / 2); group.add(body);
  const top = decal(w, d, face, y + t + 0.012, { rough: 0.42 }); top.position.x = cx; top.position.z = z0 + d / 2; group.add(top);
  return body;
}
/** 丝印底图：阻焊色、焊盘、安装孔、引脚名 */
function silk(pw: number, pd: number, base: string, names: string[], headerFromTop: number, holes: number[][], extra?: (g: CanvasRenderingContext2D, S: number) => void) {
  const S = 40;
  return canvasTexture(pw * S, pd * S, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (const [hx, hz] of holes) { g.fillStyle = '#d2b24a'; g.beginPath(); g.arc(hx * S, hz * S, 1.75 * S, 0, 7); g.fill(); g.fillStyle = '#0b0b0d'; g.beginPath(); g.arc(hx * S, hz * S, 1.02 * S, 0, 7); g.fill(); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    names.forEach((n, k) => { const px = (pw / 2 + (k - (names.length - 1) / 2) * P) * S; g.fillStyle = '#d9b650'; g.beginPath(); g.arc(px, headerFromTop * S, 0.98 * S, 0, 7); g.fill(); g.fillStyle = '#f2f4f7'; g.font = `bold ${0.95 * S}px ui-sans-serif, system-ui, sans-serif`; g.fillText(n, px, (headerFromTop + 1.75) * S); });
    extra?.(g, S);
  });
}

export type ScreenModel = { group: THREE.Group; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; pickable: THREE.Object3D[] };

/** 0.96 寸 OLED 模块（四针 I2C）：排针焊在板子上沿、朝下插进面包板，模块平躺在板子上方，屏幕朝上 */
export function buildOled(pins: THREE.Vector3[], def: any): ScreenModel {
  const group = new THREE.Group(), mech = def.mechanical, cx = pins.reduce((a, q) => a + q.x, 0) / pins.length, pz = pins[0].z, top = pins[0].y;
  const [pw, pd, pt] = mech.pcb, [gw, gd, gt] = mech.glass, [aw, ad] = mech.active, z0 = pz - mech.header_from_top, yb = top + 2.54, gz = z0 + mech.glass_from_top, names = def.pins.map((q: any) => q.id);
  const face = silk(pw, pd, '#10397f', names, mech.header_from_top, mech.holes, (g, S) => {
    g.strokeStyle = 'rgba(130,180,255,.2)'; g.lineWidth = 0.22 * S; g.lineJoin = 'round';
    for (let k = 0; k < 4; k++) { const x = (pw / 2 + (k - 1.5) * P) * S; g.beginPath(); g.moveTo(x, (mech.header_from_top + 2.5) * S); g.lineTo(x, 3.6 * S); g.lineTo(x + (k < 2 ? -1.6 : 1.6) * S, (mech.glass_from_top - 0.15) * S); g.stroke(); }
  });
  const board = pcb(pw, pd, pt, cx, yb, z0, face, '#0d2f69', group);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(gw, gt, gd), new THREE.MeshPhysicalMaterial({ color: '#06070a', roughness: 0.1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.35 })); glass.position.set(cx, yb + pt + gt / 2 + 0.02, gz + gd / 2);
  const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 64; canvas.getContext('2d')!.fillRect(0, 0, 128, 64);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter;
  const az = gz + mech.active_from_glass_top, flat = (w: number, d: number, m: THREE.Material, y: number, z: number) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); o.rotation.x = -Math.PI / 2; o.position.set(cx, y, z); return o; };
  const surf = yb + pt + gt + 0.03;
  const bezel = flat(aw + 1.6, ad + 1.6, new THREE.MeshBasicMaterial({ color: '#0b0d12' }), surf + 0.004, az + ad / 2);
  const screen = flat(aw, ad, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), surf + 0.012, az + ad / 2);
  const chip = flat(13.5, 0.9, std('#454b58', 0.25, 0.5), surf + 0.006, az + ad + 2.3);                 // 玻璃下沿那条细长的驱动芯片
  const film = std('#b8742a', 0.5, 0.2), tailLen = pd - mech.glass_from_top - gd;
  group.add(glass, bezel, screen, chip, box(12.2, 0.16, tailLen + 1.2, film, cx, yb + pt + 0.1, gz + gd + tailLen / 2 - 0.6), box(12.2, pt + 0.5, 0.26, film, cx, yb + pt / 2, z0 + pd + 0.13));
  for (let k = -5; k <= 5; k++) group.add(box(0.18, 0.02, tailLen + 0.4, mat.gold, cx + k * 0.85, yb + pt + 0.19, gz + gd + tailLen / 2 - 0.4));    // 软排线上的铜走线
  header(pins, yb + pt, group);
  return { group, canvas, tex, pickable: [board, glass, screen] };
}

/** AHT20 温湿度传感器模块：小电路板，中间是 3 × 3mm 的传感器芯片（顶上有个透气孔），旁边是两颗 I2C 上拉电阻和滤波电容 */
export function buildAht20(pins: THREE.Vector3[], def: any): { group: THREE.Group; pickable: THREE.Object3D[] } {
  const group = new THREE.Group(), mech = def.mechanical, cx = pins.reduce((a, q) => a + q.x, 0) / pins.length, top = pins[0].y;
  const [pw, pd, pt] = mech.pcb, [sw, sd, sh] = mech.chip, z0 = pins[0].z - mech.header_from_top, yb = top + 2.54, cz = z0 + pd * 0.68;
  const face = silk(pw, pd, '#4a2a86', def.pins.map((q: any) => q.id), mech.header_from_top, mech.holes, (g, S) => {
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 0.12 * S; g.strokeRect((pw / 2 - sw / 2 - 0.35) * S, (pd * 0.68 - sd / 2 - 0.35) * S, (sw + 0.7) * S, (sd + 0.7) * S);
    g.fillStyle = '#f2f4f7'; g.font = `bold ${1.15 * S}px ui-sans-serif, system-ui, sans-serif`; g.textAlign = 'left'; g.fillText('AHT20', 0.7 * S, (pd - 1.1) * S);
    g.fillStyle = 'rgba(255,255,255,.8)'; g.font = `${0.75 * S}px ui-sans-serif, system-ui`; g.textAlign = 'right'; g.fillText('I2C 0x38', (pw - 0.7) * S, (pd - 1.1) * S);
  });
  const board = pcb(pw, pd, pt, cx, yb, z0, face, '#3a2069', group);
  const y = yb + pt + 0.02;
  const base = box(sw, 0.28, sd, std('#25262b', 0.6), cx, y + 0.14, cz);
  const lid = slab(roundRect(sw - 0.16, sd - 0.16, 0.2), sh - 0.28, new THREE.MeshStandardMaterial({ color: '#d9dbe0', metalness: 0.55, roughness: 0.42 }), 0.05); lid.position.set(cx, y + 0.28, cz);
  const vent = cyl(0.55, 0.06, mat.blackMatte, cx + 0.35, y + sh + 0.02, cz - 0.3, 24), dot = cyl(0.17, 0.05, std('#6d7076', 0.6), cx - sw / 2 + 0.45, y + sh + 0.02, cz + sd / 2 - 0.45, 12);
  group.add(base, lid, vent, dot);
  smd(group, cx - 4.4, y, cz - 0.9, 'r', 'z', '472'); smd(group, cx - 5.9, y, cz - 0.9, 'r', 'z', '472'); smd(group, cx + 3.8, y, cz - 0.4, 'c', 'z');
  header(pins, yb + pt, group);
  return { group, pickable: [board, lid] };
}

/** 一节 5 号（AA）电池：Ø14.2 × 50.5，正极是中间凸起的小圆帽，负极是平的。外皮是通用样式，不仿任何品牌 */
function aaCell(len: number, r: number): THREE.Group {
  const g = new THREE.Group();                                                         // 沿 y 轴，+y 是正极
  const wrap = canvasTexture(1024, 1024, (c, w, h) => {
    c.fillStyle = '#1f6f49'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8a531'; c.fillRect(0, 0, w, h * 0.24); c.fillStyle = '#e9e4d4'; c.fillRect(0, h * 0.24, w, h * 0.012);
    for (const u of [0.25, 0.75]) {                                                    // 字顺着电池的长方向印两遍
      c.save(); c.translate(w * u, h * 0.62); c.rotate(-Math.PI / 2); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 58px ui-sans-serif, system-ui, sans-serif'; c.fillText('AA  1.5V', 0, -20); c.font = '27px ui-sans-serif, system-ui'; c.fillText('ALKALINE · LR6', 0, 30); c.restore();
      c.fillStyle = '#1d1d1f'; c.font = 'bold 110px ui-sans-serif, system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('+', w * u, h * 0.12);
    }
  });
  const skin = new THREE.MeshStandardMaterial({ map: wrap, roughness: 0.36, metalness: 0.25 });
  const body = len - 1.5;
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, body - 1.0, 36, 1, true), skin));
  for (const s of [-1, 1]) { const edge = new THREE.Mesh(new THREE.TorusGeometry(r - 0.45, 0.45, 10, 36), std(s > 0 ? '#d8a531' : '#1f6f49', 0.4, 0.25)); edge.rotation.x = Math.PI / 2; edge.position.y = s * (body / 2 - 0.5); g.add(edge); }   // 两头卷边
  g.add(cyl(r - 0.55, 0.12, mat.steel, 0, body / 2 - 0.04, 0, 36), cyl(2.75, 1.5, mat.steel, 0, body / 2 + 0.7, 0, 28), cyl(r - 1.1, 0.12, mat.steel, 0, -body / 2 + 0.04, 0, 36), cyl(r * 0.45, 0.12, mat.steel, 0, -body / 2 - 0.04, 0, 28));
  return g;
}
/** 螺旋弹簧（电池盒负极那一头顶着电池的） */
function coil(r0: number, r1: number, length: number, turns: number) {
  const pts = Array.from({ length: turns * 28 + 1 }, (_, i) => { const u = i / (turns * 28), a = u * turns * Math.PI * 2, r = r0 + (r1 - r0) * u; return V(u * length, Math.sin(a) * r, Math.cos(a) * r); });
  return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 40, 0.38, 8), mat.steel);
}

/** 三节 5 号电池盒（并排、首尾交替装，串联成 4.5V）。放在 center（盒子底面中心）。返回两根引线从盒子哪里出来 */
export function buildBatteryHolder(center: THREE.Vector3, def: any): { group: THREE.Group; red: THREE.Vector3; black: THREE.Vector3; pickable: THREE.Object3D[] } {
  const group = new THREE.Group(); group.position.copy(center);
  const [bw, bd, bh] = def.mechanical.holder, [cl, cr] = def.mechanical.cell, shell = std('#161618', 0.5), wallH = bh * 0.68, cells = def.mechanical.cells ?? 3, pitch = (bd - 2.4) / cells;
  const floor = slab(roundRect(bw, bd, 1.6), 1.6, shell, 0.3); group.add(floor);
  for (const s of [-1, 1]) { group.add(box(bw - 1, wallH, 1.2, shell, 0, wallH / 2 + 0.4, s * (bd / 2 - 0.6))); group.add(box(1.8, wallH + 2.2, bd, shell, s * (bw / 2 - 0.9), (wallH + 2.2) / 2 + 0.2, 0)); }
  for (const k of Array.from({ length: cells - 1 }, (_, i) => i - (cells - 2) / 2)) for (const x of [-bw * 0.27, bw * 0.27]) group.add(box(7, 4.6, 0.9, shell, x, 3.5, k * pitch));           // 隔开三节电池的矮筋
  for (let k = 0; k < cells; k++) {
    const dir = k % 2 ? -1 : 1, z = (k - (cells - 1) / 2) * pitch, y = cr + 1.9, cell = aaCell(cl, cr);
    cell.rotation.z = -dir * Math.PI / 2; cell.position.set(dir * 0.5, y, z); group.add(cell);
    const spring = coil(4.0, 1.9, bw / 2 - 1.8 - cl / 2 + 0.7, 4); spring.position.set(-dir * (bw / 2 - 1.8), y, z); if (dir < 0) { spring.rotation.y = Math.PI; } group.add(spring);   // 负极端：弹簧
    group.add(box(0.5, 6, 6.5, mat.steel, dir * (bw / 2 - 2.0), y, z), box(1.1, 3, 3, mat.steel, dir * (cl / 2 + 1.45), y, z));                                                   // 正极端：弹片
    const sign = decal(3.4, 3.4, canvasTexture(64, 64, (c) => { c.clearRect(0, 0, 64, 64); c.fillStyle = '#c9c9ce'; c.font = 'bold 54px ui-sans-serif, system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(dir > 0 ? '+' : '−', 32, 34); }), wallH + 2.42, { transparent: true });
    sign.position.x = dir * (bw / 2 - 0.9); sign.position.z = z; group.add(sign);
  }
  // 引线从右侧面出来，根部有一小截套管
  const exit = (z: number) => V(center.x + bw / 2, center.y + 3.2, center.z + z);
  for (const [z, col] of [[-bd / 2 + 7, '#d92b2b'], [bd / 2 - 7, '#151517']] as const) { const boot = cyl(1.25, 2, std(col, 0.5), bw / 2 + 0.8, 3.2, z, 14); boot.rotation.z = Math.PI / 2; group.add(boot); }
  return { group, red: exit(-bd / 2 + 7), black: exit(bd / 2 - 7), pickable: [floor] };
}
/** 电池盒的引线：从盒子出来，贴着桌面走一段，拱起来插进孔里（线头剥掉绝缘皮、上了锡） */
export function batteryLead(from: THREE.Vector3, hole: THREE.Vector3, color: string): THREE.Group {
  const g = new THREE.Group(), top = hole.y, end = V(hole.x, top + 3.4, hole.z), mid = from.clone().lerp(end, 0.55);
  const curve = new THREE.CatmullRomCurve3([from.clone().add(V(1.5, 0, 0)), from.clone().add(V(8, 1.5, 0)), V(mid.x, top + 13, mid.z), V(hole.x - 1.5, top + 11, hole.z), V(hole.x, top + 7, hole.z), end], false, 'catmullrom', 0.5);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.72, 10), std(color, 0.46)), rod(end, V(hole.x, top - 3, hole.z), 0.34, mat.solder));
  return g;
}

export type RouterModel = { group: THREE.Group; lights: THREE.MeshStandardMaterial[]; rings: THREE.Mesh[]; pickable: THREE.Object3D[] };

/** 口袋大小的迷你路由器（示意外形，不仿任何型号）：圆角白色机身、顶面散热缝和网络名标签、正面指示灯、背面网口和电源口、两根可折天线。原点在机身底面中心 */
export function buildRouter(def: any, ssid: string, locked: boolean): RouterModel {
  const group = new THREE.Group(), [bw, bh, bd] = def.mechanical.body, [ar, ah] = def.mechanical.antenna;
  const shell = std('#eceef1', 0.4), dark = std('#2b2d31', 0.5);
  const body = slab(roundRect(bw, bd, 6), bh, shell, 1.8); body.position.y = 1.4;
  const seam = slab(roundRect(bw + 0.12, bd + 0.12, 6), 0.35, std('#c9ccd2', 0.5), 0); seam.position.y = 1.4 + bh * 0.42;
  group.add(body, seam);
  const topY = 1.4 + bh;
  for (let k = 0; k < 9; k++) group.add(box(1.1, 0.12, bd * 0.34, std('#aeb2ba', 0.7), -bw * 0.28 + k * 3.1, topY + 0.01, -bd * 0.2));          // 散热缝
  const label = decal(bw * 0.66, bw * 0.66 * 112 / 560, canvasTexture(560, 112, (g, w, h) => {
    g.fillStyle = '#f7f8fa'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c2c6cd'; g.lineWidth = 3; g.strokeRect(2, 2, w - 4, h - 4);
    g.fillStyle = '#3d4450'; g.textBaseline = 'middle'; g.font = '30px ui-sans-serif, system-ui, sans-serif'; g.fillText(locked ? 'Wi-Fi · WPA2' : 'Wi-Fi · OPEN', 22, 34); g.font = 'bold 44px ui-sans-serif, system-ui, sans-serif'; g.fillText((locked ? '🔒 ' : '') + ssid, 22, 78);
  }), topY + 0.04);
  label.position.z = bd * 0.22; group.add(label);
  // 正面：一条黑色灯带，四个指示灯，下面印着名字
  group.add(box(bw * 0.7, 4.6, 0.3, std('#1c1e22', 0.18, 0.3), 0, 1.4 + bh * 0.62, bd / 2 + 0.02));
  const lights: THREE.MeshStandardMaterial[] = [];
  ['PWR', 'WLAN', 'LAN', 'WAN'].forEach((n, k) => {
    const m = new THREE.MeshStandardMaterial({ color: '#16352a', emissive: '#35e08a', emissiveIntensity: 0 }), x = -bw * 0.24 + k * bw * 0.16; lights.push(m);
    group.add(box(2.4, 1.0, 0.2, m, x, 1.4 + bh * 0.66, bd / 2 + 0.22));
    const t = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.5), new THREE.MeshBasicMaterial({ map: canvasTexture(144, 40, (g) => { g.clearRect(0, 0, 144, 40); g.fillStyle = '#aeb4bf'; g.font = 'bold 28px ui-sans-serif, system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, 72, 21); }), transparent: true })); t.position.set(x, 1.4 + bh * 0.54, bd / 2 + 0.2); group.add(t);
  });
  // 背面：两个网口和一个电源口
  for (const x of [-15, 0]) { group.add(box(12, 9.5, 0.5, dark, x, 1.4 + bh * 0.48, -bd / 2 - 0.05), box(9.6, 6.6, 0.3, mat.blackMatte, x, 1.4 + bh * 0.5, -bd / 2 - 0.32), box(6, 0.5, 0.2, mat.gold, x, 1.4 + bh * 0.66, -bd / 2 - 0.46)); }
  const jack = cyl(3.2, 0.7, dark, 16, 1.4 + bh * 0.48, -bd / 2 - 0.1, 24); jack.rotation.x = Math.PI / 2; const hole = cyl(1.8, 0.4, mat.blackMatte, 16, 1.4 + bh * 0.48, -bd / 2 - 0.5, 20); hole.rotation.x = Math.PI / 2; group.add(jack, hole);
  // 电源线：圆插头插在背面的电源口上，线落到桌面往后走（路由器是要插电的）
  { const y = 1.4 + bh * 0.48, z = -bd / 2, plugM = std('#1b1c1f', 0.5), barrel = cyl(2.5, 9, plugM, 16, y, z - 5.2, 18); barrel.rotation.x = Math.PI / 2; const relief = cyl(1.7, 5, plugM, 16, y, z - 12, 14, 2.3); relief.rotation.x = -Math.PI / 2;
    const cord = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(16, y, z - 13), V(16.5, y - 1.5, z - 22), V(19, 1.6, z - 36), V(27, 1.3, z - 60), V(22, 1.3, z - 100), V(34, 1.3, z - 170)]), 64, 1.15, 10), std('#1d1e21', 0.6)); group.add(barrel, relief, cord); }
  // 天线：机身后角上的转轴 + 上细下粗的天线棒
  for (const s of [-1, 1]) {
    const x = s * (bw / 2 - 8), y = 1.4 + bh * 0.72, z = -bd / 2 - 3;
    const hinge = cyl(ar + 1.1, 6.5, dark, x, y, z, 20); hinge.rotation.z = Math.PI / 2; group.add(hinge, box(6, 4, 3.4, dark, x, y, z + 1.8));
    const stick = new THREE.Group(); stick.position.set(x, y, z); stick.rotation.z = -s * 0.12;
    stick.add(cyl(ar + 0.45, 11, dark, 0, 6, 0, 20), cyl(ar - 0.35, ah - 12, std('#232528', 0.45), 0, 11.5 + (ah - 12) / 2, 0, 20, ar + 0.2));
    const tip = new THREE.Mesh(new THREE.SphereGeometry(ar - 0.35, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), std('#232528', 0.45)); tip.position.y = ah - 0.5; stick.add(tip); group.add(stick);
  }
  const rings: THREE.Mesh[] = [];
  for (let k = 0; k < 3; k++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(10, 0.42, 8, 56), new THREE.MeshBasicMaterial({ color: '#59e3a0', transparent: true, opacity: 0, depthWrite: false })); ring.rotation.x = Math.PI / 2; ring.position.set(0, bh + ah * 0.9, -bd / 2 - 3); ring.userData.noShadow = true; ring.visible = false; group.add(ring); rings.push(ring); }
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) group.add(cyl(3, 1.5, std('#33363b', 0.85), dx * (bw / 2 - 9), 0.75, dz * (bd / 2 - 8), 18, 2.6));
  return { group, lights, rings, pickable: [body] };
}

export { bentWire };
