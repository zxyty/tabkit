// 小车和场地，以及项目「避障小车」四关。
// 车身的运动学单独测；四关用编译出来的真固件在 Uno 上跑（没有 Arduino 工具链就跳过）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { Car } from '../../devices/src/car.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const cfg = { left: 'l', right: 'r', gear: 48, wheel: 3.25, track: 13, nose: 10, width: 14, arena: [200, 120] as [number, number], start: [30, 60, 0] as [number, number, number] };

test('车身：两轮同速直走，速度 = 转速 ÷ 减速比 × 轮半径；一正一反原地转；撞墙就走不动，原地还能转', () => {
  const a = new Car(cfg); for (let k = 0; k < 1000; k++) a.step(0.001, 480, 480);
  assert.ok(Math.abs(a.x - (30 + (480 / 48) * 3.25)) < 0.01 && Math.abs(a.y - 60) < 1e-6 && Math.abs(a.deg) < 1e-6, `直走 1 秒：${a.x}, ${a.y}, ${a.deg}`);
  assert.ok(Math.abs(a.front() - (200 - a.x - 10)) < 0.01, '车头到墙：' + a.front());
  const b = new Car(cfg); for (let k = 0; k < 1000; k++) b.step(0.001, 480, -480);
  assert.ok(Math.abs(b.x - 30) < 0.01 && Math.abs(b.path) < 0.01, '原地转不该挪位置'); assert.ok(Math.abs(b.deg - (-(2 * 32.5) / 13) * (180 / Math.PI)) < 0.5, '转了 ' + b.deg);
  const c = new Car({ ...cfg, mirrored: ['r'] }); for (let k = 0; k < 500; k++) c.step(0.001, 480, 480); assert.ok(Math.abs(c.x - 30) < 0.01 && Math.abs(c.deg) > 100, '右轮对着装，同样的转向就是原地转：' + c.deg);
  const d = new Car({ ...cfg, start: [185, 60, 0] }); for (let k = 0; k < 2000; k++) d.step(0.001, 480, 480);
  assert.equal(d.hit, true); assert.ok(d.x + 10 <= 200 + 1e-6 && d.front() < 0.5, '顶在墙上：' + d.x);
  const e = new Car({ ...cfg, boxes: [[100, 40, 20, 40]] }); assert.ok(Math.abs(e.front() - 60) < 0.01, '前面有箱子：' + e.front());
});

const DIRS = ['42-car-straight', '43-car-stop', '44-car-turn', '45-car-reverse'];
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), solution: read(`lessons/${dir}/solution.ino`), wrong: read(`lessons/${dir}/wrong.ino`) });
const hexes = new Map<string, string>();
async function run(L: any, code: string, diagram = L.start, scenario = L.lesson.scenarios[0]) {
  if (!hexes.has(code)) { const c = await compile(code); assert.equal(c.ok, true, c.text); hexes.set(code, c.hex); }
  return runScenario({ lesson: L.lesson, scenario, diagram, defs, firmware: { hex: hexes.get(code)!, source: code, file: 'sketch.ino' } });
}
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);

test('小车四关：电路都一样；每关三条提示，头一条只讲方向，最后一条带「帮我改」，照着改完正好是答案', { skip }, () => {
  const all = DIRS.map(load);
  for (const L of all) {
    assert.deepEqual(L.start, all[0].start); assert.equal(L.lesson.hints.length, 3); assert.ok(!L.lesson.hints[0].fix);
    let code = L.code; for (const h of L.lesson.hints) for (const c of h.fix?.code ?? []) { assert.equal(code.split(c.find).length, 2, '程序里应该正好有一处：' + c.find); code = code.replace(c.find, () => c.replace); }
    assert.equal(code, L.solution);
  }
});

test('第 1 关：右轮对着装，同样的信号车在原地打转；程序里取反就直走；对调右马达的两根线也行；两个都取反是倒着走', { skip }, async () => {
  const L = load(DIRS[0]), a = await run(L, L.code); assert.equal(passed(a, 'go'), false, why(a)); assert.match(a.checks[0].detail, /原地打转/);
  const b = await run(L, L.solution); assert.equal(b.pass, true, why(b));
  const swapped = applyOps(L.start, [{ op: 'move_wire', wire: 'ro1', end: 'from', to: 'drvR:OB' }, { op: 'move_wire', wire: 'ro2', end: 'from', to: 'drvR:OA' }] as any).wires.length ? { ...L.start, wires: L.start.wires.map((w: any) => (w.id === 'ro1' ? { ...w, from: 'drvR:OB' } : w.id === 'ro2' ? { ...w, from: 'drvR:OA' } : w)) } : L.start;
  const c = await run(L, L.code, swapped); assert.equal(c.pass, true, '对调两根线：' + why(c));
  const d = await run(L, L.wrong); assert.equal(passed(d, 'go'), false, why(d));
  console.log('   开局：' + a.checks[0].detail + '\n   修好：' + b.checks[0].detail + '\n   对调线：' + c.checks[0].detail);
});

test('第 2 关：一秒才量一次，还没轮到下一次量就撞上了；60 毫秒量一次就停得住；把安全距离拉到 60 厘米不算修好', { skip }, async () => {
  const L = load(DIRS[1]), a = await run(L, L.code); assert.equal(passed(a, 'safe'), false, why(a));
  const b = await run(L, L.solution); assert.equal(b.pass, true, why(b));
  const c = await run(L, L.wrong); assert.equal(c.pass, false, why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b) + '\n   拉大距离：' + why(c));
});

test('第 3 关：一快一慢拐大弯，没拐过来就撞了；一正一反原地转就转得开；两个轮子都放慢也不行', { skip }, async () => {
  const L = load(DIRS[2]), a = await run(L, L.code); assert.equal(passed(a, 'safe'), false, why(a));
  const b = await run(L, L.solution); assert.equal(b.pass, true, why(b));
  const c = await run(L, L.wrong); assert.equal(c.pass, false, why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b) + '\n   一动一停：' + why(c));
});

test('第 4 关：贴着墙原地转会蹭上；先倒车再转就脱身了；只是停住不动的话哪也去不了', { skip }, async () => {
  const L = load(DIRS[3]), a = await run(L, L.code); assert.equal(a.pass, false, why(a));
  const b = await run(L, L.solution); assert.equal(b.pass, true, why(b));
  const c = await run(L, L.wrong); assert.equal(c.pass, false, why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b));
});

test('最后一关做完的程序放回前两关……第 2、3 关的情景里仍然对', { skip }, async () => {
  const all = DIRS.map(load);
  for (const early of [2]) { const r = await run(all[early], all[3].solution); assert.equal(r.pass, true, `在第 ${early + 1} 关的情景里：` + why(r)); }
  const r3 = await run(all[1], all[2].solution, all[1].start, { ...all[1].lesson.scenarios[0], expect: all[1].lesson.scenarios[0].expect.filter((e: any) => e.promise !== 'stop') }); assert.equal(r3.pass, true, '第 3 关做完的程序朝墙开过去不会撞：' + why(r3));
});
