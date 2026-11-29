// 插在面包板上的小元件：LED、色环电阻、轻触按键、杜邦线插头。
// 都按「引脚插在哪几个孔」来建：传进来的是孔在世界里的坐标（y = 面包板顶面），所以每只脚都正好插在孔里。单位：毫米。
import * as THREE from 'three';
import { V, mat, std, box, cyl, rod, bar, bentWire, roundRect, slab } from './common.ts';

export type LedModel = { group: THREE.Group; dome: THREE.MeshPhysicalMaterial; light: THREE.PointLight; tint: THREE.Color; pickable: THREE.Object3D[] };

/** 5mm 直插 LED。透镜 Ø5.0，底部凸缘 Ø5.8 × 1.0（负极一侧削平），凸缘底到顶 8.6，引脚 0.5 见方、间距 2.54。
 *  里面：负极支架顶上有个反光碗，芯片贴在碗里；正极支架是个小片，一根金线从它连到芯片上。 */
export function buildLed(anode: THREE.Vector3, cathode: THREE.Vector3, color: string, standoff = 3): LedModel {
  const group = new THREE.Group(), top = anode.y, mid = anode.clone().add(cathode).multiplyScalar(0.5), tint = new THREE.Color(color);
  const toK = cathode.clone().sub(anode).setY(0).normalize();
  const lamp = new THREE.Group(); lamp.position.set(mid.x, top + standoff, mid.z); lamp.rotation.y = Math.atan2(-toK.z, toK.x); group.add(lamp);   // 灯体的 +x 指向负极
  // 有色环氧：靠半透明看见里面的支架。不过色调映射，否则红灯会被压成橙粉色
  const dome = new THREE.MeshPhysicalMaterial({ color: tint.clone().multiplyScalar(0.8), transparent: true, opacity: 0.8, roughness: 0.14, specularIntensity: 0.5, envMapIntensity: 0.3, emissive: tint, emissiveIntensity: 0, side: THREE.FrontSide, depthWrite: false });
  dome.toneMapped = false;
  // 灯体：直筒接半球，一整个回转面
  const prof: THREE.Vector2[] = [new THREE.Vector2(0.001, 0.98), new THREE.Vector2(2.5, 1.0)];
  for (let i = 0; i <= 18; i++) { const a = (i / 18) * Math.PI / 2; prof.push(new THREE.Vector2(Math.max(0.001, 2.5 * Math.cos(a)), 6.1 + 2.5 * Math.sin(a))); }
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), dome);
  // 凸缘：一圈，负极那边切掉一块（这就是认正负极的「平边」）
  const R = 2.9, cut = 2.45, a0 = Math.acos(cut / R), flange = new THREE.Shape();
  flange.absarc(0, 0, R, a0, Math.PI * 2 - a0, false); flange.closePath();
  const rim = slab(flange, 1.0, dome, 0.12);
  lamp.add(body, rim);
  // 内部支架（透过彩色环氧看得见）
  const frame = new THREE.MeshStandardMaterial({ color: '#c9ccd2', metalness: 0.9, roughness: 0.28 });
  const plate = (pts: Array<[number, number]>) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath(); const g = new THREE.ExtrudeGeometry(s, { depth: 0.4, bevelEnabled: false }); g.translate(0, 0, -0.2); return new THREE.Mesh(g, frame); };
  lamp.add(plate([[0.55, 0.9], [1.35, 0.9], [1.35, 2.9], [1.7, 3.7], [1.7, 4.75], [-0.35, 4.75], [-0.1, 3.9], [0.55, 3.1]]));   // 负极：大的那片
  lamp.add(plate([[-1.35, 0.9], [-0.75, 0.9], [-0.75, 3.7], [-0.6, 4.1], [-0.6, 4.75], [-1.65, 4.75], [-1.65, 4.0], [-1.35, 3.6]]));   // 正极：小的那片
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.4, 0.55, 24, 1, true), new THREE.MeshStandardMaterial({ color: '#e3e6ec', metalness: 0.95, roughness: 0.18, side: THREE.DoubleSide })); cup.position.set(0.55, 4.95, 0);
  const die = box(0.34, 0.2, 0.34, new THREE.MeshStandardMaterial({ color: '#e8d98a', roughness: 0.3, emissive: tint, emissiveIntensity: 0 }), 0.55, 4.82, 0);
  const bond = bentWire([V(-0.95, 4.75, 0), V(-0.75, 5.75, 0), V(0.4, 5.55, 0), V(0.52, 4.92, 0)], 0.04, 0.6, mat.gold);
  lamp.add(cup, die, bond);
  // 引脚：从灯体下面出来先直着走一段，再张开 / 收拢到孔距，插进孔里。长脚是正极（插进板里的部分看不见长短，看内部时也一样深）
  for (const [hole, side] of [[anode, -1], [cathode, 1]] as const) {
    const under = mid.clone().setY(top + standoff + 1).addScaledVector(toK, side * 1.05), knee = V(under.x, top + standoff - 0.4, under.z), foot = V(hole.x, top + standoff - 1.4, hole.z);
    group.add(bar(under, knee, 0.5, 0.5), bar(knee, foot, 0.5, 0.5), bar(foot, V(hole.x, top - 3, hole.z), 0.5, 0.5));
    group.add(box(0.62, 0.5, 0.78, mat.tin, knee.x, knee.y - 0.1, knee.z));          // 支架上的小台阶
  }
  const light = new THREE.PointLight(tint, 0, 90, 1.6); light.position.set(mid.x, top + standoff + 5.2, mid.z); group.add(light);
  return { group, dome, light, tint, pickable: [body, rim] };
}

