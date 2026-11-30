// 项目「有人经过发通知」：从空板做起。每一步：开局不过关，标准接法过关；换一种同样对的接法也过关，典型错法过不了
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
import { existsSync } from 'node:fs';
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有 ESP32 固件';
const bin = have ? { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)) } : null;
const fwOf = async (L: any) => ({ ...bin!, code: L.code, source: L.code, file: 'main.py', files: L.files });
const DIRS = ["106-notify-online","107-notify-sense","108-notify-arm","109-notify-beep","110-notify-two"];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/main.py`), files: Object.fromEntries(Object.entries(lesson.start.files ?? {}).map(([f, q]) => [f, read(`lessons/${dir}/${q}`)])) }; };
async function run(L: any, diagram: any) { return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: await fwOf(L) as any }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const clone = (x: any) => JSON.parse(JSON.stringify(x));
const wire = (d: any, id: string) => d.wires.find((w: any) => w.id === id), part = (d: any, id: string) => d.parts.find((p: any) => p.id === id);
const drop = (d: any, ...ids: string[]) => { d.parts = d.parts.filter((p: any) => !ids.includes(p.id)); d.wires = d.wires.filter((w: any) => !ids.includes(w.id)); return d; };

test('有人经过发通知：每一步开局（上一步的成品）不过关，标准接法过关；开局就是上一步的标准接法', { skip }, async () => {
  for (const [i, dir] of DIRS.entries()) {
    const L = load(dir), a = await run(L, L.start), b = await run(L, L.lesson.target);
    assert.equal(a.pass, false, dir + ' 开局就过关了：' + why(a)); assert.equal(b.pass, true, dir + ' 标准接法没过：' + why(b));
    if (i) assert.deepEqual(L.start, load(DIRS[i - 1]).lesson.target, dir + ' 的开局和上一步的成品对不上');
    assert.equal(L.lesson.project.stage, i + 1); assert.equal(L.lesson.project.carry, true);
    console.log(`   ${dir}：开局 ${a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；')}`);
    console.log(`   ${dir}：标准 ${b.checks.map((c: any) => c.detail).join('；')}`);
  }
});

test('有人经过发通知 第 2 步：感应模块没接电源，一条都收不到；输出接到 GPIO3 也收不到', { skip }, async () => {
  const L = load(DIRS[1]), nopower = drop(clone(L.lesson.target), 'w3');
  const a = await run(L, nopower); assert.equal(passed(a, 'sent'), false, why(a));
  const pin = clone(L.lesson.target); wire(pin, 'w4').to = 'bb:j13';
  const b = await run(L, pin); assert.equal(passed(b, 'sent'), false, why(b));
  console.log('   没接电源：' + a.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；'));
});
test('有人经过发通知 第 3 步：开关用另一只边脚也算对；GPIO6 直接接地，撤防不了', { skip }, async () => {
  const L = load(DIRS[2]), other = clone(L.lesson.target); wire(other, 'w7').from = 'bb:j24';
  const a = await run(L, other); assert.equal(a.pass, true, '另一只边脚：' + why(a));
  const gnd = clone(L.lesson.target); wire(gnd, 'w6').from = 'bb:bn.24';
  const b = await run(L, gnd); assert.equal(passed(b, 'off'), false, '直接接地：' + why(b));
});
test('有人经过发通知 第 5 步：第二只模块没接输出，不过关', { skip }, async () => {
  const L = load(DIRS[4]), open = drop(clone(L.lesson.target), 'w13');
  const a = await run(L, open); assert.equal(passed(a, 'door2'), false, why(a)); assert.equal(passed(a, 'door1'), true, why(a));
});
