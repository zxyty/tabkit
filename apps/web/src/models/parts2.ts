// 第二批插在面包板上的小元件：电位器、光敏电阻、热敏电阻、有源蜂鸣器、拨动开关、人体感应模块。
// 传进来的是每只脚所在的孔的坐标（按元件定义里 pins 的顺序）。有的元件会动（旋钮、拨杆、声波），返回一个 update。单位：毫米。
// 尺寸出处见各自 parts/<id>/part.json 的 mechanical.note。
import * as THREE from 'three';
import { V, mat, std, box, cyl, bar, bentWire, roundRect, slab, canvasTexture, decal } from './common.ts';

export type Live = { attrs: Record<string, any>; on?: boolean; phase: number };
export type Built = { group: THREE.Group; pickable: THREE.Object3D[]; update?: (live: Live) => void };
const center = (pins: THREE.Vector3[]) => pins.reduce((a, b) => a.add(b.clone()), V(0, 0, 0)).multiplyScalar(1 / pins.length);
const flatPin = (group: THREE.Group, q: THREE.Vector3, fromY: number, w = 0.6, t = 0.3) => group.add(bar(V(q.x, fromY, q.z), V(q.x, q.y - 3, q.z), w, t));

/** 3362P 方形单圈微调电位器：蓝色塑料壳 6.6 × 7.0 × 4.9，顶上一个带十字槽的调节盘，三只脚一排 */
export function buildTrimpot(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [bw, bh, bd] = def.mechanical.body, y0 = top + 0.4;
  const body = slab(roundRect(bw, bd, 0.5), bh, std('#1d5fc4', 0.42), 0.25); body.position.set(c.x, y0, c.z);
  const dial = new THREE.Group(); dial.position.set(c.x, y0 + bh, c.z);
  dial.add(cyl(1.75, 0.5, std('#e9e4d2', 0.45), 0, 0.2, 0, 32), box(2.9, 0.34, 0.55, std('#2a2a2e', 0.6), 0, 0.42, 0), box(0.55, 0.34, 2.9, std('#2a2a2e', 0.6), 0, 0.42, 0), box(0.5, 0.36, 0.5, std('#d93a2b', 0.5), 1.1, 0.43, 0));   // 十字槽 + 一个红点标出指向
  const ring = cyl(2.25, 0.12, std('#174c9e', 0.5), c.x, y0 + bh + 0.02, c.z, 32);
  const mark = decal(4.4, 1.5, canvasTexture(176, 60, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#f2f4f7'; g.font = 'bold 40px ui-monospace, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('103', w / 2, h / 2 + 2); }), y0 + bh + 0.03, { transparent: true }); mark.position.x = c.x; mark.position.z = c.z + bd / 2 - 1.0;
  group.add(body, ring, dial, mark);
  for (const q of pins) flatPin(group, q, y0 + 0.2, 0.55, 0.3);
  // 实物从一头拧到另一头大约 240°
  return { group, pickable: [body, ...dial.children], update: ({ attrs }) => { dial.rotation.y = -(+(attrs.pos ?? 0.5) - 0.5) * (240 * Math.PI / 180); } };
}

/** GL5528 光敏电阻：Ø5.1 的陶瓷片，正面是一条弯来弯去的硫化镉感光带，夹在两片梳子状的电极之间，外面封一层透明树脂 */
export function buildLdr(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [dia, th] = def.mechanical.disc, r = dia / 2, y0 = top + 4.2;
  const face = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#cfc4a8'; g.beginPath(); g.arc(128, 128, 128, 0, 7); g.fill();
    g.fillStyle = '#8e939c'; g.beginPath(); g.arc(128, 128, 104, 0, 7); g.fill();                      // 电极（银色）
    g.strokeStyle = '#b23a12'; g.lineWidth = 14; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath();   // 感光带：一条蛇形线
    for (let k = 0; k < 7; k++) { const y = 52 + k * 25.5, half = Math.sqrt(Math.max(0, 100 * 100 - (y - 128) ** 2)) - 10, x0 = 128 - half, x1 = 128 + half; if (k === 0) g.moveTo(x0, y); g.lineTo(k % 2 ? x0 : x1, y); if (k < 6) g.lineTo(k % 2 ? x0 : x1, y + 25.5); }
    g.stroke();
  });
  const side = std('#ded5c0', 0.6), disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, th, 40), [side, new THREE.MeshStandardMaterial({ map: face, roughness: 0.38, envMapIntensity: 0.4 }), side]); disc.position.set(c.x, y0 + th / 2, c.z);
  const coat = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: '#fff7e6', transparent: true, opacity: 0.07, roughness: 0.05, depthWrite: false })); coat.scale.y = 0.22; coat.position.set(c.x, y0 + th, c.z);
  group.add(disc, coat);
  const dir = pins[1].clone().sub(pins[0]).setY(0).normalize();
  for (const [q, s] of [[pins[0], -1], [pins[1], 1]] as const) group.add(bentWire([c.clone().setY(y0).addScaledVector(dir, s * 1.7), c.clone().setY(y0 - 1.6).addScaledVector(dir, s * 1.7), V(q.x, y0 - 2.6, q.z), V(q.x, top - 3, q.z)], 0.22, 0.6));
  return { group, pickable: [disc] };
}

