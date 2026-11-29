// 桌上的花盆、水箱和水泵。花盆和探头跟着土壤传感器元件出现，水箱和水泵跟着水泵元件出现；
// 它们摆在面包板右边的桌面上，用线接到板上的孔里。外形是示意（不对应某个具体产品）。单位：毫米。
import * as THREE from 'three';
import { V, mat, std, box, cyl, rod, slab, roundRect, canvasTexture } from './common.ts';
import type { Built } from './parts2.ts';

/** 花盆中心和水箱中心在桌面上的位置（面包板右边缘大约在 x = 70） */
export const POT = V(124, 0, -22), TANK = V(108, 0, 62);
const POT_H = 68, R_TOP = 34, R_BOT = 25, SOIL_Y = POT_H - 5;      // 花盆口径约 7cm、高约 7cm：探头要插进土里 6cm

function lead(group: THREE.Group, from: THREE.Vector3, hole: THREE.Vector3, color: string) {
  const end = V(hole.x, hole.y + 3.4, hole.z), mid = from.clone().lerp(end, 0.5); mid.y = Math.max(from.y, end.y) + 14;
  const curve = new THREE.CatmullRomCurve3([from, V(from.x - 6, from.y + 5, from.z), mid, V(hole.x + 2, hole.y + 10, hole.z), V(hole.x, hole.y + 6.5, hole.z), end], false, 'catmullrom', 0.5);
  group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 72, 0.7, 10), std(color, 0.46)), rod(end, V(hole.x, hole.y - 3, hole.z), 0.32, mat.solder), box(2.4, 5, 2.4, mat.blackPlastic, hole.x, hole.y + 4.6, hole.z));
}

