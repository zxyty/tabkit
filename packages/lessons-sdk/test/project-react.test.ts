// 项目「反应力比赛」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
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
const DIRS = ["81-react-signal","82-react-one","83-react-two","84-react-beep","85-react-ready"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('反应力比赛：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('反应力比赛 第 2 步：按钮另一侧接 5V，按了没反应；红灯接到 11 号脚不亮', { skip }, async () => {
  const L = load(DIRS[1]), v5 = clone(L.lesson.target); wire(v5, 'w4').to = 'uno:5V';
  const a = await run(L, v5); assert.equal(passed(a, 'win'), false, why(a));
  const pin = clone(L.lesson.target); wire(pin, 'w5').from = 'uno:D11';
  const b = await run(L, pin); assert.equal(passed(b, 'win'), false, why(b));
});
test('反应力比赛 第 3 步：灯按颜色认，先放哪盏都行；两个按钮的线接反了，不过关', { skip }, async () => {
  const L = load(DIRS[2]), names = clone(L.lesson.target); part(names, 'led2').id = 'x'; part(names, 'led3').id = 'led2'; part(names, 'x').id = 'led3';
  const a = await run(L, names); assert.equal(a.pass, true, '名字换了：' + why(a));
  const cross = clone(L.lesson.target); wire(cross, 'w3').from = 'uno:D3'; wire(cross, 'w7').from = 'uno:D2';
  const b = await run(L, cross); assert.equal(passed(b, 'p1'), false, '按钮接反：' + why(b)); assert.equal(passed(b, 'safe'), true, why(b));
});
test('反应力比赛 第 4 步：蜂鸣器直接接在 6 号脚上会响，但引脚超载，不过关；蜂鸣器负极直接接地会一直响', { skip }, async () => {
  const L = load(DIRS[3]), direct = drop(clone(L.lesson.target), 'q1', 'r4', 'w12', 'w13'); wire(direct, 'w11').from = 'uno:D6'; direct.wires = direct.wires.filter((w: any) => w.id !== 'w14'); direct.wires.push({ id: 'x', from: 'bb:a29', to: 'bb:bn.28', color: '#000' });
  const a = await run(L, direct); assert.equal(passed(a, 'beep'), true, why(a)); assert.equal(passed(a, 'pin'), false, '直接接引脚：' + why(a));
  const always = clone(L.lesson.target); wire(always, 'w12').to = 'bb:bn.25';
  const b = await run(L, always); assert.equal(passed(b, 'quiet'), false, '负极直接接地：' + why(b));
  console.log('   直接接引脚：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('反应力比赛 第 5 步：预备灯放在别处、从 5V 那一列取电也算对；和黄灯并排接（短脚接地）不算', { skip }, async () => {
  const L = load(DIRS[4]), other = clone(L.lesson.target); part(other, 'r5').at = { 1: 'bb:g3', 2: 'bb:g7' }; part(other, 'led4').at = { A: 'bb:h7', K: 'bb:h8' }; wire(other, 'w15').from = 'bb:e26'; wire(other, 'w15').to = 'bb:f3'; wire(other, 'w16').from = 'bb:f8'; wire(other, 'w16').to = 'bb:e4';
  const a = await run(L, other); assert.equal(a.pass, true, '换个位置：' + why(a));
  const par = clone(L.lesson.target); wire(par, 'w15').from = 'bb:b4'; wire(par, 'w16').to = 'bb:bn.6';
  const b = await run(L, par); assert.equal(passed(b, 'ready'), false, '和黄灯并排：' + why(b));
});