/** MF52 热敏电阻：一颗水滴形的黑色环氧小珠子，两根细引线 */
export function buildNtc(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [dia, len] = def.mechanical.bead, r = dia / 2, y0 = top + 5.5;
  const prof = [[0.001, 0], [0.5, 0.05], [0.95, 0.5], [r, 1.3], [r * 0.98, 1.9], [r * 0.72, 2.7], [r * 0.3, len - 0.2], [0.001, len]].map(([x, y]) => new THREE.Vector2(x, y));
  const bead = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), new THREE.MeshPhysicalMaterial({ color: '#18181b', roughness: 0.28, clearcoat: 0.7 })); bead.rotation.x = Math.PI; bead.position.set(c.x, y0 + len, c.z);      // 圆头朝上，尖的一头朝下收到引线上
  group.add(bead);
  const dir = pins[1].clone().sub(pins[0]).setY(0).normalize();
  for (const [q, s] of [[pins[0], -1], [pins[1], 1]] as const) group.add(bentWire([c.clone().setY(y0 + 0.6).addScaledVector(dir, s * 0.35), c.clone().setY(y0 - 1.2).addScaledVector(dir, s * 0.5), V(q.x, y0 - 2.6, q.z), V(q.x, top - 3, q.z)], 0.2, 0.7));
  return { group, pickable: [bead] };
}

/** 12mm 有源蜂鸣器：黑色圆壳 Ø12 × 9.5，顶上中间一个出声孔，旁边凸出一个 + 号；底下灌了一圈黑胶。响的时候顶上有一圈圈声波 */
export function buildBuzzer(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [dia, h] = def.mechanical.can, r = dia / 2, y0 = top + 0.3;
  const shell = std('#151517', 0.42);
  const prof = [[r - 0.5, 0], [r, 0.4], [r, h - 0.7], [r - 0.7, h], [1.15, h], [1.15, h - 1.4], [0.001, h - 1.4]].map(([x, y]) => new THREE.Vector2(x, y));
  const can = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), shell); can.position.set(c.x, y0, c.z);
  const hole = cyl(1.1, 0.05, mat.blackMatte, c.x, y0 + h - 1.38, c.z, 24), base = cyl(r - 0.8, 0.3, std('#0c0c0d', 0.9), c.x, y0 + 0.02, c.z, 32);
  const toPos = pins[0].clone().sub(c).setY(0).normalize();
  const plus = decal(2.6, 2.6, canvasTexture(64, 64, (g) => { g.clearRect(0, 0, 64, 64); g.fillStyle = '#8a8c92'; g.font = 'bold 56px ui-sans-serif, system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('+', 32, 34); }), y0 + h + 0.01, { transparent: true }); plus.position.x = c.x + toPos.x * 3.6; plus.position.z = c.z + toPos.z * 3.6;
  group.add(can, hole, base, plus);
  for (const q of pins) group.add(bar(V(q.x, y0 + 0.2, q.z), V(q.x, top - 3, q.z), 0.6, 0.6));
  const rings = [0, 1, 2].map(() => { const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.16, 8, 40), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0, depthWrite: false })); ring.rotation.x = Math.PI / 2; ring.position.set(c.x, y0 + h + 0.6, c.z); ring.userData.noShadow = true; ring.visible = false; group.add(ring); return ring; });
  return { group, pickable: [can], update: ({ on, phase }) => rings.forEach((ring, k) => { const u = (phase * 1.6 + k / 3) % 1; ring.visible = !!on; ring.scale.setScalar(0.6 + u * 2.6); ring.position.y = y0 + h + 0.6 + u * 5; (ring.material as THREE.MeshBasicMaterial).opacity = on ? 0.8 * (1 - u) : 0; }) };
}