/** 花盆、土和一株小苗，加上插在土里的土壤湿度探头。湿度决定土色、叶子是挺着还是耷拉着 */
export function buildGardenSensor(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), clay = std('#a5593a', 0.75);
  const wall = new THREE.Mesh(new THREE.LatheGeometry([[R_BOT - 1, 0], [R_BOT, 0], [R_TOP, POT_H - 5], [R_TOP + 2.2, POT_H - 5], [R_TOP + 2.2, POT_H], [R_TOP - 1, POT_H], [R_TOP - 2.4, POT_H - 5], [R_BOT - 1.6, 1.4], [0.001, 1.4]].map(([x, y]) => new THREE.Vector2(x, y)), 56), clay); wall.position.copy(POT);
  const saucer = cyl(R_BOT + 5, 2, std('#8c4a30', 0.8), POT.x, 1, POT.z, 48, R_BOT + 4);
  const soilTex = canvasTexture(256, 256, (g) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256); let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647); for (let i = 0; i < 1400; i++) { const v = 150 + rnd() * 105; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.arc(rnd() * 256, rnd() * 256, 1 + rnd() * 3.4, 0, 7); g.fill(); } });
  const soilM = new THREE.MeshStandardMaterial({ color: '#7a5535', map: soilTex, roughness: 0.95 }), soil = cyl(R_TOP - 2.2, 2, soilM, POT.x, SOIL_Y - 1, POT.z, 56);
  const puddle = new THREE.Mesh(new THREE.CircleGeometry(R_TOP - 5, 48), new THREE.MeshPhysicalMaterial({ color: '#5d8fb8', roughness: 0.05, transparent: true, opacity: 0, depthWrite: false })); puddle.rotation.x = -Math.PI / 2; puddle.position.set(POT.x, SOIL_Y + 0.12, POT.z); puddle.userData.noShadow = true;
  group.add(saucer, wall, soil, puddle);
  // 小苗：一根茎，四对叶子；缺水时叶子耷拉下去
  const stemM = std('#4f8f3a', 0.7), leafM = new THREE.MeshStandardMaterial({ color: '#4fae3f', roughness: 0.6, side: THREE.DoubleSide });
  const plantAt = V(POT.x - 6, SOIL_Y, POT.z - 2); group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([plantAt.clone(), plantAt.clone().add(V(1, 14, 0.5)), plantAt.clone().add(V(-0.5, 27, 0))]), 24, 0.9, 8), stemM));
  const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.quadraticCurveTo(5, 5.5, 14, 0.6); shape.quadraticCurveTo(7, -5.5, 0, 0);
  const leaves: THREE.Group[] = [];
  [[9, 0.2, 1], [15, 1.9, 0.92], [20.5, 3.6, 0.8], [26.5, 5.2, 0.6]].forEach(([y, turn, k]) => { for (const side of [0, Math.PI]) { const holder = new THREE.Group(); holder.position.copy(plantAt).add(V(0.4, y, 0)); holder.rotation.y = turn + side; const tilt = new THREE.Group(), leaf = new THREE.Mesh(new THREE.ShapeGeometry(shape, 16), leafM); leaf.rotation.x = -Math.PI / 2; leaf.scale.setScalar(k); tilt.add(leaf); holder.add(tilt); group.add(holder); leaves.push(tilt); } });
  // 探头：一块长条电路板插在土里，上面露出接插件
  const probe = new THREE.Group(), px = POT.x + 9, pz = POT.z + 6;
  const blade = new THREE.Shape(); blade.moveTo(-11.5, 0); blade.lineTo(11.5, 0); blade.lineTo(11.5, -86); blade.lineTo(0, -98); blade.lineTo(-11.5, -86); blade.closePath();      // 98 × 23mm（DFRobot SEN0193）
  const pcb = new THREE.Mesh(new THREE.ExtrudeGeometry(blade, { depth: 1.4, bevelEnabled: false }), std('#17191d', 0.55)); pcb.position.set(0, 38, -0.7);                    // 露在土外面 38mm，埋进去 60mm
  // 探头正面的丝印：型号、插到哪为止的那条线；露在外面的这一段上有一颗 8 脚芯片、一颗稳压和几颗贴片
  const face = new THREE.Mesh(new THREE.PlaneGeometry(22.6, 37.6), new THREE.MeshStandardMaterial({ map: canvasTexture(452, 752, (c2, W, H) => {
    c2.fillStyle = '#14161a'; c2.fillRect(0, 0, W, H); c2.fillStyle = '#eef0f3'; c2.strokeStyle = '#eef0f3';
    c2.save(); c2.translate(W * 0.2, H * 0.47); c2.rotate(-Math.PI / 2); c2.textAlign = 'center'; c2.textBaseline = 'middle'; c2.font = 'bold 44px ui-sans-serif, system-ui'; c2.fillText('Capacitive Soil', 0, -6); c2.font = 'bold 40px ui-sans-serif, system-ui'; c2.fillText('Moisture Sensor v1.2', 0, 44); c2.restore();
    c2.lineWidth = 5; c2.beginPath(); c2.moveTo(10, H - 34); c2.lineTo(W - 10, H - 34); c2.stroke(); c2.font = '26px ui-sans-serif, system-ui'; c2.textAlign = 'right'; c2.fillText('▼ 只能插到这条线', W - 14, H - 54);
    c2.font = 'bold 26px ui-monospace, monospace'; c2.textAlign = 'center'; ['GND', 'VCC', 'AOUT'].forEach((t, k) => c2.fillText(t, W * (0.3 + k * 0.2), 92));
    c2.fillStyle = '#c9a646'; for (const [x, y, w3, h3] of [[250, 250, 26, 14], [250, 290, 26, 14], [330, 330, 14, 26], [250, 430, 26, 14], [330, 470, 14, 26]]) c2.fillRect(x, y, w3, h3);
  }), roughness: 0.5 })); face.position.set(0, 19, 0.75);
  const plug = box(8, 6, 4.5, std('#e9e6dc', 0.5), 0, 34.5, 1.6);      // PH2.0 的 3 针白色插座
  probe.add(pcb, face, plug, box(5, 1.5, 4, std('#1c1c20', 0.45), 3.4, 24.5, 1.5), box(3, 1.1, 1.6, std('#1c1c20', 0.45), 3.6, 17.5, 1.3), box(1.6, 0.8, 0.9, std('#b8926a', 0.6), 3.0, 30, 1.1), box(0.9, 0.8, 1.6, std('#b8926a', 0.6), 7, 21, 1.1), box(1.6, 0.6, 0.9, std('#2a2a2e', 0.5), 3.0, 13, 1.0), ...[-2, 0, 2].map((dx) => box(0.5, 2.2, 0.5, mat.solder, dx, 33.4, 3.9))); probe.position.set(px, SOIL_Y, pz); probe.rotation.y = -0.35; group.add(probe);
  const wires = new THREE.Group(); group.add(wires);
  const colors: Record<string, string> = { VCC: '#d92b2b', GND: '#151517', AO: '#f0b429' };
  const drawWires = (top: THREE.Vector3) => { wires.clear(); def.pins.forEach((p: any, k: number) => lead(wires, top.clone().add(V((k - 1) * 2.2, 0, 0)), pins[k], colors[p.id] ?? '#888888')); };
  let drawnOut: boolean | null = null;
  const dryC = new THREE.Color('#a8845c'), wetC = new THREE.Color('#3d2817'), green = new THREE.Color('#4fae3f'), wilt = new THREE.Color('#9a9a3a'), drown = new THREE.Color('#b9b23f');
  const update: Built['update'] = ({ attrs }) => {
    const m = Math.max(0, Math.min(100, +(attrs.moisture ?? 45))), out = String(attrs.probe ?? 1) === '0';
    soilM.color.copy(dryC).lerp(wetC, Math.min(1, m / 75));
    const dry = Math.max(0, Math.min(1, (32 - m) / 24)), wet = Math.max(0, Math.min(1, (m - 78) / 14));
    leafM.color.copy(green).lerp(wilt, dry).lerp(drown, wet);
    leaves.forEach((l, k) => { l.rotation.z = 0.5 - dry * 1.35 - wet * 0.7 - (k < 2 ? 0.12 : 0); });
    (puddle.material as THREE.MeshPhysicalMaterial).opacity = Math.max(0, Math.min(0.75, (+(attrs.surface ?? 0) - 3) / 16 + wet * 0.6));
    if (out !== drawnOut) { drawnOut = out; probe.position.set(out ? POT.x + 62 : px, out ? 3.4 : SOIL_Y, out ? POT.z + 14 : pz); probe.rotation.set(out ? -Math.PI / 2 : 0, out ? 0 : -0.35, out ? 0.7 : 0); drawWires(out ? V(POT.x + 52, 6, POT.z + 30) : V(px, SOIL_Y + 38, pz)); }
  };
  update({ attrs: {}, phase: 0 });
  return { group, pickable: [wall, soil, pcb, plug, face], update };
}

