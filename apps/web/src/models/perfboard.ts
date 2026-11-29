// 洞洞板（万用板）：5 × 7 厘米、双面喷锡的那种，24 × 18 个孔，孔距 2.54mm。每个孔是一个独立的焊盘，孔和孔之间不相通。
// 架在四根尼龙柱上，板面和面包板一样高，元件的模型不用改。单位：毫米；中心在原点，底面在 y = 0。
import * as THREE from 'three';
import { P, box, cyl, std, canvasTexture } from './common.ts';

export const PERF = { cols: 24, rows: 'abcdefghijklmnopqr', w: 70, d: 50, t: 1.6, top: 8.5 };
/** 第几行在板上的前后位置（a 行靠近人） */
export const perfZ = (row: string) => (8.5 - PERF.rows.indexOf(row)) * P;
export const perfX = (col: number) => (col - 12.5) * P;

let face: THREE.Texture | null = null;
function faceTexture() {
  if (face) return face;
  const { w, d, cols, rows } = PERF, S = 24;
  face = canvasTexture(w * S, d * S, (g, cw, ch) => {
    g.fillStyle = '#1d6a3c'; g.fillRect(0, 0, cw, ch);
    for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(${i % 2 ? '255,255,255' : '0,30,10'},0.035)`; g.fillRect(Math.random() * cw, Math.random() * ch, 3, 3); }      // 阻焊层下面玻纤布的纹理
    const X = (x: number) => (w / 2 + x) * S, Z = (z: number) => (d / 2 + z) * S;
    for (let c = 1; c <= cols; c++) for (const r of rows) {
      const cx = X(perfX(c)), cz = Z(perfZ(r)), pad = g.createRadialGradient(cx - 0.25 * S, cz - 0.25 * S, 0.1 * S, cx, cz, 1.0 * S); pad.addColorStop(0, '#f4f5f6'); pad.addColorStop(0.7, '#c9cdd1'); pad.addColorStop(1, '#a9aeb3');
      g.fillStyle = pad; g.beginPath(); g.arc(cx, cz, 0.98 * S, 0, 7); g.fill();                                                    // 喷锡的圆焊盘
      g.fillStyle = '#0c1a11'; g.beginPath(); g.arc(cx, cz, 0.5 * S, 0, 7); g.fill();                                               // 孔
    }
    g.fillStyle = '#e8efe9'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${1.25 * S}px ui-sans-serif, system-ui, sans-serif`;
    for (let c = 1; c <= cols; c++) if (c === 1 || c % 5 === 0) for (const z of [perfZ('a') + 2.1, perfZ('r') - 2.1]) g.fillText(String(c), X(perfX(c)), Z(z));
    for (const r of rows) for (const x of [perfX(1) - 2.3, perfX(cols) + 2.3]) g.fillText(r.toUpperCase(), X(x), Z(perfZ(r)));
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { g.fillStyle = '#c9cdd1'; g.beginPath(); g.arc(X(x * (w / 2 - 2.6)), Z(z * (d / 2 - 2.6)), 1.9 * S, 0, 7); g.fill(); g.fillStyle = '#0c1a11'; g.beginPath(); g.arc(X(x * (w / 2 - 2.6)), Z(z * (d / 2 - 2.6)), 1.05 * S, 0, 7); g.fill(); }      // 四角的安装孔
  });
  return face;
}

/** 一块洞洞板，架在四根白色尼龙柱上 */
export function buildPerfboard(): THREE.Group {
  const group = new THREE.Group(), { w, d, t } = PERF, top = PERF.top + 0.04, y = top - t;
  group.add(box(w, t, d, [std('#c8b98a', 0.6), std('#c8b98a', 0.6), new THREE.MeshStandardMaterial({ map: faceTexture(), roughness: 0.42, envMapIntensity: 0.8 }), std('#1b5f37', 0.5), std('#c8b98a', 0.6), std('#c8b98a', 0.6)], 0, y + t / 2, 0));      // 侧面露出玻纤板的米黄色
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { group.add(cyl(2.6, y, std('#eceae2', 0.55), x * (w / 2 - 2.6), y / 2, z * (d / 2 - 2.6), 6)); const screw = cyl(2.3, 0.9, std('#d9dadc', 0.3, 0.85), x * (w / 2 - 2.6), top + 0.45, z * (d / 2 - 2.6), 18); group.add(screw); }
  return group;
}
