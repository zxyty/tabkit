// 第二批插在面包板上的小元件：电位器、光敏电阻、热敏电阻、有源蜂鸣器、拨动开关、人体感应模块。
// 传进来的是每只脚所在的孔的坐标（按元件定义里 pins 的顺序）。有的元件会动（旋钮、拨杆、声波），返回一个 update。单位：毫米。
// 尺寸出处见各自 parts/<id>/part.json 的 mechanical.note 和 sources。
import * as THREE from 'three';
import { V, mat, std, box, cyl, bar, rod, bentWire, roundRect, slab, canvasTexture, decal } from './common.ts';
import { buildServo, buildHcsr04, buildDht11 } from './parts3.ts';
import { buildGardenSensor, buildGardenPump } from './garden.ts';

export type Live = { attrs: Record<string, any>; on?: boolean; /** 电路通着电没有（不传当作通着） */ powered?: boolean; phase: number; /** RGB 灯三个通道的亮度 0–1，和已经烧坏的通道 */ glow?: { r: number; g: number; b: number }; dead?: string[]; /** 电机的转速（弧度每秒，带方向） */ speed?: number; /** 舵机摇臂的角度 0–180 */ angle?: number };
export type Built = { group: THREE.Group; pickable: THREE.Object3D[]; update?: (live: Live) => void; /** 不插面包板、直接接导线的脚（螺丝端子）在哪：脚的名字 → 进线口的位置 */ terminals?: Record<string, THREE.Vector3> };
const center = (pins: THREE.Vector3[]) => pins.reduce((a, b) => a.add(b.clone()), V(0, 0, 0)).multiplyScalar(1 / pins.length);
const flatPin = (group: THREE.Group, q: THREE.Vector3, fromY: number, w = 0.6, t = 0.3) => group.add(bar(V(q.x, fromY, q.z), V(q.x, q.y - 3, q.z), w, t));
/** 立着的一小块印刷面（侧面的型号） */
function sideText(text: string, color: string, h: number, px = 56) {
  const w = [...text].length * 0.6, tex = canvasTexture(Math.ceil(w * px) + 10, px + 12, (g, W, H) => { g.clearRect(0, 0, W, H); g.fillStyle = color; g.font = `bold ${px}px ui-monospace, Consolas, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, W / 2, H / 2 + 2); });
  const o = new THREE.Mesh(new THREE.PlaneGeometry(h * (w * px + 10) / (px + 12), h), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, depthWrite: false })); o.userData.noShadow = true; return o;
}

/** 3362 方形单圈微调电位器的本体（底面中心在原点）：蓝色塑料壳，顶上一个象牙色的调节盘，盘上一道十字槽和一个箭头；正面印着阻值代码 */
export function trimpotBody(bw = 6.6, bh = 4.88, bd = 6.99, code = '103'): { group: THREE.Group; dial: THREE.Group; body: THREE.Mesh } {
  const group = new THREE.Group(), blue = std('#1f63c9', 0.4), ivory = std('#ece6d2', 0.42), dark = std('#3a3a40', 0.7);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) group.add(box(1.0, 0.4, 1.0, std('#1a54ab', 0.5), sx * (bw / 2 - 0.7), 0.2, sz * (bd / 2 - 0.7)));        // 四角的垫脚：把壳体抬离板面
  const body = slab(roundRect(bw, bd, 0.45), bh - 0.4, blue, 0.22); body.position.y = 0.4; group.add(body);
  const top = bh, rr = Math.min(bw, bd) * 0.36;
  const well = new THREE.Mesh(new THREE.RingGeometry(rr, rr + 0.22, 48), std('#164a9b', 0.55)); well.rotation.x = -Math.PI / 2; well.position.y = top + 0.012; group.add(well);       // 调节盘周围的一圈凹槽
  const dial = new THREE.Group(); dial.position.y = top;
  const disc = new THREE.Mesh(new THREE.LatheGeometry([[0.001, 0], [rr - 0.02, 0], [rr - 0.02, 0.34], [rr - 0.2, 0.5], [0.001, 0.5]].map(([x, y]) => new THREE.Vector2(x, y)), 48), ivory);
  const slotL = rr * 1.5, slotW = rr * 0.24;
  dial.add(disc, box(slotL, 0.2, slotW, dark, 0, 0.42, 0), box(slotW, 0.2, slotL, dark, 0, 0.42, 0));
  const arrow = new THREE.Shape(); arrow.moveTo(0, slotW * 0.9); arrow.lineTo(slotW * 1.5, 0); arrow.lineTo(0, -slotW * 0.9); arrow.closePath();                 // 十字槽一头的箭头：指着滑片现在的位置
  const tip = new THREE.Mesh(new THREE.ShapeGeometry(arrow), dark); tip.rotation.x = -Math.PI / 2; tip.position.set(slotL / 2 - 0.02, 0.515, 0); dial.add(tip);
  for (let k = 0; k < 11; k++) { const a = Math.PI * (0.62 + k * 0.176), tooth = box(0.5, 0.34, 0.3, ivory, Math.cos(a) * (rr + 0.2), 0.17, -Math.sin(a) * (rr + 0.2)); tooth.rotation.y = a; dial.add(tooth); }     // 调节盘外缘的一圈齿
  for (const sx of [-1, 1]) for (const k of [-1, 0, 1]) group.add(box(0.22, bh - 1.0, 0.9, blue, sx * (bw / 2 + 0.06), 0.5 + (bh - 1.0) / 2, k * 1.9));                      // 两个侧面的竖筋
  group.add(dial);
  const mark = sideText(code, '#f2f4f7', 1.5); mark.position.set(0, 0.4 + (bh - 0.4) * 0.5, bd / 2 + 0.012); group.add(mark);
  for (const [n, sx] of [['1', -1], ['3', 1]] as const) { const t = sideText(n, '#cfd9ee', 0.9); t.rotation.x = -Math.PI / 2; t.position.set(sx * (bw / 2 - 0.75), top + 0.014, bd / 2 - 0.8); group.add(t); }
  return { group, dial, body };
}
export function buildTrimpot(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [bw, bh, bd] = def.mechanical.body, pot = trimpotBody(bw, bh, bd);
  pot.group.position.set(c.x, top + 0.05, pins[0].z); group.add(pot.group);                    // 1、3 脚那一排就是壳体的中线，2 脚偏在一侧
  for (const q of pins) group.add(rod(V(q.x, top + 0.8, q.z), V(q.x, top - 3, q.z), (def.mechanical.pin_dia ?? 0.46) / 2));
  // 实物从一头拧到另一头的角度写在 mechanical.turn_deg
  const turn = (def.mechanical.turn_deg ?? 240) * Math.PI / 180;
  return { group, pickable: [pot.body, ...pot.dial.children], update: ({ attrs }) => { pot.dial.rotation.y = -(+(attrs.pos ?? 0.5) - 0.5) * turn + Math.PI / 2; } };
}

/** 光敏电阻的头（底面中心在原点，面朝上）：陶瓷圆片，正面一条蛇形的感光带夹在两片梳子状的电极之间，外面封一层透明树脂。track = false 就是素面的圆片 */
export function ldrHead(r: number, th: number, track = true, color = '#ded5c0', flat = 0): THREE.Group {
  const g = new THREE.Group(), side = std(color, 0.6);
  const face = track ? new THREE.MeshStandardMaterial({ map: canvasTexture(256, 256, (c) => {
    c.fillStyle = '#cfc4a8'; c.beginPath(); c.arc(128, 128, 128, 0, 7); c.fill();
    c.fillStyle = '#8e939c'; c.beginPath(); c.arc(128, 128, 104, 0, 7); c.fill();                      // 电极（银色）
    c.strokeStyle = '#b23a12'; c.lineWidth = 14; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath();   // 感光带：一条蛇形线
    for (let k = 0; k < 7; k++) { const y = 52 + k * 25.5, half = Math.sqrt(Math.max(0, 100 * 100 - (y - 128) ** 2)) - 10, x0 = 128 - half, x1 = 128 + half; if (k === 0) c.moveTo(x0, y); c.lineTo(k % 2 ? x0 : x1, y); if (k < 6) c.lineTo(k % 2 ? x0 : x1, y + 25.5); }
    c.stroke();
  }), roughness: 0.38, envMapIntensity: 0.4 }) : std(color, 0.5);
  const round = new THREE.CylinderGeometry(r, r, th, 64);
  if (flat) { const pos = round.attributes.position; for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.max(-flat / 2, Math.min(flat / 2, pos.getZ(i)))); round.computeVertexNormals(); }
  const disc = new THREE.Mesh(round, [side, face, side]); disc.position.y = th / 2; g.add(disc);
  if (track) { const coat = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: '#fff7e6', transparent: true, opacity: 0.07, roughness: 0.05, depthWrite: false })); coat.scale.y = 0.22; coat.position.y = th; g.add(coat); }
  return g;
}
export function buildLdr(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [dia, th] = def.mechanical.disc, y0 = top + 4.2, head = ldrHead(dia / 2, th, true, '#ded5c0', def.mechanical.flat ?? 0);
  const across = pins[1].clone().sub(pins[0]); head.rotation.y = -Math.atan2(across.z, across.x);     // 削平的两边和两只脚的连线平行
  head.position.set(c.x, y0, c.z); group.add(head);
  const dir = pins[1].clone().sub(pins[0]).setY(0).normalize(), s = (def.mechanical.lead_spacing ?? 3.4) / 2, lr = (def.mechanical.lead_dia ?? 0.45) / 2;
  for (const [q, k] of [[pins[0], -1], [pins[1], 1]] as const) group.add(bentWire([c.clone().setY(y0).addScaledVector(dir, k * s), c.clone().setY(y0 - 1.6).addScaledVector(dir, k * s), V(q.x, y0 - 2.6, q.z), V(q.x, top - 3, q.z)], lr, 0.6));
  return { group, pickable: [head.children[0]] };
}

/** MF52 热敏电阻：一颗压扁的水滴形黑色环氧小珠子，环氧顺着两根引线往下流了一小段 */
export function buildNtc(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [dia, len, thick] = def.mechanical.bead, r = dia / 2, y0 = top + 5.2, lr = (def.mechanical.lead_dia ?? 0.5) / 2;
  const prof = [[0.001, 0], [r * 0.4, 0.03 * len], [r * 0.78, 0.13 * len], [r, 0.34 * len], [r * 0.98, 0.5 * len], [r * 0.74, 0.72 * len], [r * 0.36, 0.92 * len], [0.001, len]].map(([x, y]) => new THREE.Vector2(x, y));
  const epoxy = new THREE.MeshPhysicalMaterial({ color: '#18181b', roughness: 0.3, clearcoat: 0.65 });
  const bead = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), epoxy); bead.rotation.x = Math.PI; bead.scale.z = (thick ?? dia * 0.8) / dia; bead.position.set(c.x, y0 + len, c.z);      // 圆头朝上，尖的一头朝下收到引线上
  group.add(bead);
  const dir = pins[1].clone().sub(pins[0]).setY(0).normalize(), s = (def.mechanical.lead_spacing ?? 2.5) / 2;
  for (const [q, k] of [[pins[0], -1], [pins[1], 1]] as const) {
    const a = c.clone().setY(y0 + len * 0.3).addScaledVector(dir, k * s * 0.5), b = c.clone().setY(y0 - 1.4).addScaledVector(dir, k * s);
    group.add(bentWire([a, c.clone().setY(y0 - 0.2).addScaledVector(dir, k * s * 0.8), b, V(q.x, y0 - 2.8, q.z), V(q.x, top - 3, q.z)], lr, 0.7));
    const sleeve = rod(c.clone().setY(y0 + 0.5).addScaledVector(dir, k * s * 0.55), c.clone().setY(y0 - 0.5).addScaledVector(dir, k * s * 0.85), lr + 0.16, epoxy, 12); group.add(sleeve);   // 顺着引线流下来的那截环氧
  }
  return { group, pickable: [bead] };
}

/** 12mm 有源蜂鸣器：黑色 PBT 圆壳，顶上中间一个出声孔，孔边一圈凸台，正极那边凸出一个 + 号；底下灌满黑胶，两根圆针。响的时候顶上有一圈圈声波 */
export function buildBuzzer(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [dia, h] = def.mechanical.can, r = dia / 2, y0 = top + (def.mechanical.standoff ?? 0.5), hr = (def.mechanical.hole_dia ?? 2.5) / 2, pr = (def.mechanical.pin_dia ?? 0.6) / 2;
  const shell = std('#151517', 0.4);
  const prof = [[r - 0.45, 0], [r, 0.4], [r, h - 0.55], [r - 0.55, h], [hr + 1.25, h], [hr + 1.05, h + 0.18], [hr + 0.25, h + 0.18], [hr, h], [hr, h - 1.5], [0.001, h - 1.5]].map(([x, y]) => new THREE.Vector2(x, y));
  const can = new THREE.Mesh(new THREE.LatheGeometry(prof, 64), shell); can.position.set(c.x, y0, c.z);
  const hole = cyl(hr - 0.02, 0.05, mat.blackMatte, c.x, y0 + h - 1.48, c.z, 24), potting = cyl(r - 0.75, 0.3, new THREE.MeshPhysicalMaterial({ color: '#0b0b0c', roughness: 0.25, clearcoat: 0.5 }), c.x, y0 - 0.02, c.z, 40);
  const seam = new THREE.Mesh(new THREE.TorusGeometry(r + 0.005, 0.035, 6, 64), std('#0e0e10', 0.6)); seam.rotation.x = Math.PI / 2; seam.position.set(c.x, y0 + 1.5, c.z);     // 壳身和底盖之间的合模线
  const toPos = pins[0].clone().sub(c).setY(0).normalize(), raised = std('#1d1d20', 0.35);
  const plus = new THREE.Group(); plus.add(box(1.7, 0.14, 0.42, raised, 0, 0, 0), box(0.42, 0.14, 1.7, raised, 0, 0, 0)); plus.position.set(c.x + toPos.x * (r - 2.1), y0 + h + 0.06, c.z + toPos.z * (r - 2.1));
  group.add(can, hole, potting, seam, plus);
  for (const q of pins) group.add(rod(V(q.x, y0 + 0.3, q.z), V(q.x, top - 3, q.z), pr), cyl(pr + 0.25, 0.5, shell, q.x, top + (y0 - top) / 2, q.z, 12));                        // 针脚根部的小凸台，把壳体垫离板面
  const rings = [0, 1, 2].map(() => { const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.16, 8, 40), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0, depthWrite: false })); ring.rotation.x = Math.PI / 2; ring.position.set(c.x, y0 + h + 0.6, c.z); ring.userData.noShadow = true; ring.visible = false; group.add(ring); return ring; });
  return { group, pickable: [can], update: ({ on, phase }) => rings.forEach((ring, k) => { const u = (phase * 1.6 + k / 3) % 1; ring.visible = !!on; ring.scale.setScalar(0.6 + u * 2.6); ring.position.y = y0 + h + 0.6 + u * 5; (ring.material as THREE.MeshBasicMaterial).opacity = on ? 0.8 * (1 - u) : 0; }) };
}

/** 小拨动开关：一个冲压折弯的钢壳扣在黑色塑料底座上，壳顶开一个长方窗，黑色拨柄从窗里伸出来左右滑；壳的两个长边各有两个折到底座下面的卡爪。三只扁脚一排 */
export function buildSlide(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [bw, bh, bd] = def.mechanical.body, [lw, lh, ld] = def.mechanical.lever ?? [2, 4, 1.7], travel = def.mechanical.travel ?? 2, y0 = top + 0.15, t = 0.3;
  const steel = new THREE.MeshStandardMaterial({ color: '#c3c7ce', metalness: 0.95, roughness: 0.28 }), plastic = std('#16161a', 0.5);
  const base = box(bw - 2 * t, bh - t, bd - 2 * t, std('#4a2c1c', 0.7), c.x, y0 + (bh - t) / 2, c.z);          // 酚醛板基座：深棕色
  const winW = travel + lw + 0.5, winD = ld + 0.4;
  const topPlate = new THREE.Shape(); topPlate.moveTo(-bw / 2, -bd / 2); topPlate.lineTo(bw / 2, -bd / 2); topPlate.lineTo(bw / 2, bd / 2); topPlate.lineTo(-bw / 2, bd / 2); topPlate.closePath();
  const win = new THREE.Path(); win.moveTo(-winW / 2, -winD / 2); win.lineTo(-winW / 2, winD / 2); win.lineTo(winW / 2, winD / 2); win.lineTo(winW / 2, -winD / 2); win.closePath(); topPlate.holes.push(win);
  const lid = slab(topPlate, t, steel, 0); lid.position.set(c.x, y0 + bh - t, c.z);
  const shell: THREE.Object3D[] = [lid];
  for (const s of [-1, 1]) {
    shell.push(box(bw, bh - t - 0.5, t, steel, c.x, y0 + 0.5 + (bh - t - 0.5) / 2, c.z + s * (bd / 2 - t / 2)));                                  // 两个长边的侧板
    shell.push(box(t, bh - t - 1.2, bd - 1.2, steel, c.x + s * (bw / 2 - t / 2), y0 + 1.2 + (bh - t - 1.2) / 2, c.z));                              // 两头的端板（短一截，露出底座）
    for (const k of [-1, 1]) shell.push(box(1.3, 0.55, t + 0.02, steel, c.x + k * (bw / 2 - 1.6), y0 + 0.25, c.z + s * (bd / 2 - t / 2)));        // 卡爪
  }
  const well = box(winW - 0.05, 0.05, winD - 0.05, mat.blackMatte, c.x, y0 + bh - t - 0.3, c.z);
  const lever = new THREE.Group(), stem = slab(roundRect(lw, ld, 0.18), lh + 0.5, plastic, 0.12); stem.position.y = -0.5; lever.add(stem);
  lever.position.set(c.x, y0 + bh - t, c.z);
  group.add(base, well, lever, ...shell);
  for (const q of pins) flatPin(group, q, y0 + 0.3, def.mechanical.pin?.[0] ?? 0.7, def.mechanical.pin?.[1] ?? 0.3);
  return { group, pickable: [lid, base, stem, ...shell.slice(1)], update: ({ attrs }) => { lever.position.x = c.x + (String(attrs.pos ?? 1) === '1' ? -travel / 2 : travel / 2); } };
}

/** 菲涅尔透镜罩（底面中心在原点）：乳白色半透明的圆顶，表面一格一格的小透镜分成几圈错开排列，底下一圈直筒和一道卡边 */
export function fresnelDome(r: number, h: number): THREE.Group {
  const g = new THREE.Group(), skirt = Math.min(h * 0.32, 2.4), dome = h - skirt;
  const rows = [10, 10, 7, 4], rowV = [0, 0.3, 0.56, 0.8, 0.93];              // 从底往上每圈几格、每圈占的高度（按纬度方向 0–1）
  const draw = (c: CanvasRenderingContext2D, W: number, H: number, line: string, bg: string, lw: number) => {
    c.fillStyle = bg; c.fillRect(0, 0, W, H); c.strokeStyle = line; c.lineWidth = lw;
    rows.forEach((n, k) => { const y0 = H * (1 - rowV[k]), y1 = H * (1 - rowV[k + 1]); c.beginPath(); c.moveTo(0, y1); c.lineTo(W, y1); c.stroke(); for (let i = 0; i < n; i++) { const x = ((i + (k % 2) * 0.5) / n) * W; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); } });
  };
  const bump = canvasTexture(1024, 512, (c, W, H) => { draw(c, W, H, '#000000', '#ffffff', 9); c.filter = 'blur(2px)'; c.drawImage(c.canvas, 0, 0); });
  const map = canvasTexture(1024, 512, (c, W, H) => draw(c, W, H, 'rgba(120,118,108,.55)', '#f6f3ea', 5));
  bump.colorSpace = THREE.NoColorSpace;
  const lensM = new THREE.MeshPhysicalMaterial({ map, bumpMap: bump, bumpScale: 1.6, color: '#ffffff', roughness: 0.3, transmission: 0.18, thickness: 1, clearcoat: 0.35, clearcoatRoughness: 0.3 });
  const lens = new THREE.Mesh(new THREE.SphereGeometry(r, 64, 28, 0, Math.PI * 2, 0, Math.PI / 2), lensM); lens.scale.y = dome / r; lens.position.y = skirt; g.add(lens);
  const white = std('#f1eee5', 0.45);
  g.add(cyl(r, skirt, white, 0, skirt / 2, 0, 56), cyl(r + 0.45, 0.5, white, 0, 0.25, 0, 56));
  return g;
}
/** AM312 迷你人体感应模块：小圆角电路板朝上顶着一个乳白色的菲涅尔透镜罩，罩子底下是金属壳的热释电探头；排针从板子背面伸下来 */
export function buildPir(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [pw, pd, pt] = def.mechanical.pcb, [dia, dh] = def.mechanical.dome, yb = top + 2.54, off = def.mechanical.dome_offset ?? 0, zc = c.z + off;
  const mask = def.mechanical.pcb_color ?? '#1d3f8f';
  const face = canvasTexture(pw * 40, pd * 40, (g, W, H) => { g.fillStyle = mask; g.fillRect(0, 0, W, H); g.fillStyle = '#d9b650'; for (const q of pins) { g.beginPath(); g.arc(W / 2 + (q.x - c.x) * 40, H / 2 - off * 40, 0.95 * 40, 0, 7); g.fill(); } });
  const board = slab(roundRect(pw, pd, Math.min(1.2, pw / 8)), pt, std('#' + new THREE.Color(mask).multiplyScalar(0.72).getHexString(), 0.6), 0); board.position.set(c.x, yb, zc);
  const topFace = decal(pw - 0.5, pd - 0.5, face, yb + pt + 0.01, { rough: 0.45 }); topFace.position.x = c.x; topFace.position.z = zc;
  const lens = fresnelDome(dia / 2, dh); lens.position.set(c.x, yb + pt, zc);
  group.add(board, topFace, lens);
  for (const q of pins) { group.add(box(2.44, 2.5, 2.44, mat.blackPlastic, q.x, top + 1.26, q.z), bar(V(q.x, top - 3, q.z), V(q.x, yb + pt * 0.5, q.z), 0.64, 0.64, mat.gold)); }
  return { group, pickable: [board, ...lens.children] };
}

/** 铝电解电容：铝壳外面套一层深色的塑料皮，负极那一侧印着一条浅色带子和「−」；顶上的铝面压着十字形的防爆纹；底下是黑色橡胶塞 */
export function buildEcap(pins: THREE.Vector3[], def: any, attrs: Record<string, any> = {}): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, v = def.variants.value[attrs.value ?? def.variants.default.value], r = v.dia / 2, h = v.h, y0 = top + 1.6;
  const neg = pins[1].x >= pins[0].x ? 1 : -1;
  const skin = canvasTexture(1024, 256, (g, W, H) => {
    g.fillStyle = '#1b2a4d'; g.fillRect(0, 0, W, H); g.fillStyle = '#c9ced8'; g.fillRect(W * 0.43, 0, W * 0.14, H);                       // 负极这一侧的浅色带
    g.fillStyle = '#1b2a4d'; for (let k = 0; k < 4; k++) g.fillRect(W * 0.5 - 16, H * (0.14 + k * 0.22), 32, 9);                           // 带子上一串「−」
    g.fillStyle = '#e8ecf3'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const u of [0.25, 0.75]) { g.font = 'bold 62px ui-sans-serif, system-ui, sans-serif'; g.fillText(v.mark, W * u, H * 0.4); g.font = '40px ui-sans-serif, system-ui, sans-serif'; g.fillText(`${def.ratings.v_max.value}V  105°C`, W * u, H * 0.72); }
  });
  const sleeve = new THREE.MeshStandardMaterial({ map: skin, roughness: 0.38 }), alu = new THREE.MeshStandardMaterial({ color: '#c9ccd2', metalness: 0.9, roughness: 0.35 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h - 0.9, 48, 1, true), sleeve); body.position.set(c.x, y0 + (h - 0.9) / 2 + 0.3, c.z); body.rotation.y = neg > 0 ? -Math.PI / 2 : Math.PI / 2;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(r - 0.28, 0.3, 10, 48), std('#1b2a4d', 0.38)); lip.rotation.x = Math.PI / 2; lip.position.set(c.x, y0 + h - 0.62, c.z);       // 塑料皮在顶上卷进去的那一圈
  const groove = new THREE.Mesh(new THREE.TorusGeometry(r - 0.02, 0.22, 8, 48), std('#162241', 0.45)); groove.rotation.x = Math.PI / 2; groove.position.set(c.x, y0 + 1.3, c.z); groove.scale.z = 0.5;   // 靠下的一道滚槽
  group.add(body, lip, groove, cyl(r - 0.3, 0.3, alu, c.x, y0 + h - 0.5, c.z, 40), cyl(r - 0.25, 0.9, std('#141416', 0.8), c.x, y0 + 0.2, c.z, 40));
  for (const a of [0, Math.PI / 2]) { const cut = box((r - 0.7) * 2, 0.05, 0.16, std('#8f939b', 0.5, 0.6), c.x, y0 + h - 0.33, c.z); cut.rotation.y = a + Math.PI / 4; group.add(cut); }
  const s = Math.min(r - 0.9, v.pitch / 2);
  for (const [q, k] of [[pins[0], -neg], [pins[1], neg]] as const) { const ax = c.x + k * s; group.add(Math.abs(ax - q.x) < 0.1 ? rod(V(ax, y0, c.z), V(q.x, top - 3, q.z), 0.25) : bentWire([V(ax, y0, c.z), V(ax, y0 - 0.5, c.z), V(q.x, top + 0.5, q.z), V(q.x, top - 3, q.z)], 0.25, 0.5)); }
  return { group, pickable: [body] };
}
/** 130 小马达：两侧削平的铁壳，后面是白色塑料端盖和两片接线铜片，前面伸出一根 2mm 的轴，轴上套了一个三叶小风扇（为了看得出它在转）。躺在引脚后面，轴朝前 */
export function buildMotor(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, [mw, mh, ml] = def.mechanical.can, yc = top + mh / 2 + 0.3, z1 = c.z - 4.5, z0 = z1 - ml;
  const steel = new THREE.MeshStandardMaterial({ color: '#b9bdc6', metalness: 0.92, roughness: 0.3 });
  const sh = new THREE.Shape(), R = mw / 2, a = Math.acos((mh / 2) / R); sh.absarc(0, 0, R, -Math.PI / 2 + a, Math.PI / 2 - a, false); sh.absarc(0, 0, R, Math.PI / 2 + a, Math.PI * 1.5 - a, false); sh.closePath();   // 圆柱上下各削掉一片
  const can = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: ml - 1, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 0.5, bevelOffset: -0.5, bevelSegments: 2, curveSegments: 32 }), steel); can.position.set(c.x, yc, z0 + 0.5);
  const cap = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 3.2, bevelEnabled: false, curveSegments: 32 }), std('#e9e7df', 0.5)); cap.scale.set(0.97, 0.97, 1); cap.position.set(c.x, yc, z0 - 3.0);
  const nose = cyl(3.1, 1.6, steel, c.x, yc, z1 + 0.5, 28); nose.rotation.x = Math.PI / 2;
  for (const s of [-1, 1]) group.add(box(4.2, 2.2, 0.5, steel, c.x + s * R * 0.42, yc + mh / 2 - 0.05, z0 + ml * 0.5).rotateX(Math.PI / 2), box(0.4, 3.2, 2.4, mat.gold, c.x + s * 5.2, yc, z0 - 4.2));     // 壳上的散热窗、端盖上的接线铜片
  group.add(can, cap, nose);
  const rotor = new THREE.Group(); rotor.position.set(c.x, yc, z1 + 1.2);
  const shaft = cyl(1.0, 9, mat.steel, 0, 0, 3.2, 16); shaft.rotation.x = Math.PI / 2; rotor.add(shaft);
  const hub = cyl(2.6, 3.2, std('#f2b632', 0.45), 0, 0, 6.6, 24); hub.rotation.x = Math.PI / 2; rotor.add(hub);
  const blade = new THREE.Shape(); blade.moveTo(2.2, -1.5); blade.quadraticCurveTo(8.5, -3.6, 12.5, -1.0); blade.quadraticCurveTo(13.2, 1.4, 11.2, 2.8); blade.quadraticCurveTo(6.5, 2.2, 2.2, 1.5); blade.closePath();
  for (let k = 0; k < 3; k++) { const arm = new THREE.Group(); arm.rotation.z = (k / 3) * Math.PI * 2; const bl = new THREE.Mesh(new THREE.ExtrudeGeometry(blade, { depth: 0.6, bevelEnabled: false, curveSegments: 10 }), std('#f2b632', 0.45)); bl.rotation.x = -0.45; bl.position.z = 6.3; bl.scale.set(0.56, 0.62, 1); arm.add(bl); rotor.add(arm); }
  group.add(rotor);
  for (const [q, col, sx] of [[pins[0], '#d92b2b', -1], [pins[1], '#151517', 1]] as const) { const from = V(c.x + sx * 5.2, yc - 1.2, z0 - 4.6), curve = new THREE.CatmullRomCurve3([from, V(from.x + sx * 7, top + 2.5, from.z + 2), V(c.x + sx * (R + 5), top + 3.2, c.z - 6), V(q.x + sx * 2.5, top + 6, q.z - 1.5), V(q.x, top + 3.4, q.z)], false, 'catmullrom', 0.5);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.6, 10), std(col, 0.46)), rod(V(q.x, top + 3.5, q.z), V(q.x, top - 3, q.z), 0.3, mat.solder)); }
  let angle = 0, last = 0;
  // 真的每秒转两百圈，画出来只是一团影子；这里按比例放慢到看得清方向和快慢
  return { group, pickable: [can, cap], update: ({ speed, phase }) => { const dt = Math.max(0, Math.min(0.1, phase - last)); last = phase; angle += dt * Math.sign(speed ?? 0) * Math.min(34, Math.abs(speed ?? 0) / 36); rotor.rotation.z = -angle; } };
}

/** 共阴 RGB 灯：5mm 的雾面透镜里并排三颗芯片（红、绿、蓝），四只脚，最长的那只是公共负极。三个通道的光在雾面透镜里混成一种颜色 */
export function buildRgb(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), c = center(pins), top = pins[0].y, y0 = top + 4.0;
  const lensM = new THREE.MeshPhysicalMaterial({ color: '#e9ecef', roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.5, transparent: true, opacity: 0.97, emissive: '#000000', emissiveIntensity: 0 });
  const prof = [[0.001, 0], [2.95, 0], [2.95, 1.0], [2.5, 1.0], [2.5, 6.1], [2.3, 7.2], [1.7, 8.1], [0.9, 8.55], [0.001, 8.7]].map(([x, y]) => new THREE.Vector2(x, y));
  const lens = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), lensM); lens.position.set(c.x, y0, c.z); group.add(lens);
  const flat = box(0.5, 1.02, 2.2, lensM, c.x + (pins[0].x < pins[pins.length - 1].x ? -1 : 1) * 2.75, y0 + 0.5, c.z); group.add(flat);        // 凸缘上削平的那一边：靠着红色那只脚
  const kIndex = def.pins.findIndex((p: any) => p.id === def.model.k), order = pins.map((q, k) => ({ q, k })).sort((a, b) => a.q.x - b.q.x), n = order.length;
  order.forEach(({ q, k }, i) => { const x = c.x + (i - (n - 1) / 2) * 1.27;                                                                     // 透镜底下四只脚间距 1.27，往下张开插进相邻的四个孔
    group.add(bentWire([V(x, y0 + 0.2, c.z), V(x, y0 - 1.2, c.z), V(q.x, top + 1.4, q.z), V(q.x, top - 3, q.z)], 0.25, 0.8), box(0.5, k === kIndex ? 2.6 : 1.8, 0.5, mat.tin, x, y0 + (k === kIndex ? 1.5 : 1.1), c.z)); });
  const light = new THREE.PointLight('#ffffff', 0, 60, 2); light.position.set(c.x, y0 + 5, c.z); group.add(light);
  const mix = new THREE.Color();
  return { group, pickable: [lens], update: ({ glow, dead }) => {
    const g = glow ?? { r: 0, g: 0, b: 0 }, level = Math.max(g.r, g.g, g.b); mix.setRGB(Math.min(1, g.r), Math.min(1, g.g * 0.95), Math.min(1, g.b));
    lensM.emissive.copy(mix); lensM.emissiveIntensity = level > 0.02 ? 0.9 + level * 0.9 : 0; lensM.color.set(dead?.length === 3 ? '#4a3a32' : '#e9ecef').lerp(mix, Math.min(0.75, level)); light.color.copy(level > 0.02 ? mix : new THREE.Color('#ffffff')); light.intensity = level * 700;
  } };
}

export const SHAPES: Record<string, (pins: THREE.Vector3[], def: any, attrs?: Record<string, any>) => Built> = { gardensensor: buildGardenSensor, gardenpump: buildGardenPump, rgb: buildRgb, ecap: buildEcap, motor: buildMotor, servo: buildServo, hcsr04: buildHcsr04, dht11: buildDht11, trimpot: buildTrimpot, ldr: buildLdr, ntc: buildNtc, buzzer: buildBuzzer, slide: buildSlide, pir: buildPir };