/** SS12D00 拨动开关：冲压的钢壳 8.6 × 4.4 × 4.7，顶上开一条槽，黑色拨杆在槽里左右滑；三只脚一排，两头各有一只固定用的壳脚 */
export function buildSlide(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [bw, bh, bd] = def.mechanical.body, y0 = top + 0.3;
  const body = slab(roundRect(bw, bd, 0.25), bh, mat.steel, 0.1); body.position.set(c.x, y0, c.z);
  const slot = box(5.2, 0.06, 1.9, mat.blackMatte, c.x, y0 + bh + 0.01, c.z), baseP = box(bw - 0.5, 0.9, bd - 0.5, std('#1a1a1c', 0.6), c.x, y0 + 0.2, c.z);
  const lever = new THREE.Group(); lever.add(box(2.0, 4.0, 1.7, std('#19191c', 0.4), 0, 2.0, 0), box(2.0, 0.12, 1.7, std('#2c2c31', 0.3), 0, 4.04, 0)); for (const dx of [-0.6, 0, 0.6]) lever.add(box(0.14, 2.2, 1.74, std('#0e0e10', 0.5), dx, 2.7, 0));
  lever.position.set(c.x, y0 + bh - 0.6, c.z);
  group.add(body, slot, baseP, lever);
  for (const q of pins) flatPin(group, q, y0 + 0.3, 0.7, 0.3);
  for (const s of [-1, 1]) group.add(box(0.3, 2.4, 1.6, mat.steel, c.x + s * (bw / 2 + 0.05), y0 - 0.6, c.z));
  return { group, pickable: [body, ...lever.children], update: ({ attrs }) => { lever.position.x = c.x + (String(attrs.pos ?? 1) === '1' ? -1.5 : 1.5); } };
}

/** AM312 迷你人体感应模块：小电路板上一个金属壳的热释电探头，外面罩着乳白色的菲涅尔透镜（一格一格的小透镜拼成的半球） */
export function buildPir(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [pw, pd, pt] = def.mechanical.pcb, [dia, dh] = def.mechanical.dome, r = dia / 2, yb = top + 2.54;
  const board = box(pw, pt, pd, std('#1d3f8f', 0.5), c.x, yb + pt / 2, c.z);
  const collar = cyl(r, 2.2, std('#ecebe4', 0.5), c.x, yb + pt + 1.1, c.z, 40);
  const lens = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), new THREE.MeshPhysicalMaterial({ color: '#f4f1e8', roughness: 0.32, transmission: 0.25, thickness: 1.2, flatShading: true, clearcoat: 0.4 }));     // 低面数的球：一格一格的小透镜
  lens.scale.y = (dh - 2.2) / r; lens.position.set(c.x, yb + pt + 2.2, c.z);
  group.add(board, collar, lens);
  for (const q of pins) { group.add(box(2.44, 2.5, 2.44, mat.blackPlastic, q.x, top + 1.26, q.z), bar(V(q.x, top - 3, q.z), V(q.x, yb + pt + 0.3, q.z), 0.64, 0.64, mat.gold)); }
  return { group, pickable: [board, collar, lens] };
}

export const SHAPES: Record<string, (pins: THREE.Vector3[], def: any) => Built> = { trimpot: buildTrimpot, ldr: buildLdr, ntc: buildNtc, buzzer: buildBuzzer, slide: buildSlide, pir: buildPir };
