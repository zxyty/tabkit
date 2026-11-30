// 项目「温控小风扇」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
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
const DIRS = ["101-fan-temp","102-fan-motor","103-fan-diode","104-fan-knob","105-fan-light"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('温控小风扇：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('温控小风扇 第 1 步：热敏电阻和 10kΩ 放反了，温度不对；放在别处也算对', { skip }, async () => {
  const L = load(DIRS[0]), swap = clone(L.lesson.target); wire(swap, 'w1').to = 'bb:a8'; wire(swap, 'w3').from = 'bb:a3';
  const a = await run(L, swap); assert.equal(passed(a, 'temp'), false, why(a));
  const other = clone(L.lesson.target); part(other, 'ntc1').at = { 1: 'bb:g14', 2: 'bb:g15' }; part(other, 'r1').at = { 1: 'bb:h15', 2: 'bb:h19' }; wire(other, 'w1').to = 'bb:j14'; wire(other, 'w2').to = 'bb:j15'; wire(other, 'w3').from = 'bb:j19';
  const b = await run(L, other); assert.equal(b.pass, true, '换个位置：' + why(b));
  console.log('   放反：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('温控小风扇 第 2 步：马达黑线直接接地，一直转，不过关；电池负极没和开发板共地，风扇不转', { skip }, async () => {
  const L = load(DIRS[1]), always = clone(L.lesson.target); wire(always, 'w5').to = 'bb:bn.20';
  const a = await run(L, always); assert.equal(passed(a, 'off'), false, why(a));
  const apart = clone(L.lesson.target); wire(apart, 'wg').to = 'bb:tn.1'; wire(apart, 'w3').to = 'bb:tn.8';
  const b = await run(L, apart); assert.equal(passed(b, 'on'), false, '没共地：' + why(b));
});
test('温控小风扇 第 3 步：二极管接反，不过关', { skip }, async () => {
  const L = load(DIRS[2]), rev = clone(L.lesson.target); part(rev, 'd1').at = { A: 'bb:e25', K: 'bb:e21' };
  const a = await run(L, rev); assert.equal(a.pass, false, why(a));
  console.log('   二极管接反：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('温控小风扇 第 4 步：旋钮两头对调也算对', { skip }, async () => {
  const L = load(DIRS[3]), flip = clone(L.lesson.target); wire(flip, 'w9').to = 'bb:j5'; wire(flip, 'w11').from = 'bb:j3';
  const a = await run(L, flip); assert.equal(a.pass, true, '两头对调：' + why(a));
});
test('温控小风扇 第 5 步：绿灯接在 9 号脚上，加重了引脚的负担，不过关；短脚直接接地会一直亮', { skip }, async () => {
  const L = load(DIRS[4]), pin = clone(L.lesson.target); part(pin, 'r3').attrs.ohms = 220; wire(pin, 'w12').from = 'bb:b17'; wire(pin, 'w13').to = 'bb:bn.25';
  const a = await run(L, pin); assert.equal(passed(a, 'pin'), false, '接在 9 号脚：' + why(a));
  const gnd = clone(L.lesson.target); wire(gnd, 'w13').to = 'bb:bn.25';
  const b = await run(L, gnd); assert.equal(passed(b, 'dark'), false, '短脚接地：' + why(b));
});