/** 一只装水的小水箱，里面沉着一个小潜水泵；软管从水箱引到花盆上方。开泵时管口滴水、水面下降一点 */
export function buildGardenPump(pins: THREE.Vector3[], def: any): Built {
  // 一只玻璃缸，水泵躺在缸底：白色塑料圆筒（直径 23.5mm、长 46mm，Adafruit 4546 那一种），一头是进水的格栅，旁边朝上一根出水嘴，另一头出线
  const group = new THREE.Group(), R = 32, H = 58, wall = 1.8, turn = 0.5, cs = Math.cos(turn), sn = Math.sin(turn);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(R, R, H, 64, 1, true), new THREE.MeshPhysicalMaterial({ color: '#e6f2f6', roughness: 0.05, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false })); glass.position.set(TANK.x, H / 2 + wall, TANK.z); glass.userData.noShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 1.0, 12, 64), std('#d3e5ed', 0.15)); rim.rotation.x = Math.PI / 2; rim.position.set(TANK.x, H + wall, TANK.z);
  const base = cyl(R, wall, new THREE.MeshPhysicalMaterial({ color: '#d7e8f0', roughness: 0.1, transparent: true, opacity: 0.6 }), TANK.x, wall / 2, TANK.z, 64);
  const water = cyl(R - 0.8, 1, new THREE.MeshPhysicalMaterial({ color: '#5aa6d8', roughness: 0.08, transparent: true, opacity: 0.45, depthWrite: false }), TANK.x, 11, TANK.z, 64); water.userData.noShadow = true;
  const white = std('#f2f2ee', 0.36), grey = std('#b9bcba', 0.5), dark = std('#2a2c30', 0.6), pump = new THREE.Group(); pump.position.set(TANK.x, wall + 12.4, TANK.z + 2); pump.rotation.y = turn;
  const along = (m: THREE.Mesh, x: number) => { m.rotation.z = Math.PI / 2; m.position.x = x; return m; };          // 圆柱默认竖着，转成顺着泵身
  const body = along(new THREE.Mesh(new THREE.CylinderGeometry(11.75, 11.75, 32, 44), white), 2);
  pump.add(body, along(new THREE.Mesh(new THREE.CylinderGeometry(11.75, 9.8, 9, 44), white), -18.5), along(new THREE.Mesh(new THREE.CylinderGeometry(7.6, 7.6, 0.6, 32), dark), -23.2),
    along(new THREE.Mesh(new THREE.CylinderGeometry(11.95, 11.95, 0.7, 44), grey), -13.6), along(new THREE.Mesh(new THREE.CylinderGeometry(10.4, 11.75, 3, 44), white), 19.5), along(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 4, 20), dark), 22.5));
  for (let k = 0; k < 6; k++) { const slot = box(0.5, 1.5, 5.2, white, -23.6, 0, 0), holder = new THREE.Group(); slot.position.set(-23.6, 0, 0); holder.rotation.x = (k * Math.PI) / 6; holder.add(slot); pump.add(holder); }      // 进水口的格栅
  pump.add(cyl(3.7, 13, white, -15, 11.75 + 5.5, 0, 24), cyl(4.3, 1.2, white, -15, 11.75 + 9.5, 0, 24), cyl(4.1, 1.2, white, -15, 11.75 + 7, 0, 24));      // 朝上的出水嘴，带两道防脱的棱
  const world = (x: number, y: number, z: number) => V(TANK.x + x * cs + z * sn, wall + 12.4 + y, TANK.z + 2 - x * sn + z * cs);
  const outlet = world(-15, 11.75 + 11, 0), tail = world(24.5, 0, 0), over = V(TANK.x - R + 1.5, H + wall + 2.5, TANK.z - 6);
  const tip = V(POT.x - 12, POT_H + 12, POT.z + 8);                    // 出水口落在花盆左边，探头在右边，互相不挡
  const hose = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([outlet.clone().add(V(0, -5, 0)), outlet.clone().add(V(0, 14, -1)), V(outlet.x - 4, H + 22, TANK.z - 16), V((TANK.x + POT.x) / 2 - 14, POT_H + 34, (TANK.z + POT.z) / 2 + 8), V(POT.x - 16, POT_H + 24, POT.z + 20), tip]), 110, 2.3, 14), new THREE.MeshPhysicalMaterial({ color: '#d6e8f0', roughness: 0.12, transparent: true, opacity: 0.55 }));
  // 两根线：先在缸里并排爬到缸口，再各自去面包板
  ['#d92b2b', '#151517'].forEach((color, k) => { const s = k ? 1.3 : -1.3; group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([tail.clone().add(V(0, 0, s)), tail.clone().add(V(6, 6, s)), V(over.x + 6, H * 0.6, over.z + s), over.clone().add(V(0, 0, s))]), 40, 0.7, 10), std(color, 0.46))); });
  group.add(base, pump, water, hose, glass, rim);
  const drops = Array.from({ length: 9 }, () => { const d = new THREE.Mesh(new THREE.SphereGeometry(1.25, 12, 10), new THREE.MeshPhysicalMaterial({ color: '#6fc2f2', roughness: 0.05, transparent: true, opacity: 0.9 })); d.userData.noShadow = true; d.visible = false; group.add(d); return d; });
  def.pins.forEach((p: any, k: number) => lead(group, over.clone().add(V(0, 0, k ? 1.3 : -1.3)), pins[k], p.id === 'POS' ? '#d92b2b' : '#151517'));
  const update: Built['update'] = ({ attrs, on, phase }) => {
    drops.forEach((d, k) => { const u = (phase * 2.2 + k / drops.length) % 1; d.visible = !!on; d.position.set(tip.x - u * 2.5, tip.y - u * u * (tip.y - SOIL_Y - 1), tip.z - u * 3); d.scale.y = 1 + u; });
    const level = Math.max(28, 50 - +(attrs.poured ?? 0) * 0.18); water.scale.y = level; water.position.y = wall + level / 2;      // 水面一直没过泵身
  };
  update({ attrs: {}, phase: 0 });
  return { group, pickable: [body, glass], update };
}