const BAND = ['#141414', '#7a4a21', '#c9201c', '#ee7d18', '#f0d21a', '#238a36', '#2152c8', '#7c37b4', '#8b8b8b', '#f5f5f5'];

/** 1/4W 色环电阻：瓷体 Ø2.3 × 6.3，两头套着金属帽所以略鼓，引线 Ø0.55，弯成门形。四环：两位有效数字 + 倍率 + 金色（±5%） */
export function buildResistor(a: THREE.Vector3, b: THREE.Vector3, ohms: number): THREE.Group {
  const group = new THREE.Group(), top = a.y, h = top + 2.0, mid = a.clone().add(b).multiplyScalar(0.5).setY(h), dir = b.clone().sub(a).setY(0).normalize();
  const prof = [[0.001, -3.15], [0.5, -3.15], [0.85, -3.1], [1.1, -2.95], [1.19, -2.7], [1.2, -2.25], [1.14, -2.0], [0.98, -1.72], [0.95, -1.45], [0.95, 1.45], [0.98, 1.72], [1.14, 2.0], [1.2, 2.25], [1.19, 2.7], [1.1, 2.95], [0.85, 3.1], [0.5, 3.15], [0.001, 3.15]];
  const radiusAt = (y: number) => { for (let i = 1; i < prof.length; i++) if (y <= prof[i][1]) { const [r0, y0] = prof[i - 1], [r1, y1] = prof[i]; return y1 === y0 ? r1 : r0 + (r1 - r0) * (y - y0) / (y1 - y0); } return 0.95; };
  const lathe = (pts: number[][], m: THREE.Material) => new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 32), m);
  const axis = new THREE.Group(); axis.position.copy(mid); axis.quaternion.setFromUnitVectors(V(0, 1, 0), dir); group.add(axis);
  axis.add(lathe(prof, std('#d6bd8a', 0.42)));
  const exp = Math.floor(Math.log10(ohms)) - 1, digits = Math.round(ohms / 10 ** exp);
  // 色环是贴着瓷体表面的一圈漆：沿着同一条轮廓往外放一点点，跟着鼓起的地方起伏
  const band = (from: number, to: number, m: THREE.Material) => axis.add(lathe(Array.from({ length: 9 }, (_, i) => { const y = from + (to - from) * i / 8; return [radiusAt(y) + 0.018, y]; }), m));
  band(-2.55, -1.98, std(BAND[Math.floor(digits / 10)], 0.38)); band(-1.38, -0.82, std(BAND[digits % 10], 0.38)); band(-0.32, 0.24, std(BAND[Math.max(0, exp)], 0.38));
  band(2.05, 2.62, new THREE.MeshStandardMaterial({ color: '#c7a23a', metalness: 0.75, roughness: 0.32 }));
  for (const [hole, s] of [[a, -1], [b, 1]] as const) group.add(bentWire([mid.clone().addScaledVector(dir, s * 3.0), V(hole.x, h, hole.z), V(hole.x, top - 3, hole.z)], 0.275, 1.05));
  return group;
}

export type ButtonModel = { group: THREE.Group; cap: THREE.Object3D; capY: number; pickable: THREE.Object3D[] };

/** 6 × 6mm 轻触按键：黑色塑料座，上面扣着冲压的钢盖板（四角铆住），中间 Ø3.5 的按帽，总高约 5mm。
 *  四只扁脚从两个侧面出来，先横着伸出一点，再折下去，中间带一道让它卡在孔里的弯。 */
