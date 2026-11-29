// 4×4 矩阵键盘（硬键帽的那种）：平放在桌面上，后沿一排 8 位排针，杜邦线直接插上去。
// 外形 69.0 × 65.5 × 9.7mm 来自 Adafruit 3844 的产品页；键帽的大小、间距、颜色和排针的位置是照同类键盘画的。
// 坐标：原点在键盘底面正中，+z 朝着看的人。单位：毫米。
import * as THREE from 'three';
import { P, V, mat, std, box, roundRect, slab, canvasTexture } from './common.ts';

const text = (s: string, w: number, d: number, color: string, px = 54) => {
  const tex = canvasTexture(Math.max(64, Math.round(w / d * 80)), 80, (g, W, H) => { g.clearRect(0, 0, W, H); g.fillStyle = color; g.font = `bold ${px}px Arial, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, W / 2, H / 2 + 3, W - 4); });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.userData.noShadow = true; return m;
};

export function buildKeypad(def: any): { group: THREE.Group; pickable: THREE.Object3D[]; caps: Record<string, { cap: THREE.Object3D; y: number }>; pins: Record<string, THREE.Vector3> } {
  const [W, D, T] = def.mechanical.body as [number, number, number], keys = def.model.keys as string[][], H = T - 2.5;      // 机身 7.2，键帽再高出 2.5
  const group = new THREE.Group(), pickable: THREE.Object3D[] = [], caps: Record<string, { cap: THREE.Object3D; y: number }> = {}, pins: Record<string, THREE.Vector3> = {};
  const body = slab(roundRect(W, D, 3.2), H, std('#17171a', 0.6), 0.6); group.add(body); pickable.push(body);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const hole = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.08, 20), mat.blackMatte); hole.position.set(x * (W / 2 - 4), H + 0.03, z * (D / 2 - 4)); hole.userData.noShadow = true; group.add(hole); }      // 四角的安装孔
  const kz = 3.6, px = 14.4, pz = 12.2;                                                                                   // 键区整体靠前一点，后面留给排针
  const well = slab(roundRect(px * 4 + 1.5, pz * 4 + 1.2, 1.6), 0.25, std('#0c0c0e', 0.85)); well.position.set(0, H - 0.02, kz); group.add(well);
  const capMat = std('#2d2d32', 0.38), capGeo = slab(roundRect(11.4, 9.4, 1.5), 2.5, capMat, 0.45).geometry;
  keys.forEach((row, r) => row.forEach((k, c) => {
    const cap = new THREE.Group(), top = new THREE.Mesh(capGeo, capMat), label = text(k, 6.6, 6.2, '#f3f3f1'); label.position.y = 2.53; cap.add(top, label);
    cap.position.set((c - 1.5) * px, H + 0.2, kz + (r - 1.5) * pz); group.add(cap); pickable.push(top); caps[k] = { cap, y: H + 0.2 };
  }));
  // 后沿的 8 位排针：黑色塑料座 + 镀金的针。从左数前四只是行，后四只是列
  const hz = -D / 2 + 4.2, ids = [...def.model.rows, ...def.model.cols] as string[], gold = std('#d8b24a', 0.3, 0.9);
  group.add(box(ids.length * P, 2.5, 2.5, mat.blackPlastic, 0, H + 1.25, hz));
  ids.forEach((id, k) => { const x = (k - (ids.length - 1) / 2) * P; group.add(box(0.64, 6.2, 0.64, gold, x, H + 2.5 + 3.1, hz)); pins[id] = V(x, H + 2.5, hz); });
  const silk = text(ids.join(' '), ids.length * P + 1.2, 1.9, '#c9c9c4', 30); silk.position.set(0, H + 0.04, hz + 3.1); group.add(silk);
  return { group, pickable, caps, pins };
}
