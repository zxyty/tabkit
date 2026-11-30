// 项目「天黑自动亮的灯」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = false; const fwOf = async (_L: any) => undefined;
const DIRS = ["76-dusk-light","77-dusk-transistor","78-dusk-sensor","79-dusk-knob","80-dusk-override"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: '', files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('天黑自动亮的灯：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('天黑自动亮的灯 第 2 步：只把按键串在灯那一圈里（没用三极管），不过关；基极不串电阻，三极管会坏', async () => {
  const L = load(DIRS[1]), series = clone(load(DIRS[0]).lesson.target); series.parts.push(part(L.lesson.target, 'btn1')); wire(series, 'w2').to = 'bb:a23'; series.wires.push({ id: 'x', from: 'bb:a25', to: 'bb:bn.20', color: '#000' });
  const a = await run(L, series); assert.equal(passed(a, 'on'), true, why(a)); assert.equal(passed(a, 'small'), false, '按键串在灯路上：' + why(a));
  const bare = drop(clone(L.lesson.target), 'r2'); wire(bare, 'w4').from = 'bb:b17';
  const b = await run(L, bare); assert.equal(b.pass, false, '基极没串电阻：' + why(b));
  console.log('   没串电阻：' + b.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('天黑自动亮的灯 第 3 步：按键留在板上、用一根线跨过它也算对；光敏电阻和 33kΩ 对调，白天亮晚上灭，不过关', async () => {
  const L = load(DIRS[2]), keep = clone(L.lesson.target); keep.parts.push(part(load(DIRS[1]).lesson.target, 'btn1')); wire(keep, 'w4').to = 'bb:b23'; keep.wires.push({ id: 'x', from: 'bb:c23', to: 'bb:c25', color: '#000' });
  const a = await run(L, keep); assert.equal(a.pass, true, '按键留着：' + why(a));
  const swap = clone(L.lesson.target); wire(swap, 'w7').to = 'bb:bp.26'; wire(swap, 'w4').to = 'bb:bn.24'; swap.wires = swap.wires.filter((w: any) => w.id !== 'w5');
  const b = await run(L, swap); assert.equal(b.pass, false, '对调：' + why(b));
});
test('天黑自动亮的灯 第 4 步：旋钮用另一头和中间脚、放在别处也算对；旋钮接成两头（拧不动）不过关', async () => {
  const L = load(DIRS[3]), other = clone(L.lesson.target); part(other, 'pot1').at = { A: 'bb:h5', W: 'bb:i6', B: 'bb:h7' }; wire(other, 'w7').to = 'bb:j7'; wire(other, 'w8').from = 'bb:j6';
  const a = await run(L, other); assert.equal(a.pass, true, '用另一头：' + why(a));
  const ends = clone(L.lesson.target); wire(ends, 'w8').from = 'bb:a3';
  const b = await run(L, ends); assert.equal(b.pass, false, '接成两头：' + why(b));
});
test('天黑自动亮的灯 第 5 步：开关接在灯的短脚那一列、用另一只边脚也算对；开关串进去成了总开关，不过关', async () => {
  const L = load(DIRS[4]), other = clone(L.lesson.target); wire(other, 'w9').to = 'bb:b13'; wire(other, 'w10').from = 'bb:a6';
  const a = await run(L, other); assert.equal(a.pass, true, '另一只边脚：' + why(a));
  const series = clone(L.lesson.target); wire(series, 'w2').to = 'bb:b5'; wire(series, 'w9').from = 'bb:a4'; series.wires = series.wires.filter((w: any) => w.id !== 'w10');
  const b = await run(L, series); assert.equal(b.pass, false, '串进去：' + why(b));
});