export function buildButton(pins: THREE.Vector3[]): ButtonModel {
  const group = new THREE.Group(), c = pins.reduce((a, b) => a.add(b.clone()), V(0, 0, 0)).multiplyScalar(1 / pins.length), top = pins[0].y, y0 = top + 0.35;
  const base = slab(roundRect(6, 6, 0.45), 3.2, mat.blackPlastic, 0.18); base.position.set(c.x, y0, c.z);
  const cover = roundRect(6.05, 6.05, 0.35), hole = new THREE.Path(); hole.absarc(0, 0, 2.0, 0, Math.PI * 2, true); cover.holes.push(hole);
  const plate = slab(cover, 0.3, mat.steel, 0.05); plate.position.set(c.x, y0 + 3.2, c.z);
  group.add(base, plate);
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) {                      // 四角的铆点
    group.add(cyl(0.55, 0.28, mat.blackPlastic, c.x + dx * 2.2, y0 + 3.55, c.z + dz * 2.2, 18, 0.7));
    group.add(box(0.5, 1.5, 0.12, mat.steel, c.x + dx * 2.4, y0 + 2.7, c.z + dz * 3.04));       // 盖板折下来扣住底座的小耳朵
  }
  group.add(cyl(1.98, 0.5, mat.blackPlastic, c.x, y0 + 3.25, c.z, 36));
  const cap = new THREE.Group(), capY = y0 + 3.5;      // 按帽顶离安装面 4.3mm（欧姆龙 B3F 外形图）
  cap.add(cyl(1.72, 1.35, std('#26262b', 0.34), 0, -0.05, 0, 40), cyl(1.52, 0.18, std('#2c2c32', 0.28), 0, 0.7, 0, 40, 1.72));
  cap.position.set(c.x, capY, c.z); group.add(cap);
  for (const q of pins) {
    const sz = Math.sign(q.z - c.z) || 1, y = y0 + 1.05, out = V(q.x, y, c.z + sz * 3.0), elbow = V(q.x, y - 0.1, q.z - sz * 0.12);
    group.add(bar(out, elbow, 0.72, 0.22), bar(elbow, V(q.x, top + 0.35, q.z + sz * 0.22), 0.72, 0.22), bar(V(q.x, top + 0.35, q.z + sz * 0.22), V(q.x, top - 0.7, q.z), 0.72, 0.22), bar(V(q.x, top - 0.7, q.z), V(q.x, top - 3, q.z), 0.72, 0.22));
  }
  const pickable: THREE.Object3D[] = [base, plate, ...cap.children];
  return { group, cap, capY, pickable };
}

/** 杜邦线插头：2.5 见方的黑色胶壳（这里做成 8.5 高；实物约 14，太高会把旁边的孔挡得看不见，学接线时反而看不清），侧面有个压线弹片的小窗，底下伸出 0.64 见方的插针插进孔里。
 *  返回插头和导线应该从哪一点接出来。 */
export function buildPlug(hole: THREE.Vector3, color: string): { group: THREE.Group; exit: THREE.Vector3 } {
  const group = new THREE.Group(), top = hole.y, shell = slab(roundRect(2.4, 2.4, 0.28), 8.5, mat.blackPlastic, 0.18);
  shell.position.set(hole.x, top + 1.1, hole.z); group.add(shell);
  group.add(box(1.05, 2.2, 0.06, mat.blackMatte, hole.x, top + 6.9, hole.z + 1.205), box(0.62, 1.5, 0.08, mat.tin, hole.x, top + 6.7, hole.z + 1.22));   // 小窗和里面的金属弹片
  group.add(bar(V(hole.x, top - 3, hole.z), V(hole.x, top + 1.15, hole.z), 0.64, 0.64));
  group.add(cyl(0.82, 0.8, std(color, 0.5), hole.x, top + 9.95, hole.z, 16, 0.94));        // 导线的绝缘皮从胶壳顶上出来
  return { group, exit: V(hole.x, top + 10.1, hole.z) };
}

/** 两个插头之间的导线走的曲线：从插头顶上直着出来，拱起一个弧再落下去 */
/** seed：每根线一个固定的数。杜邦线是有点硬的软线，插上以后没有两根弯得一模一样：拱起的高度、往哪边歪、哪一头更陡都略有不同。不给 seed 就是居中的标准弧线 */
export function wireCurve(a: THREE.Vector3, b: THREE.Vector3, seed?: number): THREE.Curve<THREE.Vector3> {
  const frac = (x: number) => x - Math.floor(x), r1 = seed == null ? 0.5 : frac(Math.sin(seed * 12.9898) * 43758.5453), r2 = seed == null ? 0.5 : frac(Math.sin(seed * 78.233) * 12543.21), r3 = seed == null ? 0.5 : frac(Math.sin(seed * 39.425) * 24634.63);
  const dx = b.x - a.x, dz = b.z - a.z, flat = Math.hypot(dx, dz), lift = Math.min(26, 5 + flat * 0.2) * (0.86 + 0.28 * r1), high = Math.max(a.y, b.y) + lift;
  const sway = flat > 1 ? (r2 - 0.5) * Math.min(11, flat * 0.13) : 0, nx = flat > 1 ? -dz / flat : 0, nz = flat > 1 ? dx / flat : 0, lean = 0.03 + 0.08 * r3;
  const path = new THREE.CubicBezierCurve3(a.clone(), V(a.x + dx * lean + nx * sway, high + lift * 0.22, a.z + dz * lean + nz * sway), V(b.x - dx * (0.11 - lean) + nx * sway * 0.7, high + lift * (0.1 + 0.2 * r2), b.z - dz * (0.11 - lean) + nz * sway * 0.7), b.clone());
  return path;
}

export { rod };
