// 项目「感应垃圾桶」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
import { compile, available } from '../../../apps/server/arduino.mjs';
const skip = !available() && '没有 Arduino 工具链';
const hexOf = new Map<string, string>();
const fwOf = async (L: any) => { if (!hexOf.has(L.code)) { const c = await compile(L.code); assert.equal(c.ok, true, c.text); hexOf.set(L.code, c.hex); } return { hex: hexOf.get(L.code)!, source: L.code, file: 'sketch.ino' }; };
const DIRS = ["91-bin-lid","92-bin-sense","93-bin-light","94-bin-button","95-bin-lamp"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('感应垃圾桶：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('感应垃圾桶 第 1 步：信号线接到 10 号脚不动；舵机放在别处也算对', { skip }, async () => {
  const L = load(DIRS[0]), pin = clone(L.lesson.target); wire(pin, 'w3').from = 'uno:D10';
  const a = await run(L, pin); assert.equal(passed(a, 'swing'), false, why(a));
  const other = clone(L.lesson.target); part(other, 'servo1').at = { GND: 'bb:h20', VCC: 'bb:h21', SIG: 'bb:h22' }; wire(other, 'w1').to = 'bb:j20'; wire(other, 'w2').to = 'bb:j21'; wire(other, 'w3').to = 'bb:j22';
  const b = await run(L, other); assert.equal(b.pass, true, '换个位置：' + why(b));
  console.log('   接到 10 号脚：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('感应垃圾桶 第 2 步：Trig 和 Echo 接反，盖子不开', { skip }, async () => {
  const L = load(DIRS[1]), cross = clone(L.lesson.target); wire(cross, 'w5').from = 'uno:D6'; wire(cross, 'w6').from = 'uno:D7';
  const a = await run(L, cross); assert.equal(passed(a, 'open'), false, why(a)); assert.equal(passed(a, 'closed'), true, why(a));
});
test('感应垃圾桶 第 4 步：2 号脚直接接地，盖子一直不关', { skip }, async () => {
  const L = load(DIRS[3]), gnd = clone(L.lesson.target); wire(gnd, 'w11').from = 'bb:b20';
  const a = await run(L, gnd); assert.equal(passed(a, 'back'), false, why(a));
});
test('感应垃圾桶 第 5 步：白灯直接和绿灯并排挂在 4 号脚上，引脚超载，不过关；三极管这一组放在上半边也算对', { skip }, async () => {
  const L = load(DIRS[4]), par = clone(load(DIRS[3]).lesson.target); par.parts.push({ id: 'r3', type: 'resistor', attrs: { ohms: 220 }, at: { 1: 'bb:h12', 2: 'bb:h16' } }, { id: 'led2', type: 'led-5mm', attrs: { color: 'white' }, at: { A: 'bb:i16', K: 'bb:i17' } });
  par.wires.push({ id: 'x', from: 'bb:b12', to: 'bb:j12', color: '#000' }, { id: 'y', from: 'bb:j17', to: 'bb:bn.18', color: '#000' });
  const a = await run(L, par); assert.equal(passed(a, 'lamp'), true, why(a)); assert.equal(passed(a, 'bright'), false, '并排：' + why(a));
  const strong = clone(par); part(strong, 'r3').attrs.ohms = 47;
  const c = await run(L, strong); assert.equal(passed(c, 'pin'), false, '并排、换小电阻：' + why(c));
  const up = clone(L.lesson.target); part(up, 'q1').at = { E: 'bb:c24', B: 'bb:c25', C: 'bb:c26' }; part(up, 'r2').at = { 1: 'bb:d25', 2: 'bb:d29' }; wire(up, 'w12').to = 'bb:a29'; wire(up, 'w14').to = 'bb:a26'; wire(up, 'w15').from = 'bb:a24';
  const b = await run(L, up); assert.equal(b.pass, true, '放在上半边：' + why(b));
  console.log('   并排：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
