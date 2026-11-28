// 400 孔半尺寸面包板。孔是印在顶面上的「带倒角的方孔」，中间那道槽是真的凹下去的，侧面有拼接用的燕尾榫。单位：毫米。
import * as THREE from 'three';
import { P, box, std, canvasTexture } from './common.ts';

export const BB_SIZE = { w: 30 * P + 6, d: 54, h: 8.5, cols: 30 };
export const ROWZ: Record<string, number> = { a: 13.97, b: 11.43, c: 8.89, d: 6.35, e: 3.81, f: -3.81, g: -6.35, h: -8.89, i: -11.43, j: -13.97 };
export const RAILZ: Record<string, number> = { bn: 19.6, bp: 22.14, tn: -19.6, tp: -22.14 };
/** 电源轨上第 i 个孔（1–25）对着第几列：5 个一组，组和组之间空一列，从第 2 列排到第 30 列 */
export const railCol = (i: number) => i + Math.floor((i - 1) / 5) + 1;
const GROOVE = 2.9, DEPTH = 2.2;

let face: THREE.Texture | null = null;
/** 顶面的印刷和孔 */
function faceTexture() {
  if (face) return face;
  const { w, d, cols } = BB_SIZE, S = 32;
  face = canvasTexture(w * S, d * S, (g, cw, ch) => {
    g.fillStyle = '#e8e5dc'; g.fillRect(0, 0, cw, ch);
    for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${i % 2 ? '255,255,255' : '120,112,96'},0.05)`; g.fillRect(Math.random() * cw, Math.random() * ch, 2, 2); }     // 塑料表面的细颗粒
    const X = (x: number) => (w / 2 + x) * S, Z = (z: number) => (d / 2 + z) * S;
    // 一个孔：外面一圈斜着的倒角（上边和左边背光发暗，下边和右边受光发亮），中间是看得见金属夹片反光的黑洞
    const hole = (x: number, z: number) => {
      const cx = X(x), cz = Z(z), o = 0.86 * S, i = 0.5 * S;
      const quad = (pts: number[][], c: string) => { g.fillStyle = c; g.beginPath(); pts.forEach(([a, b], k) => (k ? g.lineTo(a, b) : g.moveTo(a, b))); g.closePath(); g.fill(); };
      quad([[cx - o, cz - o], [cx + o, cz - o], [cx + i, cz - i], [cx - i, cz - i]], '#bdb9ac'); quad([[cx - o, cz - o], [cx - i, cz - i], [cx - i, cz + i], [cx - o, cz + o]], '#cac6ba');
      quad([[cx + o, cz - o], [cx + o, cz + o], [cx + i, cz + i], [cx + i, cz - i]], '#e4e1d8'); quad([[cx - o, cz + o], [cx - i, cz + i], [cx + i, cz + i], [cx + o, cz + o]], '#fbfaf5');
      g.fillStyle = '#26251f'; g.fillRect(cx - i, cz - i, i * 2, i * 2);
      g.fillStyle = 'rgba(190,176,130,.55)'; g.fillRect(cx - i * 0.72, cz + i * 0.12, i * 1.44, i * 0.24);
    };
    for (let c = 1; c <= cols; c++) for (const z of Object.values(ROWZ)) hole((c - 15.5) * P, z);
    for (const z of Object.values(RAILZ)) for (let k = 1; k <= 25; k++) hole((railCol(k) - 15.5) * P, z);
    for (const [r, col] of [['bp', '#dc3b40'], ['bn', '#2f6fe0'], ['tp', '#dc3b40'], ['tn', '#2f6fe0']] as const) { const off = r === 'bp' ? 1.45 : r === 'bn' ? -1.45 : r === 'tp' ? -1.45 : 1.45; g.fillStyle = col; g.fillRect(X(-13.5 * P - 1.6), Z(RAILZ[r] + off) - 0.15 * S, (28 * P + 3.2) * S, 0.3 * S); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold ${1.8 * S}px ui-monospace, Consolas, monospace`;
    for (const [r, sign, col] of [['bp', '+', '#dc3b40'], ['bn', '−', '#2f6fe0'], ['tp', '+', '#dc3b40'], ['tn', '−', '#2f6fe0']] as const) { g.fillStyle = col; g.fillText(sign, 1.7 * S, Z(RAILZ[r])); g.fillText(sign, cw - 1.7 * S, Z(RAILZ[r])); }
    g.fillStyle = '#77736a'; g.font = `600 ${1.45 * S}px ui-sans-serif, system-ui, sans-serif`;
    for (let c = 1; c <= cols; c++) if (c === 1 || c % 5 === 0) for (const z of [-16.35, 16.35]) g.fillText(String(c), X((c - 15.5) * P), Z(z));
    for (const [r, z] of Object.entries(ROWZ)) { g.fillText(r, 1.55 * S, Z(z)); g.fillText(r, cw - 1.55 * S, Z(z)); }
  });
  return face;
}

