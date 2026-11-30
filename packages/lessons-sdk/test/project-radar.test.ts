// 项目「倒车雷达」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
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
const DIRS = ["86-radar-measure","87-radar-lights","88-radar-beep","89-radar-knob","90-radar-mute"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('倒车雷达：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('倒车雷达 第 1 步：Trig 和 Echo 接反了读数是 0；模块放在别处也算对', { skip }, async () => {
  const L = load(DIRS[0]), cross = clone(L.lesson.target); wire(cross, 'w2').from = 'uno:D6'; wire(cross, 'w3').from = 'uno:D7';
  const a = await run(L, cross); assert.equal(passed(a, 'dist'), false, why(a));
  const other = clone(L.lesson.target); part(other, 'sonar1').at = { VCC: 'bb:c20', TRIG: 'bb:c21', ECHO: 'bb:c22', GND: 'bb:c23' }; wire(other, 'w1').to = 'bb:a20'; wire(other, 'w2').to = 'bb:a21'; wire(other, 'w3').to = 'bb:a22'; wire(other, 'w4').from = 'bb:a23';
  const b = await run(L, other); assert.equal(b.pass, true, '换个位置：' + why(b));
  console.log('   接反：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('倒车雷达 第 2 步：红绿两盏的线接反了，不过关', { skip }, async () => {
  const L = load(DIRS[1]), cross = clone(L.lesson.target); wire(cross, 'w5').from = 'uno:D8'; wire(cross, 'w9').from = 'uno:D10';
  const a = await run(L, cross); assert.equal(passed(a, 'green'), false, why(a)); assert.equal(passed(a, 'yellow'), true, why(a));
});
test('倒车雷达 第 3 步：蜂鸣器直接接在 5 号脚上，引脚超载，不过关', { skip }, async () => {
  const L = load(DIRS[2]), direct = drop(clone(L.lesson.target), 'q1', 'r4', 'w12', 'w13', 'w14'); wire(direct, 'w11').from = 'uno:D5'; direct.wires.push({ id: 'x', from: 'bb:j13', to: 'bb:bn.13', color: '#000' });
  const a = await run(L, direct); assert.equal(passed(a, 'pin'), false, why(a)); assert.equal(passed(a, 'long'), true, why(a));
});
test('倒车雷达 第 4 步：旋钮两头对调也算对（哪头接地由自己定）；中间脚没接 A0 不过关', { skip }, async () => {
  const L = load(DIRS[3]), flip = clone(L.lesson.target); wire(flip, 'w15').to = 'bb:j18'; wire(flip, 'w17').from = 'bb:j16';
  const a = await run(L, flip); assert.equal(a.pass, true, '两头对调：' + why(a));
  const open = drop(clone(L.lesson.target), 'w16');
  const b = await run(L, open); assert.equal(b.pass, false, '中间脚没接：' + why(b));
});
test('倒车雷达 第 5 步：开关串在蜂鸣器负极那一段也算对；串在红灯的路上不算', { skip }, async () => {
  const L = load(DIRS[4]), neg = clone(load(DIRS[3]).lesson.target); neg.parts.push(part(L.lesson.target, 'sw1')); wire(neg, 'w12').to = 'bb:j21'; neg.wires.push({ id: 'x', from: 'bb:j22', to: 'bb:j5', color: '#000' });
  const a = await run(L, neg); assert.equal(a.pass, true, '串在负极：' + why(a));
  const lamp = clone(load(DIRS[3]).lesson.target); lamp.parts.push(part(L.lesson.target, 'sw1')); wire(lamp, 'w10').to = 'bb:j21'; lamp.wires.push({ id: 'x', from: 'bb:j22', to: 'bb:bn.22', color: '#000' });
  const b = await run(L, lamp); assert.equal(b.pass, false, '串在红灯上：' + why(b));
});
