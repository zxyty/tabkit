// 项目「密码门锁」四关。每一关测四样：开局错在该错的地方；照提示改完过关；
// 一种「看着像修好了其实没有」的改法过不了；改好的程序放回前面几关的情景里仍然对。
// 用编译出来的真固件在 Uno 上跑；没有 Arduino 工具链就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const DIRS = ['30-lock-code', '31-lock-relock', '32-lock-lockout', '33-lock-memory'];
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`), solution: read(`lessons/${dir}/solution.ino`) });
const hexes = new Map<string, string>();
async function run(L: any, code: string, scenario = L.lesson.scenarios[0]) {
  if (!hexes.has(code)) { const c = await compile(code); assert.equal(c.ok, true, c.text); hexes.set(code, c.hex); }
  return runScenario({ lesson: L.lesson, scenario, diagram: L.start, defs, firmware: { hex: hexes.get(code)!, source: code, file: 'sketch.ino' } });
}
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
/** 提示里的「帮我改代码」套上去 */
const hinted = (L: any) => { let code = L.code; for (const h of L.lesson.hints) for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '程序里找不到提示要改的那一段'); code = code.replace(c.find, c.replace); } return code; };

test('门锁四关：电路都一样；提示改出来的程序就是做完的样子；下一关的开局是在上一关做完的基础上加的', { skip }, () => {
  const all = DIRS.map(load);
  for (const L of all) { assert.deepEqual(L.start, all[0].start); assert.equal(hinted(L).split('\n').slice(1).join('\n'), L.solution.split('\n').slice(1).join('\n')); }
  assert.equal(all[3].code.split('\n').slice(1).join('\n'), all[2].solution.split('\n').slice(1).join('\n'), '第 4 关从第 3 关做完的程序开始');
});

test('第 1 关：按对一位走一位、按错不退，夹着别的键也能开；收满四个再比就对了；每次按键都清零则永远开不了', { skip }, async () => {
  const L = load(DIRS[0]), a = await run(L, L.code);
  assert.equal(passed(a, 'wrong'), false, why(a)); assert.equal(passed(a, 'power'), true, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const b = await run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  const bad = L.code.replace('  if (key == CODE[pos]) {', '  pos = 0;\n  if (key == CODE[pos]) {'), c = await run(L, bad); assert.equal(passed(c, 'right'), false, '每次都清零应该开不了：' + why(c));
  console.log('   开局：' + a.checks[0].detail + '\n   修好：' + why(b));
});

test('第 2 关：用 delay 等的时候按键没反应；改成记时间以后，按一下就锁、不按 2 秒自己锁、还能再开', { skip }, async () => {
  const L = load(DIRS[1]), a = await run(L, L.code);
  assert.equal(passed(a, 'manual'), false, why(a)); assert.equal(passed(a, 'auto'), true, why(a)); assert.equal(passed(a, 'again'), true, why(a));
  const b = await run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  // 只把 delay 缩短成 0.3 秒：门几乎一开就关，第二次开门那一刻也看不到它开着
  const bad = L.code.replace('delay(2000);', 'delay(300);'), c = await run(L, bad); assert.equal(c.pass, false, '缩短 delay 不算修好：' + why(c));
  console.log('   开局：' + a.checks.find((x: any) => !x.pass).detail);
});

test('第 3 关：开过门不清零，错两次、开一次、再错一次就被锁死；清零以后连错三次才锁，锁死时按对也不开，过后恢复', { skip }, async () => {
  const L = load(DIRS[2]), a = await run(L, L.code);
  assert.equal(passed(a, 'forgive'), false, why(a));
  const b = await run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  // 每错一组都清零：永远锁不死
  const bad = hinted(L).replace('      wrong++;\n', '      wrong = 0;\n'), c = await run(L, bad); assert.equal(passed(c, 'lock'), false, '锁不死：' + why(c));
  console.log('   修好：' + why(b));
});

test('第 4 关：次数在内存里，拔一下电就清零；存进 EEPROM 以后断电也记得；不认 255 的话全新的板子开机就锁死', { skip }, async () => {
  const L = load(DIRS[3]), a = await run(L, L.code);
  assert.equal(passed(a, 'remember'), false, why(a)); assert.equal(passed(a, 'deny'), false, why(a)); assert.equal(passed(a, 'fresh'), true, why(a));
  assert.deepEqual((a.events.filter((e: any) => e.kind === 'power') as any[]).map((e) => [+e.t.toFixed(1), e.on]), [[3, false], [3.5, true]], '情景里真的断了半秒电');
  const b = await run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  const half = await run(L, read('lessons/33-lock-memory/half.ino')); assert.equal(passed(half, 'fresh'), false, '不认 255：' + why(half));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b));
});

test('后面几关做完的程序，放回前面几关的情景里仍然对', { skip }, async () => {
  const all = DIRS.map(load);
  for (let late = 1; late < all.length; late++) for (let early = 0; early < late; early++) {
    const r = await run(all[early], all[late].solution); assert.equal(r.pass, true, `第 ${late + 1} 关做完的程序在第 ${early + 1} 关的情景里：` + why(r));
  }
});

test('第 5 关：换成 4×4 键盘。列线接反时按 2580 认成 369#，门不开；改对以后开门；前几关的规矩还在：连错三组锁死，锁死时按对也不开，开了门 2 秒自己锁', { skip }, async () => {
  const L = load('52-lock-keypad'), said = (r: any) => r.serial.map((s: any) => s.text).join(' '), a = await run(L, L.code);
  assert.equal(passed(a, 'open'), false, why(a)); assert.equal(passed(a, 'echo'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a)); assert.equal(said(a), 'key 3 key 6 key 9 key #');
  assert.equal(hinted(L), L.solution); const b = await run(L, L.solution); assert.equal(b.pass, true, why(b)); assert.equal(said(b), 'key 2 key 5 key 8 key 0');
  // 不改程序、把四根列线照程序的顺序重新插，也对
  const rewired = { ...L.start, wires: L.start.wires.map((w: any) => (/^kc\d$/.test(w.id) ? { ...w, from: 'uno:D' + (1 + +w.id[2]) } : w)) };
  const c = await run({ ...L, start: rewired }, L.code); assert.equal(c.pass, true, '改线：' + why(c));
  const keys = (list: string, t0 = 0.5) => [...list].map((k, i) => ({ at: t0 + i * 0.3, press: 'kp1#' + k, for: 0.12 }));
  const lock = await run(L, L.solution, { ...L.lesson.scenarios[0], run: 9, steps: [...keys('111122223333'), ...keys('2580', 4.6)], expect: [{ promise: 'open', active: 'ledr', at: 4.4, name: '红灯' }, { promise: 'open', servo_at: { id: 'sv1', at: [[6.2, 0]], tolerance: 6 } }, { promise: 'alive', damaged: [] }] });
  assert.equal(lock.pass, true, '连错三组锁死：' + why(lock));
  const relock = await run(L, L.solution, { ...L.lesson.scenarios[0], run: 6, expect: [{ promise: 'open', servo_at: { id: 'sv1', at: [[2.9, 90], [5.6, 0]], tolerance: 6 } }] }); assert.equal(relock.pass, true, '2 秒后自己锁：' + why(relock));
  console.log('   接反：' + said(a) + '；改对：' + said(b));
});
