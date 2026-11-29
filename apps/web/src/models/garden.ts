// 桌上的花盆、水箱和水泵。花盆和探头跟着土壤传感器元件出现，水箱和水泵跟着水泵元件出现；
// 它们摆在面包板右边的桌面上，用线接到板上的孔里。外形是示意（不对应某个具体产品）。单位：毫米。
import * as THREE from 'three';
import { V, mat, std, box, cyl, rod, slab, roundRect, canvasTexture } from './common.ts';
import type { Built } from './parts2.ts';

/** 花盆中心和水箱中心在桌面上的位置（面包板右边缘大约在 x = 70） */
export const POT = V(122, 0, -16), TANK = V(112, 0, 50);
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
  const face = new THREE.Mesh(new THREE.PlaneGeometry(15, 30), new THREE.MeshStandardMaterial({ map: canvasTexture(140, 300, (g, W, H) => { g.fillStyle = '#17191d'; g.fillRect(0, 0, W, H); g.strokeStyle = '#f2f4f7'; g.lineWidth = 3; g.strokeRect(8, 8, W - 16, H - 16); g.fillStyle = '#f2f4f7'; g.save(); g.translate(W / 2, H / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 40px ui-sans-serif, system-ui'; g.fillText('SOIL SENSOR', 0, -12); g.font = '26px ui-sans-serif, system-ui'; g.fillText('capacitive', 0, 30); g.restore(); }), roughness: 0.5 })); face.position.set(0, 17, 0.75);
  const plug = box(8, 6, 4.5, std('#e9e6dc', 0.5), 0, 34.5, 1.6);      // PH2.0 的 3 针白色插座
  probe.add(pcb, face, plug); probe.position.set(px, SOIL_Y, pz); probe.rotation.y = -0.35; group.add(probe);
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
  const group = new THREE.Group(), R = 19, H = 60;
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(R, R - 1, H, 48, 1, true), new THREE.MeshPhysicalMaterial({ color: '#dfeef5', roughness: 0.08, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })); glass.position.set(TANK.x, H / 2 + 0.6, TANK.z); glass.userData.noShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.8, 10, 56), std('#c9dbe4', 0.2)); rim.rotation.x = Math.PI / 2; rim.position.set(TANK.x, H + 0.6, TANK.z);
  const water = cyl(R - 1.4, 1, new THREE.MeshPhysicalMaterial({ color: '#4f9bd0', roughness: 0.1, transparent: true, opacity: 0.55, depthWrite: false }), TANK.x, 11, TANK.z, 48); water.userData.noShadow = true;
  const base = cyl(R, 1.4, std('#c9dbe4', 0.3), TANK.x, 0.7, TANK.z, 48);
  const motor = cyl(11.75, 46, std('#f1f1ee', 0.4), TANK.x - 2, 1.4 + 23, TANK.z, 36);      // 泵体：直径 23.5mm、长 46mm（Adafruit 4546）
  const label = new THREE.Mesh(new THREE.PlaneGeometry(13, 6), new THREE.MeshStandardMaterial({ map: canvasTexture(260, 120, (g, W, Hh) => { g.fillStyle = '#f2f3f5'; g.fillRect(0, 0, W, Hh); g.fillStyle = '#1d1e22'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 46px ui-sans-serif, system-ui'; g.fillText('MINI PUMP', W / 2, 42); g.font = '34px ui-sans-serif, system-ui'; g.fillText('DC 3V', W / 2, 88); }) })); label.position.set(TANK.x - 2, 26, TANK.z + 11.8);
  const nozzle = cyl(2.4, 6, std('#f1f1ee', 0.4), TANK.x + 4, 50, TANK.z, 20);
  const tip = V(POT.x - 2, POT_H + 13, POT.z + 9);
  const hose = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(TANK.x + 4, 53, TANK.z), V(TANK.x + 6, H + 14, TANK.z - 4), V(POT.x + 22, POT_H + 30, (TANK.z + POT.z) / 2), V(POT.x + 5, POT_H + 22, POT.z + 13), tip]), 90, 1.9, 14), new THREE.MeshPhysicalMaterial({ color: '#cfe4ee', roughness: 0.15, transparent: true, opacity: 0.6 }));
  group.add(base, motor, label, nozzle, water, hose, glass, rim);
  const drops = Array.from({ length: 9 }, () => { const d = new THREE.Mesh(new THREE.SphereGeometry(1.25, 12, 10), new THREE.MeshPhysicalMaterial({ color: '#6fc2f2', roughness: 0.05, transparent: true, opacity: 0.9 })); d.userData.noShadow = true; d.visible = false; group.add(d); return d; });
  // 两根线从水箱口引出来
  def.pins.forEach((p: any, k: number) => lead(group, V(TANK.x - R + 1.5, H + 2, TANK.z + (k ? 3 : -3)), pins[k], p.id === 'POS' ? '#d92b2b' : '#151517'));
  const update: Built['update'] = ({ attrs, on, phase }) => {
    drops.forEach((d, k) => { const u = (phase * 2.2 + k / drops.length) % 1; d.visible = !!on; d.position.set(tip.x - u * 2.5, tip.y - u * u * (tip.y - SOIL_Y - 1), tip.z - u * 3); d.scale.y = 1 + u; });
    const level = Math.max(8, 52 - +(attrs.poured ?? 0) * 0.2);      // 水面要一直没过泵体才抽得上来 water.scale.y = level; water.position.y = 1.4 + level / 2;
  };
  update({ attrs: {}, phase: 0 });
  return { group, pickable: [motor, glass, label], update };
}