/** 一块面包板，中心在原点、底面在 y = 0 */
export function buildBreadboard(): THREE.Group {
  const group = new THREE.Group(), { w, d, h } = BB_SIZE, side = std('#dedbd1', 0.6), tex = faceTexture();
  const top = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.58, envMapIntensity: 0.7 });
  group.add(box(w, h - DEPTH, d, side, 0, (h - DEPTH) / 2, 0));                                      // 下半截是整块
  const halfD = (d - GROOVE) / 2;
  for (const s of [-1, 1]) {
    group.add(box(w, DEPTH - 0.02, halfD, side, 0, h - DEPTH / 2 - 0.01, s * (GROOVE / 2 + halfD / 2)));   // 槽两边凸起的两条
    // 顶面：从整张印刷图里裁出这一半
    const plane = new THREE.PlaneGeometry(w, halfD), uv = plane.getAttribute('uv') as THREE.BufferAttribute;
    const zFrom = s < 0 ? -d / 2 : GROOVE / 2, zTo = s < 0 ? -GROOVE / 2 : d / 2;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) > 0.5 ? 1 - (zFrom + d / 2) / d : 1 - (zTo + d / 2) / d);
    const face2 = new THREE.Mesh(plane, top); face2.rotation.x = -Math.PI / 2; face2.position.set(0, h + 0.002, (zFrom + zTo) / 2); group.add(face2);
    // 槽壁上的倒角
    const lip = box(w, 0.5, 0.5, std('#bdb9ad', 0.7), 0, h - 0.34, s * (GROOVE / 2 + 0.02)); lip.rotation.x = Math.PI / 4; group.add(lip);
  }
  group.add(box(w - 0.4, 0.04, GROOVE - 0.5, std('#8f8b80', 0.85), 0, h - DEPTH + 0.02, 0));            // 槽底
  for (const s of [-1, 1]) group.add(box(w - 0.4, DEPTH - 0.7, 0.06, std('#aaa69a', 0.8), 0, h - DEPTH / 2 - 0.3, s * (GROOVE / 2 - 0.04)));   // 槽壁背光
  for (const dx of [-24, 0, 24]) { group.add(box(5, h * 0.55, 1.5, side, dx, h * 0.3, -d / 2 - 0.75), box(6.2, h * 0.55, 0.7, side, dx, h * 0.3, -d / 2 - 1.45), box(5.2, h * 0.58, 0.3, std('#a8a498', 0.8), dx, h * 0.3, d / 2 - 0.1)); }   // 一边是凸榫，对面是凹槽口
  for (const dz of [-14, 14]) { group.add(box(1.5, h * 0.55, 5, side, w / 2 + 0.75, h * 0.3, dz), box(0.7, h * 0.55, 6.2, side, w / 2 + 1.45, h * 0.3, dz)); }
  return group;
}
