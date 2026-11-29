// 第三批：舵机、超声波测距模块、DHT11 模块。尺寸出处见各自 parts/<id>/part.json 的 mechanical.note（都是凭常见实物写的，未对照图纸）。单位：毫米。
import * as THREE from 'three';
import { V, mat, std, box, cyl, bar, rod, roundRect, slab, canvasTexture } from './common.ts';
import type { Built } from './parts2.ts';

const center = (pins: THREE.Vector3[]) => pins.reduce((a, b) => a.add(b.clone()), V(0, 0, 0)).multiplyScalar(1 / pins.length);
/** 立着的一面印刷（朝 +z） */
function face(w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, opts: { transparent?: boolean; rough?: number } = {}) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: canvasTexture(w * 40, h * 40, draw), roughness: opts.rough ?? 0.5, transparent: !!opts.transparent }));
}
/** 一根从 a 到 b 的软线：出线口先往外走一小段，垂下来，再拱进孔里；线头上了锡 */
function lead(group: THREE.Group, from: THREE.Vector3, hole: THREE.Vector3, color: string, sag = 2.5) {
  const end = V(hole.x, hole.y + 3.4, hole.z), mid = from.clone().lerp(end, 0.5); mid.y = Math.max(hole.y + 1.2, Math.min(from.y, end.y) - sag);
  const curve = new THREE.CatmullRomCurve3([from, mid, V(hole.x, hole.y + 6.5, hole.z + (from.z < hole.z ? -1.6 : 1.6)), end], false, 'catmullrom', 0.5);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.55, 10), std(color, 0.46)), rod(end, V(hole.x, hole.y - 3, hole.z), 0.3, mat.solder));
}

