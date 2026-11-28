// 元件模型共用的小工具和材质。单位：毫米。
import * as THREE from 'three';

export const P = 2.54;
export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const mat = {
  /** 镀锡引脚、金属壳 */
  tin: new THREE.MeshStandardMaterial({ color: '#cdd0d6', metalness: 0.92, roughness: 0.3 }),
  /** 钢片、电池两端 */
  steel: new THREE.MeshStandardMaterial({ color: '#b9bec7', metalness: 0.95, roughness: 0.36 }),
  gold: new THREE.MeshStandardMaterial({ color: '#d8b24a', metalness: 0.9, roughness: 0.32 }),
  solder: new THREE.MeshStandardMaterial({ color: '#d4d7dc', metalness: 0.85, roughness: 0.22 }),
  blackPlastic: new THREE.MeshStandardMaterial({ color: '#17171a', roughness: 0.48 }),
  blackMatte: new THREE.MeshStandardMaterial({ color: '#101012', roughness: 0.85 }),
};
export const std = (color: string, roughness = 0.5, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

export function box(w: number, h: number, d: number, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o; }
export function cyl(r: number, h: number, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0, seg = 24, r2 = r) { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r2, h, seg), m); o.position.set(x, y, z); return o; }

/** 从一点到另一点的圆引线 */
export function rod(from: THREE.Vector3, to: THREE.Vector3, r: number, m: THREE.Material = mat.tin, seg = 10) {
  const d = to.clone().sub(from), o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.max(d.length(), 0.001), seg), m);
  o.position.copy(from).addScaledVector(d, 0.5); o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); return o;
}
/** 从一点到另一点的扁脚 / 方脚：截面 w × t */
export function bar(from: THREE.Vector3, to: THREE.Vector3, w: number, t: number, m: THREE.Material = mat.tin) {
  const d = to.clone().sub(from), o = new THREE.Mesh(new THREE.BoxGeometry(w, Math.max(d.length(), 0.001), t), m);
  o.position.copy(from).addScaledVector(d, 0.5); o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); return o;
}
/** 经过若干拐点、每个拐角按半径 bend 弯圆的引线（实物引脚是弯出来的，不是两根圆棍接在一起） */
export function bentWire(points: THREE.Vector3[], r: number, bend: number, m: THREE.Material = mat.tin) {
  const path = new THREE.CurvePath<THREE.Vector3>(); let at = points[0].clone();
  for (let i = 1; i < points.length - 1; i++) {
    const c = points[i], inDir = c.clone().sub(points[i - 1]).normalize(), outDir = points[i + 1].clone().sub(c).normalize();
    const k = Math.min(bend, c.distanceTo(at) * 0.95, c.distanceTo(points[i + 1]) * 0.5), a = c.clone().addScaledVector(inDir, -k), b = c.clone().addScaledVector(outDir, k);
    if (a.distanceTo(at) > 0.01) path.add(new THREE.LineCurve3(at, a));
    path.add(new THREE.QuadraticBezierCurve3(a, c.clone(), b)); at = b;
  }
  path.add(new THREE.LineCurve3(at, points[points.length - 1].clone()));
  return new THREE.Mesh(new THREE.TubeGeometry(path, 96, r, 10), m);
}
/** 圆角矩形轮廓（在 x–y 平面上，中心在原点） */
export function roundRect(w: number, h: number, r: number) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/** 把一个 x–y 平面上的轮廓竖起来拉伸成厚 h 的板：底面在 y = 0，轮廓的 y 对应世界的 −z */
export function slab(shape: THREE.Shape, h: number, m: THREE.Material | THREE.Material[], bevel = 0) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: h - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 20 });
  g.rotateX(-Math.PI / 2); g.translate(0, bevel, 0);
  return new THREE.Mesh(g, m);
}
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); draw(c.getContext('2d')!, c.width, c.height);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
/** 贴在水平面上的一张印刷面（丝印、标签） */
export function decal(w: number, d: number, tex: THREE.Texture, y: number, opts: { transparent?: boolean; rough?: number } = {}) {
  const o = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex, roughness: opts.rough ?? 0.6, transparent: opts.transparent ?? false }));
  o.rotation.x = -Math.PI / 2; o.position.y = y; return o;
}

/** 贴片芯片：黑色封装（可印字）、一脚圆点、两侧或四边伸出的鸥翼脚。中心在原点、底面在 y = 0 */
export function smdChip(w: number, d: number, h: number, o: { sides?: 2 | 4; perSide?: number; pitch?: number; mark?: string } = {}): THREE.Group {
  const g = new THREE.Group(), body = slab(roundRect(w, d, 0.2), h - 0.12, std('#1b1b1f', 0.62), 0.07); body.position.y = 0.12; g.add(body);
  g.add(cyl(Math.min(w, d) * 0.07, 0.03, std('#5a5c63', 0.7), -w / 2 + Math.min(w, d) * 0.18, h + 0.005, d / 2 - Math.min(w, d) * 0.18, 12));
  if (o.mark) g.add(decal(w * 0.84, w * 0.84 * 0.3, canvasTexture(320, 96, (c) => { c.clearRect(0, 0, 320, 96); c.fillStyle = '#a9abb2'; c.font = '600 44px ui-monospace, Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(o.mark!, 160, 50); }), h + 0.012, { transparent: true }));
  const n = o.perSide ?? 0, pitch = o.pitch ?? 0.5, leg = Math.min(0.28, pitch * 0.5);
  for (let i = 0; i < n; i++) {
    const t = (i - (n - 1) / 2) * pitch;
    for (const s of [-1, 1]) { g.add(box(leg, 0.14, 0.55, mat.tin, t, 0.07, s * (d / 2 + 0.22))); if (o.sides === 4) g.add(box(0.55, 0.14, leg, mat.tin, s * (w / 2 + 0.22), 0.07, t)); }
  }
  return g;
}
