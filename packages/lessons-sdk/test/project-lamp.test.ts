// 项目「调光小台灯」：从空板做起，一步加一样东西。每一步：开局不过关，标准接法过关；学生换一种同样对的接法也要过关
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const DIRS = ['66-lamp-light', '67-lamp-switch', '68-lamp-two', '69-lamp-knob', '70-lamp-pilot'];
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)) });
const run = (L: any, diagram: any) => runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);

test('每一步：开局（上一步的成品）不过关，这一步的标准接法过关；每一步的开局就是上一步的标准接法', () => {
  DIRS.forEach((dir, i) => {
    const L = load(dir), a = run(L, L.start), b = run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    for (const b of L.lesson.box) assert.ok(defs[b.part], dir + ' 元件盒里有不认识的元件 ' + b.part);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')} → 标准接法 ${b.checks.map((c: any) => c.detail).join('；')}`);
  });
});

test('第 1 步：灯放了两次、名字变成 led2，也认；灯插反了不亮', () => {
  const L = load(DIRS[0]), d = clone(L.lesson.target); part(d, 'led1').id = 'led2';
  assert.equal(run(L, d).pass, true, why(run(L, d)));
  const r = clone(L.lesson.target); const at = part(r, 'led1').at; [at.A, at.K] = [at.K, at.A];
  assert.equal(passed(run(L, r), 'lit'), false, why(run(L, r)));
});

test('第 2 步：开关用中间脚和左脚也算对；开关没串在路上不算', () => {
  const L = load(DIRS[1]), left = clone(L.lesson.target); wire(left, 'w3').from = 'bb:b3';
  const a = run(L, left); assert.equal(a.pass, true, '用左脚：' + why(a));
  const by = clone(L.lesson.target); wire(by, 'w1').to = 'bb:a8'; wire(by, 'w3').from = 'bb:b4';     // 红线还直接接电阻，开关只是挂在旁边
  const b = run(L, by); assert.equal(passed(b, 'off'), false, '开关被绕过：' + why(b));
});

test('第 3 步：两颗灯共用一只电阻都变暗，不过关；第二路直接接电源轨，开关管不住，不过关', () => {
  const L = load(DIRS[2]), share = clone(L.lesson.target);
  share.parts = share.parts.filter((p: any) => p.id !== 'r2'); share.wires = share.wires.filter((w: any) => w.id !== 'w4'); part(share, 'led2').at = { A: 'bb:e12', K: 'bb:e14' }; wire(share, 'w5').from = 'bb:a14';
  const a = run(L, share); assert.equal(passed(a, 'bright'), false, '共用电阻：' + why(a)); assert.equal(passed(a, 'safe'), true, why(a));
  const rail = clone(L.lesson.target); wire(rail, 'w4').from = 'bb:bp.12';
  const b = run(L, rail); assert.equal(passed(b, 'off'), false, '绕过开关：' + why(b));
  console.log('   共用电阻：' + a.checks.filter((c: any) => c.promise === 'bright').map((c: any) => c.detail).join('；'));
});

test('第 4 步：旋钮用另一头和中间脚也算对；只接两头不算；旋钮没串进去不算', () => {
  const L = load(DIRS[3]), other = clone(L.lesson.target); wire(other, 'w3').to = 'bb:a24';
  const a = run(L, other); assert.equal(a.pass, true, '用另一头：' + why(a));
  const ends = clone(L.lesson.target); wire(ends, 'w6').from = 'bb:a24';
  const b = run(L, ends); assert.equal(passed(b, 'dim'), false, '只接两头：' + why(b));
  const c = run(L, L.start); assert.equal(passed(c, 'dim'), false, '没有旋钮：' + why(c));
  console.log('   只接两头：' + b.checks.find((q: any) => q.promise === 'dim').detail);
});

test('第 5 步：台灯和指示灯换到开关的另一边也算对；红灯先放、名字排在白灯前面也认；指示灯直接接电源轨不算；指示灯配 100Ω 不算', () => {
  const L = load(DIRS[4]), swap = clone(L.lesson.target); wire(swap, 'w3').from = 'bb:b3'; wire(swap, 'w7').from = 'bb:b5';
  const a = run(L, swap); assert.equal(a.pass, true, '两边对调：' + why(a));
  const names = clone(L.lesson.target); part(names, 'led2').id = 'ledx'; part(names, 'led3').id = 'led2'; part(names, 'ledx').id = 'led3';
  const b = run(L, names); assert.equal(b.pass, true, '红灯叫 led2：' + why(b));
  const rail = clone(L.lesson.target); wire(rail, 'w7').from = 'bb:bp.20';
  const c = run(L, rail); assert.equal(passed(c, 'lamp'), false, '指示灯直接接电源轨：' + why(c));
  const hot = clone(L.lesson.target); part(hot, 'r3').attrs.ohms = 100;
  const d = run(L, hot); assert.equal(d.pass, false, '指示灯配 100Ω：' + why(d));
  const none = run(L, L.start);
  console.log('   还没加指示灯：' + none.checks.filter((q: any) => !q.pass).map((q: any) => q.detail).join('；') + '\n   配 100Ω：' + d.checks.filter((q: any) => !q.pass).map((q: any) => q.detail).join('；'));
});
