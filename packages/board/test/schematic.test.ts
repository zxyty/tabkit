// 原理图：从接线图排出来的图，连接关系要和电路一致
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { schematic } from '../src/schematic.ts';
import { buildNetlist } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const lessons = readdirSync(new URL('lessons/', ROOT)).filter((d) => /^\d\d-/.test(d));

test('D13 → 电阻 → LED → 地：画成一行，LED 的方向对，最后是地的符号', () => {
  const d = { parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' }, { id: 'r1', type: 'resistor', attrs: { ohms: 220 }, at: { 1: 'bb:a5', 2: 'bb:a9' } }, { id: 'led1', type: 'led-5mm', at: { A: 'bb:b9', K: 'bb:b10' } }],
    wires: [{ id: 'w1', from: 'uno:D13', to: 'bb:c5' }, { id: 'w2', from: 'bb:c10', to: 'uno:GND' }] } as any;
  const s = schematic(d, defs), r = s.syms.find((x) => x.id === 'r1')!, l = s.syms.find((x) => x.id === 'led1')!, m = s.syms[0];
  assert.equal(m.shape, 'mcu'); assert.deepEqual(m.pins.map((p) => p.label), ['D13', 'GND']);
  assert.equal(r.y, m.pins[0].y); assert.equal(l.y, r.y); assert.ok(l.x > r.x); assert.equal(r.value, '220Ω'); assert.equal(l.flip, false); assert.equal(l.shape, 'led');
  assert.deepEqual(s.ends.map((e) => e.kind), ['gnd', 'gnd']);      // 这一行的尽头是地；开发板的 GND 脚旁边也画一个地
  // LED 反着插：三角形要反过来画
  d.parts[3].at = { A: 'bb:b10', K: 'bb:b9' }; assert.equal(schematic(d, defs).syms.find((x) => x.id === 'led1')!.flip, true);
  // 拔掉接地的线：这一行的尽头是「没接」
  d.wires.pop(); assert.deepEqual(schematic(d, defs).ends.map((e) => e.kind), ['open']);
});

test('每一课的开局电路都排得出来：每个元件恰好出现一次，每只脚标的网络和电路里的一致，没有重叠', () => {
  for (const dir of lessons) {
    const d = JSON.parse(read(`lessons/${dir}/start.json`)), s = schematic(d, defs), net = buildNetlist({ ...d, wires: d.wires.map(({ broken, ...w }: any) => w) }, defs);      // 原理图画的是「接成了什么样」，里面断了的线照样算接着
    const want = d.parts.filter((p: any) => !defs[p.type].breadboard && (defs[p.type].mcu || (defs[p.type].pins?.length && defs[p.type].model))).map((p: any) => p.id).sort();
    assert.deepEqual(s.syms.map((x) => x.id).sort(), want, dir);
    for (const m of s.syms) for (const p of m.pins) assert.equal(p.net, net.netOf(`${m.id}:${p.id}`), `${dir} ${m.id}:${p.id}`);
    for (const e of s.ends) assert.ok(e.text && e.x >= 0 && e.y >= 0 && e.x <= s.w && e.y <= s.h, `${dir} 标号出了纸`);
    const boxes = s.syms.map((m) => (m.shape === 'mcu' || m.shape === 'box' ? [m.x, m.y, m.x + m.w, m.y + m.h] : [m.x - 30, m.y - 12, m.x + 30, m.y + 12]));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const [a, b] = [boxes[i], boxes[j]]; assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${dir}：${s.syms[i].id} 和 ${s.syms[j].id} 叠在一起`); }
  }
});
