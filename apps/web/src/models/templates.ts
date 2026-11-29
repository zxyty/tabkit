// 自做元件的外形模板：手工做好的几种常见外形，说明书里挑一种、填尺寸颜色。数据的校验在 packages/parts-sdk/src/templates.ts。
// 坐标：cx 是这排引脚的正中间，cz 是引脚所在的那一行，top 是面包板顶面；+z 朝着看的人。单位：毫米。
import * as THREE from 'three';
import { P, V, mat, std, box, cyl, bar, rod, bentWire, roundRect, slab, canvasTexture, decal, smdChip } from './common.ts';
import { header, smd } from './modules.ts';
import { trimpotBody, ldrHead, fresnelDome, type Built, type Live } from './parts2.ts';
import { lookup } from '../../../../packages/board/src/index.ts';

type Ctx = { cx: number; cz: number; top: number; pins: THREE.Vector3[]; def: any };
type Lit = { m: THREE.MeshStandardMaterial; when: string };
const shade = (c: string, k: number) => '#' + new THREE.Color(c).multiplyScalar(k).getHexString();
const tint = (c: string, k: number) => '#' + new THREE.Color(c).lerp(new THREE.Color('#ffffff'), k).getHexString();
const textTex = (text: string, color: string, px = 64) => { const w = Math.max(1, [...text].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : 0.6), 0)); return { tex: canvasTexture(Math.ceil(w * px) + 12, px + 16, (g, W, H) => { g.clearRect(0, 0, W, H); g.fillStyle = color; g.font = `bold ${px}px ui-monospace, Consolas, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, W / 2, H / 2 + 2, W - 6); }), ratio: (w * px + 12) / (px + 16) }; };
/** 贴在水平面上的一行字，高 h 毫米 */
const flatText = (text: string, color: string, h: number, x: number, y: number, z: number) => { const t = textTex(text, color), o = decal(h * t.ratio, h, t.tex, y, { transparent: true }); o.position.x = x; o.position.z = z; (o.material as THREE.MeshStandardMaterial).depthWrite = false; o.userData.noShadow = true; return o; };

/** 两只脚从元件底下某两点弯到各自的孔里。离孔正上方不远就走直线 */
function leads(group: THREE.Group, c: Ctx, from: THREE.Vector3[], r = 0.25, m: THREE.Material = mat.tin) {
  c.pins.forEach((q, k) => { const a = from[Math.min(k, from.length - 1)], off = Math.hypot(a.x - q.x, a.z - q.z);
    group.add(off < 0.15 ? rod(a, V(q.x, c.top - 3, q.z), r, m) : bentWire([a, V(a.x, Math.max(c.top + 1.6, a.y - 1.4), a.z), V(q.x, c.top + 1.2, q.z), V(q.x, c.top - 3, q.z)], r, 0.8, m)); });
}

// ───────── 带排针的小电路板 ─────────
const HDR = 1.5;      // 排针中心离板子后沿多远
function board(t: any, c: Ctx): Built {
  const group = new THREE.Group(), [w, d] = t.size as number[], pt = 1.6, yb = c.top + 2.54, y = yb + pt, z0 = c.cz - HDR, S = 40, pickable: THREE.Object3D[] = [], lit: Lit[] = [];
  const hp = c.def.pins.filter((p: any) => !p.terminal) as any[];                    // 排针上的脚；标了 terminal 的脚在螺丝端子上
  const maxCol = Math.max(...hp.map((p: any) => p.col)), padX = (col: number) => w / 2 + (col - maxCol / 2) * P;
  const face = canvasTexture(w * S, d * S, (g, W, H) => {
    g.fillStyle = t.color; g.fillRect(0, 0, W, H);
    g.strokeStyle = tint(t.color, 0.13); g.lineWidth = 0.26 * S; g.lineJoin = 'round'; g.lineCap = 'round';                           // 阻焊层底下的走线
    (t.on as any[]).forEach((it, k) => { const p = hp[k % hp.length], x0 = padX(p.col) * S, x1 = (w / 2 + it.at[0]) * S, z1 = (HDR + it.at[1]) * S, zk = Math.min(z1, (HDR + 2.3 + (k % 3) * 0.7) * S);
      g.beginPath(); g.moveTo(x0, HDR * S); g.lineTo(x0, zk); g.lineTo(x1, Math.max(zk, z1 - Math.abs(x1 - x0))); g.lineTo(x1, z1); g.stroke(); });
    if (t.holes) for (const s of [-1, 1]) { const hx = (w / 2 + s * (w / 2 - 2.3)) * S, hz = (d - 2.3) * S; g.fillStyle = '#d2b24a'; g.beginPath(); g.arc(hx, hz, 1.7 * S, 0, 7); g.fill(); g.fillStyle = '#0b0b0d'; g.beginPath(); g.arc(hx, hz, 1.05 * S, 0, 7); g.fill(); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const p of hp) { const px = padX(p.col) * S; g.fillStyle = '#d9b650'; g.beginPath(); g.arc(px, HDR * S, 0.98 * S, 0, 7); g.fill(); const size = Math.min(0.95, 2.3 / (String(p.id).length * 0.62)); g.fillStyle = '#f2f4f7'; g.font = `bold ${size * S}px ui-sans-serif, system-ui, sans-serif`; g.fillText(p.id, px, (HDR + 1.7) * S); }
    g.strokeStyle = 'rgba(242,244,247,.8)'; g.lineWidth = 0.1 * S;                                                                    // 每样东西脚下的丝印框
    for (const it of t.on as any[]) { const [fw, fd] = footprintOf(it); if (!fw) continue; g.strokeRect((w / 2 + it.at[0] - fw / 2) * S, (HDR + it.at[1] - fd / 2) * S, fw * S, fd * S); }
    if (t.label) { g.fillStyle = '#f2f4f7'; const size = Math.min(1.25, (w - 6) / ([...t.label].length * 0.62)); g.font = `bold ${size * S}px ui-sans-serif, system-ui, sans-serif`; g.textAlign = 'left'; g.fillText(t.label, 0.8 * S, (d - 1.15) * S); }
  });
  const edge = std(shade(t.color, 0.72), 0.62), body = box(w, pt, d, edge, c.cx, yb + pt / 2, z0 + d / 2); group.add(body); pickable.push(body);
  const top = decal(w, d, face, y + 0.012, { rough: 0.42 }); top.position.x = c.cx; top.position.z = z0 + d / 2; group.add(top);
  if (t.probe) {                                                                    // 板子前面伸出去的两根探针（土壤湿度、雨滴、水位这一类）：沉金的铜面，尖头
    const pw = Math.min(6, (w - 3) / 2), gold = std('#cdaa4c', 0.38, 0.85);
    for (const s of [-1, 1]) { const sh = new THREE.Shape(); sh.moveTo(-pw / 2, 0); sh.lineTo(pw / 2, 0); sh.lineTo(pw / 2, -(t.probe - pw * 0.9)); sh.lineTo(0, -t.probe); sh.lineTo(-pw / 2, -(t.probe - pw * 0.9)); sh.closePath();
      const prong = slab(sh, pt, [gold, edge], 0); prong.position.set(c.cx + s * (w / 2 - pw / 2), yb, z0 + d - 0.01); group.add(prong); pickable.push(prong); }
  }
  for (const it of t.on as any[]) { const g = new THREE.Group(); g.position.set(c.cx + it.at[0], y + 0.02, c.cz + it.at[1]); item(it, g, lit); group.add(g); pickable.push(...g.children.filter((o) => (o as THREE.Mesh).isMesh)); }
  header(c.pins, y, group);
  const m = c.def.model ?? {};
  // 螺丝端子：标了 terminal 的脚按顺序对应端子的每一位，导线从前面的进线口插进去
  const terminals: Record<string, THREE.Vector3> = {}, block = (t.on as any[]).find((it) => it.kind === 'terminal'), tp = c.def.pins.filter((p: any) => p.terminal) as any[];
  if (block) tp.slice(0, block.ways).forEach((p, k) => { terminals[p.id] = V(c.cx + block.at[0] + (k - (block.ways - 1) / 2) * 5.08, y + 3.0, c.cz + block.at[1] + 4.3); });
  return { group, pickable, terminals, update: lit.length ? (live: Live) => {
    const powered = live.powered !== false, ratio = m.kind === 'divider' && m.pos_by ? lookup(m.pos_by.points, +live.attrs[m.pos_by.attr]) : 0;
    for (const l of lit) l.m.emissiveIntensity = (l.when === 'on' ? !!live.on : !powered ? false : l.when === 'power' ? true : l.when === 'high' ? ratio > 0.5 : ratio <= 0.5) ? 2.4 : 0;
  } : undefined };
}
function footprintOf(it: any): [number, number] {
  return it.kind === 'chip' ? [it.size[0] + 0.6, it.size[1] + 2.2] : it.kind === 'trimpot' ? [7.2, 7.6] : it.kind === 'block' ? [it.size[0] + 0.5, it.size[2] + 0.5] : it.kind === 'terminal' ? [it.ways * 5.08 + 0.4, 8.2] : it.kind === 'can' || it.kind === 'dome' || it.kind === 'mic' ? [0, 0] : [0, 0];
}
/** 板子上的一样东西，画在 g 里（g 的原点在板面上它该在的位置） */
function item(it: any, g: THREE.Group, lit: Lit[]) {
  if (it.kind === 'chip') { const [w, d] = it.size; g.add(smdChip(w, d, 1.45, { sides: 2, perSide: Math.max(2, Math.min(10, Math.round(w / 1.27))), pitch: Math.min(1.27, w / Math.max(2, Math.round(w / 1.27))), mark: it.mark || undefined })); }
  else if (it.kind === 'trimpot') g.add(trimpotBody().group);
  else if (it.kind === 'led') {                                                    // 0805 贴片灯：白色底座，上面一小块透明胶
    const m = new THREE.MeshStandardMaterial({ color: tint(it.color, 0.55), emissive: it.color, emissiveIntensity: 0, roughness: 0.25, transparent: true, opacity: 0.92 }); if (it.lights !== 'never') lit.push({ m, when: it.lights });
    g.add(box(2.0, 0.42, 1.25, std('#efefe9', 0.6), 0, 0.21, 0), box(1.25, 0.42, 1.05, m, 0, 0.62, 0)); for (const s of [-1, 1]) g.add(box(0.4, 0.44, 1.27, mat.solder, s * 0.86, 0.22, 0));
  }
  else if (it.kind === 'r' || it.kind === 'c') smd(g, 0, 0, 0, it.kind, it.along, it.mark);
  else if (it.kind === 'can') {                                                    // 金属圆壳：底下一圈凸缘，顶上是平的、开个滤光窗，或者一层钢丝网
    const body = it.metal ? new THREE.MeshStandardMaterial({ color: it.color, metalness: 0.9, roughness: 0.3 }) : std(it.color, 0.5);
    g.add(cyl(it.r + 0.35, 0.5, body, 0, 0.25, 0, 40), cyl(it.r, it.h - 0.5, body, 0, 0.5 + (it.h - 0.5) / 2, 0, 40));
    if (it.top === 'window') g.add(box(it.r * 0.95, 0.06, it.r * 0.7, new THREE.MeshPhysicalMaterial({ color: '#15171c', roughness: 0.08, clearcoat: 1 }), 0, it.h + 0.02, 0));
    if (it.top === 'mesh') { const mesh = canvasTexture(256, 256, (c) => { c.fillStyle = '#3b3d42'; c.fillRect(0, 0, 256, 256); c.strokeStyle = '#c6c9cf'; c.lineWidth = 3; for (let k = -256; k < 512; k += 14) { c.beginPath(); c.moveTo(k, 0); c.lineTo(k + 256, 256); c.stroke(); c.beginPath(); c.moveTo(k + 256, 0); c.lineTo(k, 256); c.stroke(); } });
      const o = new THREE.Mesh(new THREE.CircleGeometry(it.r - 0.5, 40), new THREE.MeshStandardMaterial({ map: mesh, metalness: 0.7, roughness: 0.4 })); o.rotation.x = -Math.PI / 2; o.position.y = it.h + 0.02; const rim = new THREE.Mesh(new THREE.TorusGeometry(it.r - 0.3, 0.3, 10, 40), body); rim.rotation.x = Math.PI / 2; rim.position.y = it.h; g.add(o, rim); }
  }
  else if (it.kind === 'dome') g.add(fresnelDome(it.r, it.h));
  else if (it.kind === 'ldr') { const h = ldrHead(2.55, 2.0, true, '#ded5c0'); h.position.y = 1.6; g.add(h); for (const s of [-1, 1]) g.add(rod(V(s * 1.7, 0, 0), V(s * 1.7, 1.7, 0), 0.22)); }
  else if (it.kind === 'mic') {                                                    // 驻极体话筒：铝壳，顶上一片黑色防尘布
    g.add(cyl(it.r, it.r * 1.1, new THREE.MeshStandardMaterial({ color: '#c8cbd1', metalness: 0.9, roughness: 0.28 }), 0, it.r * 0.55, 0, 40), cyl(it.r * 0.84, 0.08, std('#0d0d0f', 0.95), 0, it.r * 1.1 + 0.03, 0, 40));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(it.r - 0.12, 0.14, 8, 40), mat.tin); rim.rotation.x = Math.PI / 2; rim.position.y = it.r * 1.1; g.add(rim);
  }
  else if (it.kind === 'block') { const [w, h, d] = it.size, b = slab(roundRect(w, d, Math.min(0.5, w / 6, d / 6)), h, std(it.color, 0.45), Math.min(0.22, h / 5)); g.add(b); if (it.label) { const size = Math.min(d * 0.32, (w - 1) / ([...it.label].length * 0.62)); g.add(flatText(it.label, new THREE.Color(it.color).getHSL({ h: 0, s: 0, l: 0 }).l > 0.55 ? '#1b1b1f' : '#f2f4f7', size, 0, h + 0.02, 0)); } }
  else if (it.kind === 'terminal') {                                                // 螺丝接线端子：每位一颗一字螺丝，前面是进线口
    const pitch = 5.08, w = it.ways * pitch, body = std(it.color, 0.5), dark = std(shade(it.color, 0.6), 0.6);
    g.add(box(w, 6.2, 7.6, body, 0, 3.1, 0), box(w, 3.4, 4.6, body, 0, 7.9, -1.5));
    for (let k = 0; k < it.ways; k++) { const x = (k - (it.ways - 1) / 2) * pitch; g.add(cyl(1.75, 0.5, mat.steel, x, 9.75, -1.5, 24), box(2.9, 0.2, 0.5, mat.blackMatte, x, 10.0, -1.5), box(3.3, 3.2, 0.3, mat.blackMatte, x, 3.0, 3.72), box(2.9, 0.5, 0.2, mat.steel, x, 2.0, 3.8)); if (k) g.add(box(0.25, 6.2, 7.7, dark, x - pitch / 2, 3.1, 0)); }
  }
  else if (it.kind === 'led5') {                                                    // 直插 5mm 灯珠，脚折了 90°，头朝前伸出板子（红外发射、接收、火焰探头这一类）
    const m = new THREE.MeshPhysicalMaterial({ color: it.dark ? '#141416' : it.color, roughness: 0.12, transmission: it.dark ? 0 : 0.6, thickness: 2, clearcoat: 0.6, transparent: !it.dark, opacity: it.dark ? 1 : 0.9 });
    const prof = [[0.001, 0], [2.9, 0], [2.9, 1], [2.5, 1], [2.5, 6.1], [2.3, 7.2], [1.7, 8.1], [0.9, 8.55], [0.001, 8.7]].map(([x, y]) => new THREE.Vector2(x, y)), lens = new THREE.Mesh(new THREE.LatheGeometry(prof, 32), m);
    lens.rotation.x = Math.PI / 2; lens.position.set(0, 3.1, 2.6); g.add(lens);
    for (const s of [-1, 1]) g.add(bentWire([V(s * 1.27, 3.1, 2.7), V(s * 1.27, 3.1, 0), V(s * 1.27, -0.3, 0)], 0.25, 0.9));
  }
}

// ───────── 两只脚的小元件 ─────────
/** 圆壳：蜂鸣器、电解电容样子的东西、小马达头 */
function can(t: any, c: Ctx): Built {
  const group = new THREE.Group(), r = t.r, h = t.h, span = c.pins[1].x - c.pins[0].x, inside = Math.abs(span) / 2 < r - 0.5, y0 = c.top + (inside ? 0.3 : 3.2);
  const shell = t.metal ? new THREE.MeshStandardMaterial({ color: t.color, metalness: 0.88, roughness: 0.3 }) : std(t.color, 0.42), bev = Math.min(0.7, r * 0.12);
  const hole = t.top === 'hole' ? Math.max(0.6, r * 0.19) : 0.001;
  const prof = [[r - bev, 0], [r, bev], [r, h - bev], [r - bev, h], [hole, h], ...(t.top === 'hole' ? [[hole, h - 1.4], [0.001, h - 1.4]] : [])].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 56), shell); body.position.set(c.cx, y0, c.cz);
  group.add(body, cyl(r - 0.8, 0.3, std('#0c0c0d', 0.9), c.cx, y0 + 0.02, c.cz, 32));
  if (t.top === 'hole') group.add(cyl(hole - 0.03, 0.05, mat.blackMatte, c.cx, y0 + h - 1.38, c.cz, 24));
  if (t.top === 'mesh') { const o = new THREE.Mesh(new THREE.CircleGeometry(r - 1, 40), new THREE.MeshStandardMaterial({ color: '#2a2b2f', metalness: 0.6, roughness: 0.5 })); o.rotation.x = -Math.PI / 2; o.position.set(c.cx, y0 + h + 0.01, c.cz); group.add(o); for (let k = -3; k <= 3; k++) group.add(box(0.14, 0.05, Math.sqrt(Math.max(0, (r - 1) ** 2 - (k * (r - 1) / 3.5) ** 2)) * 2, mat.steel, c.cx + k * (r - 1) / 3.5, y0 + h + 0.03, c.cz)); }
  const lightTxt = new THREE.Color(t.color).getHSL({ h: 0, s: 0, l: 0 }).l > 0.5 ? '#26272b' : '#9a9da4';
  if (t.plus) group.add(flatText('+', lightTxt, r * 0.42, c.pins[0].x < c.cx ? c.cx - r * 0.6 : c.cx + r * 0.6, y0 + h + 0.015, c.cz));
  if (t.label) group.add(flatText(t.label, lightTxt, Math.min(r * 0.32, (r * 1.5) / ([...t.label].length * 0.62)), c.cx, y0 + h + 0.015, c.cz + r * 0.55));
  const ax = (q: THREE.Vector3) => c.cx + Math.max(-(r - 1), Math.min(r - 1, q.x - c.cx));
  if (inside) for (const q of c.pins) group.add(bar(V(q.x, y0 + 0.2, q.z), V(q.x, c.top - 3, q.z), 0.6, 0.6)); else leads(group, c, c.pins.map((q) => V(ax(q), y0 + 0.1, c.cz)), 0.3);
  const rings = t.lights ? [0, 1, 2].map(() => { const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.36, 0.16, 8, 40), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0, depthWrite: false })); ring.rotation.x = Math.PI / 2; ring.userData.noShadow = true; ring.visible = false; group.add(ring); return ring; }) : [];
  return { group, pickable: [body], update: rings.length ? ({ on, phase }) => rings.forEach((ring, k) => { const u = (phase * 1.6 + k / 3) % 1; ring.visible = !!on; ring.scale.setScalar(0.6 + u * 2.6); ring.position.set(c.cx, y0 + h + 0.6 + u * 5, c.cz); (ring.material as THREE.MeshBasicMaterial).opacity = on ? 0.8 * (1 - u) : 0; }) : undefined };
}
/** 立在两根细腿上的圆片（光敏电阻、压电片、瓷片这一类）。flat：面朝上；edge：立着，面朝前 */
function disc(t: any, c: Ctx): Built {
  const group = new THREE.Group(), head = ldrHead(t.r, t.t, t.face === 'track', t.color), dir = Math.sign(c.pins[1].x - c.pins[0].x) || 1, s = Math.min(t.r * 0.66, 1.7);
  if (t.stand === 'edge') { head.rotation.x = Math.PI / 2; head.position.set(c.cx, c.top + 3.2 + t.r, c.cz - t.t / 2); group.add(head); leads(group, c, [V(c.cx - dir * s, c.top + 3.4, c.cz), V(c.cx + dir * s, c.top + 3.4, c.cz)], 0.22); }
  else { const y0 = c.top + 4.2; head.position.set(c.cx, y0, c.cz); group.add(head); leads(group, c, [V(c.cx - dir * s, y0 + 0.05, c.cz), V(c.cx + dir * s, y0 + 0.05, c.cz)], 0.22); }
  return { group, pickable: head.children.slice(0, 1) };
}
/** 水滴形的环氧小珠子（热敏电阻、瓷片电容样子的东西） */
function bead(t: any, c: Ctx): Built {
  const group = new THREE.Group(), r = t.r, len = t.len, y0 = c.top + 5.2, dir = Math.sign(c.pins[1].x - c.pins[0].x) || 1;
  const prof = [[0.001, 0], [r * 0.4, 0.04 * len], [r * 0.75, 0.14 * len], [r, 0.36 * len], [r * 0.98, 0.53 * len], [r * 0.72, 0.75 * len], [r * 0.3, 0.94 * len], [0.001, len]].map(([x, y]) => new THREE.Vector2(x, y));
  const m = t.glossy ? new THREE.MeshPhysicalMaterial({ color: t.color, roughness: 0.28, clearcoat: 0.7 }) : std(t.color, 0.6), body = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), m); body.rotation.x = Math.PI; body.position.set(c.cx, y0 + len, c.cz);
  group.add(body); leads(group, c, [V(c.cx - dir * r * 0.27, y0 + 0.6, c.cz), V(c.cx + dir * r * 0.27, y0 + 0.6, c.cz)], 0.2);
  return { group, pickable: [body] };
}
/** TO-92：一面削平的黑色小半圆柱，平面上印着型号（三极管样子的传感器：霍尔、LM35、DS18B20 这一类外壳） */
function to92(t: any, c: Ctx): Built {
  const group = new THREE.Group(), R = 2.25, flat = 1.25, H = 4.5, y0 = c.top + 4.6, a = Math.acos(flat / R);
  const sh = new THREE.Shape(); sh.absarc(0, 0, R, -Math.PI / 2 + a, -Math.PI / 2 - a + Math.PI * 2, false); sh.closePath();      // 轮廓在 x–y 平面，slab 把 y 转成 −z：缺口朝 +z（朝着人）
  const body = slab(sh, H, std('#161618', 0.5), 0.12); body.position.set(c.cx, y0, c.cz); group.add(body);
  if (t.mark) { const lines = String(t.mark).split(/\s+/).slice(0, 2); lines.forEach((ln, k) => { const tt = textTex(ln, '#b9bcc3', 48), hh = Math.min(1.25, 3.6 / tt.ratio), o = new THREE.Mesh(new THREE.PlaneGeometry(hh * tt.ratio, hh), new THREE.MeshBasicMaterial({ map: tt.tex, transparent: true, depthWrite: false })); o.position.set(c.cx, y0 + H - 1.3 - k * 1.45, c.cz + flat + 0.02); o.userData.noShadow = true; group.add(o); }); }
  const n = c.pins.length, order = [...c.pins].sort((p, q) => p.x - q.x);
  order.forEach((q, k) => { const x = c.cx + (k - (n - 1) / 2) * 1.27; group.add(bentWire([V(x, y0 + 0.2, c.cz), V(x, y0 - 1.3, c.cz), V(q.x, c.top + 1.3, q.z), V(q.x, c.top - 3, q.z)], 0.22, 0.7)); });
  return { group, pickable: [body] };
}
/** 横着架在两只脚之间的小管子：玻璃的（干簧管里面有两片簧片）、黑塑料的、瓷的 */
function axial(t: any, c: Ctx): Built {
  const group = new THREE.Group(), [a, b] = [...c.pins].sort((p, q) => p.x - q.x), y = c.top + t.r + 1.4, half = t.len / 2, r = t.r;
  const prof = [[0.001, -half], [r * 0.55, -half + 0.05], [r, -half + r * 0.7], [r, half - r * 0.7], [r * 0.55, half - 0.05], [0.001, half]].map(([x, yy]) => new THREE.Vector2(x, yy));
  const m = t.body === 'glass' ? new THREE.MeshPhysicalMaterial({ color: t.color, roughness: 0.04, transmission: 0.92, thickness: 0.6, ior: 1.5, transparent: true, opacity: 0.38, depthWrite: false }) : t.body === 'ceramic' ? std(t.color, 0.75) : new THREE.MeshPhysicalMaterial({ color: t.color, roughness: 0.35, clearcoat: 0.4 });
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 32), m); body.rotation.z = Math.PI / 2; body.position.set(c.cx, y, c.cz); group.add(body);
  const bandSide = t.polar ? Math.sign(c.pins[1].x - c.pins[0].x) || 1 : -1;      // 有极性的：色环画在第二只脚（负极）那头
  if (t.mark) { const m2 = textTex(t.mark, '#d7d9de'), h = r * 0.72, lab = new THREE.Mesh(new THREE.PlaneGeometry(h * m2.ratio, h), new THREE.MeshBasicMaterial({ map: m2.tex, transparent: true, depthWrite: false })); lab.rotation.x = -Math.PI / 2; lab.position.set(c.cx - bandSide * t.len * 0.15, y + r + 0.02, c.cz); lab.userData.noShadow = true; group.add(lab); }
  if (t.band) { const band = cyl(r + 0.03, Math.max(0.6, t.len * 0.12), std(t.band, 0.4), c.cx + bandSide * (half - r * 0.7 - t.len * 0.08), y, c.cz, 32); band.rotation.z = Math.PI / 2; group.add(band); }
  if (t.reeds || t.body === 'glass') { const steel = new THREE.MeshStandardMaterial({ color: '#aab0b9', metalness: 0.9, roughness: 0.3 }); group.add(box(half + 0.5, 0.12, r * 0.7, steel, c.cx - half / 2 + 0.25, y - 0.1, c.cz), box(half + 0.5, 0.12, r * 0.7, steel, c.cx + half / 2 - 0.25, y + 0.1, c.cz)); }
  for (const [q, s] of [[a, -1], [b, 1]] as const) group.add(bentWire([V(c.cx + s * (half - 0.2), y, c.cz), V(q.x, y, q.z), V(q.x, c.top - 3, q.z)], 0.28, 1.0));
  return { group, pickable: [body] };
}
/** 小方框风扇：立在引脚后面，面朝前；通上电扇叶就转 */
function fan(t: any, c: Ctx): Built {
  const group = new THREE.Group(), s = t.size, th = Math.min(10, s * 0.34), R = s / 2 - 1.2, yc = c.top + 0.4 + s / 2, zc = c.cz - 3.2 - th / 2, frameM = std(t.color, 0.48);
  const sh = new THREE.Shape(); { const k = s / 2, rr = s * 0.09; sh.moveTo(-k + rr, -k); sh.lineTo(k - rr, -k); sh.quadraticCurveTo(k, -k, k, -k + rr); sh.lineTo(k, k - rr); sh.quadraticCurveTo(k, k, k - rr, k); sh.lineTo(-k + rr, k); sh.quadraticCurveTo(-k, k, -k, k - rr); sh.lineTo(-k, -k + rr); sh.quadraticCurveTo(-k, -k, -k + rr, -k); }
  const open = new THREE.Path(); open.absarc(0, 0, R, 0, Math.PI * 2, true); sh.holes.push(open);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const h = new THREE.Path(); h.absarc(sx * (s / 2 - s * 0.085), sy * (s / 2 - s * 0.085), s * 0.045, 0, Math.PI * 2, true); sh.holes.push(h); }
  const frame = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: th - 0.6, bevelEnabled: true, bevelThickness: 0.3, bevelSize: 0.3, bevelOffset: -0.3, bevelSegments: 2, curveSegments: 40 }), frameM); frame.position.set(c.cx, yc, zc - th / 2 + 0.3); group.add(frame);
  const hubR = s * 0.2, rotor = new THREE.Group(); rotor.position.set(c.cx, yc, zc + 0.6);
  const hub = cyl(hubR, th * 0.62, frameM, 0, 0, 0, 40); hub.rotation.x = Math.PI / 2; rotor.add(hub);
  const blade = new THREE.Shape(); { const r0 = hubR - 0.3, r1 = R - 0.7; blade.moveTo(r0, -hubR * 0.55); blade.quadraticCurveTo(r1 * 0.7, -hubR * 1.2, r1, -hubR * 0.15); blade.quadraticCurveTo(r1 * 1.02, hubR * 0.7, r1 * 0.82, hubR * 1.05); blade.quadraticCurveTo(r1 * 0.5, hubR * 0.75, r0, hubR * 0.6); blade.closePath(); }
  for (let k = 0; k < 7; k++) { const arm = new THREE.Group(); arm.rotation.z = (k / 7) * Math.PI * 2; const bl = new THREE.Mesh(new THREE.ExtrudeGeometry(blade, { depth: 0.55, bevelEnabled: false, curveSegments: 10 }), frameM); bl.rotation.x = -0.5; bl.position.z = -0.3; arm.add(bl); rotor.add(arm); }
  const lab = new THREE.Mesh(new THREE.CircleGeometry(hubR * 0.86, 40), new THREE.MeshStandardMaterial({ map: canvasTexture(256, 256, (g) => { g.fillStyle = '#d9dbe0'; g.beginPath(); g.arc(128, 128, 128, 0, 7); g.fill(); g.fillStyle = '#1d1e22'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 44px ui-sans-serif, system-ui'; g.fillText(t.label || 'DC FAN', 128, 104, 210); g.font = '30px ui-sans-serif, system-ui'; g.fillText('BRUSHLESS', 128, 156, 200); }), roughness: 0.4 })); lab.position.z = th * 0.31 + 0.02; rotor.add(lab); group.add(rotor);
  for (let k = 0; k < 4; k++) { const st = box(R - hubR + 1, 1.3, 1.0, frameM, 0, 0, 0), a = k * Math.PI / 2 + 0.5, g2 = new THREE.Group(); st.position.x = (R + hubR) / 2; g2.rotation.z = a; g2.position.set(c.cx, yc, zc - th / 2 + 0.9); g2.add(st); group.add(g2); }
  group.add(cyl(hubR * 0.9, 1.6, frameM, c.cx, yc, zc - th / 2 + 1.0, 32).rotateX(Math.PI / 2));
  const [pos, neg] = c.pins;                                                        // 红黑两根线从框的下角出来，线头上了锡插进孔里
  for (const [q, col, dx] of [[pos, '#d92b2b', -0.9], [neg, '#151517', 0.9]] as const) { const from = V(c.cx + dx, c.top + 1.2, zc + th / 2 - 0.5), curve = new THREE.CatmullRomCurve3([from, V(from.x, c.top + 2.2, from.z + 1.6), V(q.x, c.top + 5.2, q.z - 0.6), V(q.x, c.top + 3.2, q.z)], false, 'catmullrom', 0.5);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.55, 10), std(col, 0.46)), rod(V(q.x, c.top + 3.3, q.z), V(q.x, c.top - 3, q.z), 0.3, mat.solder)); }
  let angle = 0, last = 0;
  return { group, pickable: [frame, hub], update: ({ on, phase }) => { const dt = Math.max(0, Math.min(0.1, phase - last)); last = phase; if (on) { angle += dt * 26; rotor.rotation.z = -angle; } } };
}

const BUILD: Record<string, (t: any, c: Ctx) => Built> = { board, can, disc, bead, to92, axial, fan };
/** 模板自己会画引脚。认不出的模板返回 null */
export function buildTemplate(pins: THREE.Vector3[], def: any): Built | null {
  const t = def.visual?.template, f = t && BUILD[t.type]; if (!f) return null;
  const xs = pins.map((p) => p.x); return f(t, { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cz: pins[0].z, top: pins[0].y, pins, def });
}