/** SG90 舵机：半透明的蓝色机身，两边带孔的安装耳，顶上一高一低两个圆台，输出轴上装一片单臂的白色摇臂；棕红橙三根线。躺在引脚后面，摇臂朝上 */
export function buildServo(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [L, H, D] = def.mechanical.body, y0 = top + 0.3, zc = c.z - 5 - D / 2;
  const blue = new THREE.MeshPhysicalMaterial({ color: '#2b6fd8', roughness: 0.35, transmission: 0.12, thickness: 2, clearcoat: 0.5 }), dark = std('#215bb5', 0.45), white = std('#f4f4f1', 0.45);
  const body = slab(roundRect(L, D, 1.0), H, blue, 0.4); body.position.set(c.x, y0, zc);
  const ears = slab(roundRect(L + 9.8, D, 1.2), 2.4, blue, 0.3); ears.position.set(c.x, y0 + H - 7.2, zc);
  for (const s of [-1, 1]) { const hole = cyl(1.1, 2.5, mat.blackMatte, c.x + s * (L / 2 + 2.5), y0 + H - 6.0, zc, 18); group.add(hole); }
  const ax = c.x - L / 2 + D / 2;                                                                   // 输出轴偏在一头
  const boss = cyl(D / 2, 4.0, blue, ax, y0 + H + 2.0, zc, 40), boss2 = cyl(2.7, 4.0, blue, ax + D / 2 + 1.6, y0 + H + 2.0, zc, 24), seam = box(L + 0.06, 0.25, D + 0.06, dark, c.x, y0 + 5.2, zc), seam2 = box(L + 0.06, 0.25, D + 0.06, dark, c.x, y0 + H - 3.4, zc);
  const label = face(11, 7, (g, W, Hh) => { g.fillStyle = '#f5f6f8'; g.fillRect(0, 0, W, Hh); g.fillStyle = '#1b3f8a'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 130px ui-sans-serif, system-ui, sans-serif'; g.fillText('SG90', W / 2, Hh * 0.42, W - 30); g.font = '50px ui-sans-serif, system-ui, sans-serif'; g.fillText('9g Micro Servo', W / 2, Hh * 0.8, W - 30); }); label.position.set(c.x + 1.5, y0 + 9.5, zc + D / 2 + 0.02);
  group.add(body, ears, boss, boss2, seam, seam2, label);
  const horn = new THREE.Group(); horn.position.set(ax, y0 + H + 4.0, zc);
  const arm = new THREE.Shape(); arm.absarc(0, 0, 3.4, Math.PI / 2 + 0.25, Math.PI * 1.5 - 0.25, false); arm.lineTo(14.5, -1.9); arm.absarc(14.5, 0, 1.9, -Math.PI / 2, Math.PI / 2, false); arm.closePath();
  for (let k = 0; k < 5; k++) { const h = new THREE.Path(); h.absarc(5.2 + k * 2.1, 0, 0.5, 0, Math.PI * 2, true); arm.holes.push(h); }
  const blade = slab(arm, 1.4, white, 0.2); blade.position.y = 1.6;
  horn.add(cyl(2.4, 1.8, white, 0, 0.9, 0, 28), blade, cyl(3.3, 1.5, white, 0, 2.35, 0, 28), cyl(1.3, 0.5, mat.steel, 0, 3.3, 0, 16), box(1.9, 0.12, 0.4, mat.blackMatte, 0, 3.56, 0), box(0.4, 0.12, 1.9, mat.blackMatte, 0, 3.56, 0));
  group.add(horn);
  const out = V(c.x + L / 2 + 0.3, y0 + 2.2, zc);                                                   // 三根线从机身一头的下角出来
  // 实物的线头是一个 3 孔的黑色插头：面包板上先插一段 3 针排针，插头套在排针上。三根线从插头顶上进去
  { const hc = center(pins), plugH = 14; group.add(box(7.7, 2.5, 2.5, mat.blackMatte, hc.x, top + 1.25, hc.z), box(7.9, plugH, 2.9, std('#17171a', 0.55), hc.x, top + 2.5 + plugH / 2, hc.z));
    for (const q of pins) group.add(box(1.5, 2.2, 0.12, std('#2a2a2e', 0.4), q.x, top + 2.5 + 3.2, q.z + 1.47)); }                       // 插头正面每一位的小窗口
  def.pins.forEach((p: any, k: number) => lead(group, V(out.x, out.y, out.z + (k - 1) * 1.3), V(pins[k].x, top + 15.6, pins[k].z), p.id === 'GND' ? '#6b4423' : p.id === 'VCC' ? '#d92b2b' : '#f08a24'));
  // 0 度时摇臂指向 +x（机身长的方向），角度增大往后转
  return { group, pickable: [body, ears, blade], update: ({ angle }) => { horn.rotation.y = ((angle ?? 90) * Math.PI) / 180; } };
}

/** HC-SR04：蓝色电路板立着，正面两个带钢丝网的铝壳圆筒（一个发一个收），中间上方一颗晶振，底边一排四根弯针 */
export function buildHcsr04(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [pw, ph, pt] = def.mechanical.pcb, yb = top + 3.0, z = c.z - 3.2;
  const board = box(pw, ph, pt, std('#143a8c', 0.55), c.x, yb + ph / 2, z);
  const silk = face(pw, ph, (g, W, H) => { const S = 40; g.fillStyle = '#18439f'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f2f4f7'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `bold ${1.6 * S}px ui-sans-serif, system-ui, sans-serif`; g.fillText('HC-SR04', W / 2, H - 4.4 * S);
    g.font = `bold ${1.15 * S}px ui-sans-serif, system-ui, sans-serif`; g.fillText('T', 5.5 * S, 2.2 * S); g.fillText('R', W - 5.5 * S, 2.2 * S);
    g.font = `bold ${0.85 * S}px ui-sans-serif, system-ui, sans-serif`; def.pins.forEach((p: any, k: number) => g.fillText(p.id === 'TRIG' ? 'Trig' : p.id === 'ECHO' ? 'Echo' : p.id === 'VCC' ? 'Vcc' : 'Gnd', W / 2 + (pins[k].x - c.x) * S, H - 2.4 * S));
    for (const q of pins) { g.fillStyle = '#d9b650'; g.beginPath(); g.arc(W / 2 + (q.x - c.x) * S, H - 1.0 * S, 0.8 * S, 0, 7); g.fill(); }
    for (const [hx, hy] of [[1.6, 1.6], [pw - 1.6, 1.6], [1.6, ph - 1.6], [pw - 1.6, ph - 1.6]]) { g.fillStyle = '#0b0b0d'; g.beginPath(); g.arc(hx * S, hy * S, 0.8 * S, 0, 7); g.fill(); } }); silk.position.set(c.x, yb + ph / 2, z + pt / 2 + 0.012);
  group.add(board, silk);
  const alu = new THREE.MeshStandardMaterial({ color: '#cfd2d8', metalness: 0.9, roughness: 0.28 });
  const mesh = canvasTexture(256, 256, (g) => { g.fillStyle = '#2c2d31'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#b9bcc3'; g.lineWidth = 4; for (let k = -256; k < 512; k += 18) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 256, 256); g.stroke(); g.beginPath(); g.moveTo(k + 256, 0); g.lineTo(k, 256); g.stroke(); } });
  for (const s of [-1, 1]) { const x = c.x + s * 13, y = yb + ph / 2 + 1.2, can = cyl(8, 12, alu, x, y, z + pt / 2 + 6, 44); can.rotation.x = Math.PI / 2;
    const front = new THREE.Mesh(new THREE.CircleGeometry(6.6, 40), new THREE.MeshStandardMaterial({ map: mesh, metalness: 0.6, roughness: 0.45 })); front.position.set(x, y, z + pt / 2 + 12.02);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(7.3, 0.7, 10, 44), alu); rim.position.set(x, y, z + pt / 2 + 11.6); group.add(can, front, rim); }
  const xtal = slab(roundRect(10, 3.6, 1.7), 3.4, alu, 0.3); xtal.rotation.x = Math.PI / 2; xtal.position.set(c.x, yb + ph - 3.2, z + pt / 2); group.add(xtal);
  // 弯针：从板子背面的焊点水平伸到正面底下，再折下去插进孔里
  for (const q of pins) group.add(box(2.44, 2.5, 2.44, mat.blackPlastic, q.x, top + 1.26, q.z), bar(V(q.x, top - 3, q.z), V(q.x, yb + 1.0, q.z), 0.64, 0.64, mat.gold), bar(V(q.x, yb + 1.0, q.z + 0.3), V(q.x, yb + 1.0, z - pt / 2 - 0.8), 0.64, 0.64, mat.gold));
  return { group, pickable: [board, ...group.children.filter((o) => (o as THREE.Mesh).geometry?.type === 'CylinderGeometry')] };
}

/** DHT11 模块：小电路板立着，上半截是蓝色带栅格的传感器壳，下面一颗电源指示灯和上拉电阻，底边三根弯针 */
export function buildDht11(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [bw, bh, bd] = def.mechanical.body, pw = 14, ph = 27, pt = 1.6, yb = top + 3.0, z = c.z - 3.2;
  const board = box(pw, ph, pt, std('#143a8c', 0.55), c.x, yb + ph / 2, z);
  const silk = face(pw, ph, (g, W, H) => { const S = 40; g.fillStyle = '#18439f'; g.fillRect(0, 0, W, H); g.fillStyle = '#f2f4f7'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `bold ${0.85 * S}px ui-sans-serif, system-ui, sans-serif`;
    def.pins.forEach((p: any, k: number) => g.fillText(p.id === 'DATA' ? 'OUT' : p.id === 'VCC' ? '+' : '−', W / 2 + (pins[k].x - c.x) * S, H - 2.5 * S));
    for (const q of pins) { g.fillStyle = '#d9b650'; g.beginPath(); g.arc(W / 2 + (q.x - c.x) * S, H - 1.0 * S, 0.8 * S, 0, 7); g.fill(); }
    g.fillStyle = '#0b0b0d'; g.beginPath(); g.arc(W / 2, 1.7 * S, 1.2 * S, 0, 7); g.fill(); }); silk.position.set(c.x, yb + ph / 2, z + pt / 2 + 0.012);
  const shell = std('#3f86e0', 0.5), by = yb + ph - 3.4 - bh / 2;
  const body = box(bw, bh, bd, shell, c.x, by, z + pt / 2 + bd / 2);
  const grille = face(bw - 1.2, bh - 1.6, (g, W, H) => { g.fillStyle = '#3f86e0'; g.fillRect(0, 0, W, H); g.fillStyle = '#143567'; const cols = 4, rows = 6, cw = W / cols, rh = H / rows;
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { if ((r === 0 && (k === 0 || k === 3)) || (r === rows - 1 && k === 3)) continue; g.fillRect(k * cw + cw * 0.18, r * rh + rh * 0.2, cw * 0.64, rh * 0.6); } }); grille.position.set(c.x, by, z + pt / 2 + bd + 0.015);
  const led = box(1.6, 0.9, 0.6, new THREE.MeshStandardMaterial({ color: '#ffd9d6', emissive: '#ff3b30', emissiveIntensity: 0 }), c.x - 3.5, yb + 6.2, z + pt / 2 + 0.3);
  group.add(board, silk, body, grille, led, box(1.6, 0.8, 0.5, std('#141416', 0.55), c.x + 3.5, yb + 6.2, z + pt / 2 + 0.25));
  for (const q of pins) group.add(box(2.44, 2.5, 2.44, mat.blackPlastic, q.x, top + 1.26, q.z), bar(V(q.x, top - 3, q.z), V(q.x, yb + 1.0, q.z), 0.64, 0.64, mat.gold), bar(V(q.x, yb + 1.0, q.z + 0.3), V(q.x, yb + 1.0, z - pt / 2 - 0.8), 0.64, 0.64, mat.gold));
  return { group, pickable: [board, body], update: ({ powered }) => { (led.material as THREE.MeshStandardMaterial).emissiveIntensity = powered === false ? 0 : 2.2; } };
}
