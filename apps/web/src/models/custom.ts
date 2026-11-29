// 自做元件的外形：照说明书里列的基本形状拼出来。形状的坐标相对「一排引脚的正中间、面包板顶面」。引脚自动画。
import * as THREE from 'three';
import { V, mat, bar, canvasTexture } from './common.ts';
import type { Built, Live } from './parts2.ts';
import { buildTemplate } from './templates.ts';

export function buildCustom(pins: THREE.Vector3[], def: any): Built {
  const group = new THREE.Group(), xs = pins.map((p) => p.x), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = pins[0].z, top = pins[0].y;
  const pickable: THREE.Object3D[] = [], glow: THREE.MeshStandardMaterial[] = [], legTop = def.visual.leg_top ?? 2.5;
  const tpl = buildTemplate(pins, def); if (tpl) { group.add(tpl.group); pickable.push(...tpl.pickable); }      // 模板自己画引脚；shapes 是加在上面的零碎
  for (const s of (def.visual.shapes ?? []) as any[]) {
    const [x, y, z] = s.at, color = new THREE.Color(s.color);
    if (s.type === 'text') {
      const w = Math.max(1, [...s.text].reduce((n: number, c: string) => n + (c.charCodeAt(0) > 255 ? 1 : 0.62), 0)) * s.height;
      const tex = canvasTexture(Math.ceil(w / s.height * 64) + 8, 72, (g, W, H) => { g.clearRect(0, 0, W, H); g.fillStyle = s.color; g.font = 'bold 56px ui-monospace, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s.text, W / 2, H / 2 + 3, W - 4); });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.05, s.height * 1.12), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.set(cx + x, top + y + 0.03, cz + z); m.userData.noShadow = true; group.add(m); continue;
    }
    const material = s.glossy ? new THREE.MeshPhysicalMaterial({ color, roughness: 0.2, clearcoat: 0.8, metalness: s.metal ? 0.8 : 0 }) : new THREE.MeshStandardMaterial({ color, roughness: s.metal ? 0.32 : 0.55, metalness: s.metal ? 0.88 : 0 });
    if (s.lights) { material.emissive = color.clone(); material.emissiveIntensity = 0; (material as THREE.MeshStandardMaterial).userData.glow = true; glow.push(material); }
    const geo = s.type === 'box' ? new THREE.BoxGeometry(s.size[0], s.size[1], s.size[2]) : s.type === 'cylinder' ? new THREE.CylinderGeometry(s.r, s.r, s.h, 32) : s.type === 'sphere' ? new THREE.SphereGeometry(s.r, 28, 18) : new THREE.SphereGeometry(s.r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const mesh = new THREE.Mesh(geo, material); mesh.position.set(cx + x, top + y, cz + z);
    if (s.type === 'cylinder' && s.axis === 'x') mesh.rotation.z = Math.PI / 2; if (s.type === 'cylinder' && s.axis === 'z') mesh.rotation.x = Math.PI / 2;
    group.add(mesh); pickable.push(mesh);
  }
  if (!tpl) for (const q of pins) group.add(bar(V(q.x, top - 3, q.z), V(q.x, top + legTop, q.z), 0.55, 0.55, mat.tin));
  return { group, pickable, terminals: tpl?.terminals, update: (live: Live) => { tpl?.update?.(live); for (const m of glow) m.emissiveIntensity = live.on ? 1.1 : 0; } };
}
