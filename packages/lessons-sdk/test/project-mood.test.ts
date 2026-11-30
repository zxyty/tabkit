// 项目「调色氛围灯」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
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
const DIRS = ["96-mood-red","97-mood-three","98-mood-knob","99-mood-button","100-mood-night"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('调色氛围灯：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('调色氛围灯 第 1 步：公共负极没接地不亮；不串电阻会烧', { skip }, async () => {
  const L = load(DIRS[0]), open = drop(clone(L.lesson.target), 'w1');
  const a = await run(L, open); assert.equal(passed(a, 'red'), false, why(a));
  const bare = drop(clone(L.lesson.target), 'r1', 'w3'); wire(bare, 'w2').to = 'bb:a10';
  const b = await run(L, bare); assert.equal(b.pass, false, '没串电阻：' + why(b));
  console.log('   没串电阻：' + b.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('调色氛围灯 第 2 步：绿和蓝的线接反了，不过关；电阻直接插在上半边（和灯同一列）也算对', { skip }, async () => {
  const L = load(DIRS[1]), cross = clone(L.lesson.target); wire(cross, 'w5').to = 'bb:a13'; wire(cross, 'w7').to = 'bb:a12';
  const a = await run(L, cross); assert.equal(passed(a, 'g'), false, why(a)); assert.equal(passed(a, 'r'), true, why(a)); assert.equal(passed(a, 'w'), true, why(a));
  const up = clone(L.lesson.target); part(up, 'r1').at = { 1: 'bb:d6', 2: 'bb:d10' }; wire(up, 'w2').to = 'bb:a6'; drop(up, 'w3');
  const b = await run(L, up); assert.equal(b.pass, true, '电阻在上半边：' + why(b));
});
test('调色氛围灯 第 3 步：旋钮两头对调也算对；中间脚没接 A0 不过关', { skip }, async () => {
  const L = load(DIRS[2]), flip = clone(L.lesson.target); wire(flip, 'w8').to = 'bb:a22'; wire(flip, 'w10').from = 'bb:a20';
  const a = await run(L, flip); assert.equal(a.pass, true, '两头对调：' + why(a));
  const open = drop(clone(L.lesson.target), 'w9');
  const b = await run(L, open); assert.equal(b.pass, false, '中间脚没接：' + why(b));
});
test('调色氛围灯 第 5 步：光敏电阻和 10kΩ 放反了，白天亮晚上灭，不过关；放在上半边别处也算对', { skip }, async () => {
  const L = load(DIRS[4]), swap = clone(L.lesson.target); wire(swap, 'w13').to = 'bb:j28'; wire(swap, 'w15').from = 'bb:j23';
  const a = await run(L, swap); assert.equal(passed(a, 'day'), false, why(a)); assert.equal(passed(a, 'night'), false, why(a));
  const up = clone(L.lesson.target); part(up, 'ldr1').at = { 1: 'bb:c2', 2: 'bb:c3' }; part(up, 'r4').at = { 1: 'bb:d3', 2: 'bb:d7' }; wire(up, 'w13').to = 'bb:a2'; wire(up, 'w14').to = 'bb:a3'; wire(up, 'w15').from = 'bb:a7';
  const b = await run(L, up); assert.equal(b.pass, true, '放在上半边：' + why(b));
});
