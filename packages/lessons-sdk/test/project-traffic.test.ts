// 项目「红绿灯」：Arduino Uno，从空板做起，程序每一步都是写好的。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const DIRS = ['71-traffic-red', '72-traffic-three', '73-traffic-button', '74-traffic-walk', '75-traffic-both'];
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`) });
const hexOf = new Map<string, string>();
async function run(L: any, diagram: any) {
  if (!hexOf.has(L.code)) { const c = await compile(L.code); assert.equal(c.ok, true, c.text); hexOf.set(L.code, c.hex); }
  return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: { hex: hexOf.get(L.code)!, source: L.code, file: 'sketch.ino' } });
}
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);

test('每一步：开局（上一步的成品）不过关，这一步的标准接法过关；每一步的开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
  }
});

test('第 1 步：没接电阻，灯会烧，不过关；线接到 11 号脚，灯不亮', { skip }, async () => {
  const L = load(DIRS[0]), bare = clone(L.lesson.target); bare.parts = bare.parts.filter((p: any) => p.id !== 'r1'); wire(bare, 'w2').to = 'bb:a8';
  const a = await run(L, bare); assert.equal(a.pass, false, '没接电阻：' + why(a));
  const pin = clone(L.lesson.target); wire(pin, 'w2').from = 'uno:D11';
  const b = await run(L, pin); assert.equal(passed(b, 'blink'), false, '接到 11 号脚：' + why(b));
  console.log('   没接电阻：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});

test('第 2 步：灯是按颜色认的，先放哪盏都行；红绿两盏的线接反了，顺序不对，不过关', { skip }, async () => {
  const L = load(DIRS[1]), names = clone(L.lesson.target); part(names, 'led2').id = 'x'; part(names, 'led3').id = 'led2'; part(names, 'x').id = 'led3';     // 绿灯叫 led2、黄灯叫 led3
  const a = await run(L, names); assert.equal(a.pass, true, '名字换了：' + why(a));
  const cross = clone(L.lesson.target); wire(cross, 'w2').from = 'uno:D8'; wire(cross, 'w6').from = 'uno:D10';
  const b = await run(L, cross); assert.equal(passed(b, 'green'), false, '红绿接反：' + why(b)); assert.equal(passed(b, 'safe'), true, why(b));
});

test('第 3 步：按钮另一侧接到 5V，按了没反应；2 号脚直接接地，没按就自己变灯', { skip }, async () => {
  const L = load(DIRS[2]), v5 = clone(L.lesson.target); wire(v5, 'w9').to = 'uno:5V';
  const a = await run(L, v5); assert.equal(passed(a, 'cross'), false, '接 5V：' + why(a)); assert.equal(passed(a, 'wait'), true, why(a));
  const gnd = clone(L.lesson.target); wire(gnd, 'w9').from = 'bb:b27';
  const b = await run(L, gnd); assert.equal(passed(b, 'wait'), false, '直接接地：' + why(b));
});

test('第 4 步：行人灯放在上半边别的位置也算对；接到 6 号脚不亮', { skip }, async () => {
  const L = load(DIRS[3]), up = clone(L.lesson.target); part(up, 'r4').at = { 1: 'bb:e12', 2: 'bb:e8' }; part(up, 'led4').at = { A: 'bb:b8', K: 'bb:b9' }; wire(up, 'w10').to = 'bb:b12'; wire(up, 'w11').from = 'bb:b9';     // 故意接错一次：和黄灯、红灯挤在一起
  const a = await run(L, up); assert.equal(a.pass, false, '和别的灯串了：' + why(a));
  const other = clone(L.lesson.target); part(other, 'r4').at = { 1: 'bb:g20', 2: 'bb:g24' }; part(other, 'led4').at = { A: 'bb:h24', K: 'bb:h25' }; wire(other, 'w10').to = 'bb:j20'; wire(other, 'w11').from = 'bb:j25';
  const b = await run(L, other); assert.equal(b.pass, true, '换个位置：' + why(b));
  const pin = clone(L.lesson.target); wire(pin, 'w10').from = 'uno:D6';
  const c = await run(L, pin); assert.equal(passed(c, 'walk'), false, '接到 6 号脚：' + why(c));
});

test('第 5 步：第二个按钮放在别处、并在同一列上也算对；两个按钮串起来不算；第二个按钮两根线落在同一侧会让灯自己变', { skip }, async () => {
  const L = load(DIRS[4]), other = clone(L.lesson.target); part(other, 'btn2').at = { '1a': 'bb:e13', '1b': 'bb:f13', '2a': 'bb:e15', '2b': 'bb:f15' }; wire(other, 'w12').from = 'bb:j13'; wire(other, 'w12').to = 'bb:c27'; wire(other, 'w13').from = 'bb:j15';
  const a = await run(L, other); assert.equal(a.pass, true, '放在下半边：' + why(a));
  const series = clone(L.lesson.target); wire(series, 'w9').to = 'bb:b1'; wire(series, 'w12').from = 'bb:b3'; wire(series, 'w12').to = 'bb:bn.20'; series.wires = series.wires.filter((w: any) => w.id !== 'w13');     // 2 号脚 → 按钮一 → 按钮二 → 地
  const b = await run(L, series); assert.equal(b.pass, false, '串起来：' + why(b));
  const same = clone(L.lesson.target); wire(same, 'w13').from = 'bb:b1';
  const c = await run(L, same); assert.equal(passed(c, 'wait'), false, '两根线在同一侧：' + why(c));
  console.log('   串起来：' + b.checks.filter((q: any) => !q.pass).map((q: any) => q.detail).join('；'));
});
