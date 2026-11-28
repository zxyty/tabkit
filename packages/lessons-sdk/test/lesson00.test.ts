// 第 0 课（面包板）：没有开发板，电池 + 电阻 + LED。考的是「哪些孔连着」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { buildNetlist } from '../../board/src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/00-breadboard/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json'));
const run = (diagram: any) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs });
const show = (r: any) => { console.log(`   ${r.checks.map((c: any) => c.detail).join('；')}`); for (const s of r.chains[0]?.steps ?? []) console.log(`   [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}`); };

test('起始接法：LED 两只脚插在同一列，被金属片短接，不亮；证据链说得出是同一条金属片', () => {
  const r = run(start);
  assert.deepEqual(r.checks.map((c) => c.pass), [false, true]);
  assert.match(r.chains[0].steps.map((s) => s.text).join('\n'), /d12 和 e12.*同一条金属片/);
  show(r);
});

test('把 LED 横跨到第 12、13 列：亮了，约 11mA，什么都没坏', () => {
  const r = run(applyOps(start, lesson.hints[2].fix.ops));
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  const i = r.checks[0].amps; assert.ok(i > 0.010 && i < 0.0125, `LED 电流 ${i}`);
  show(r);
});

test('常见的别的错法：接反、回路没接上、不串电阻', () => {
  const reversed = run(applyOps(start, [{ op: 'move_part', id: 'led1', at: { A: 'bb:d13', K: 'bb:d12' } }]));
  assert.equal(reversed.pass, false); assert.match(reversed.chains[0].steps[1].text, /接反了/);
  const open = run(applyOps(start, [{ op: 'move_part', id: 'led1', at: { A: 'bb:d12', K: 'bb:d14' } }]));
  assert.equal(open.pass, false); assert.match(open.chains[0].steps[1].text, /短脚.*d14.*没有接别的东西/);
  // 学生把 LED 拿掉、从元件盒里重放一颗（id 变了）：检查照样认
  const replaced = run(applyOps(start, [{ op: 'remove_part', id: 'led1' }, { op: 'add_part', part: { id: 'led7', type: 'led-5mm', attrs: { color: 'red' }, at: { A: 'bb:e12', K: 'bb:e13' } } }]));
  assert.equal(replaced.pass, true);
  // 不要电阻，LED 直接接在电池上：烧
  const bare = run(applyOps(start, [{ op: 'remove_part', id: 'r1' }, { op: 'move_wire', wire: 'w1', end: 'to', to: 'bb:a12' }, { op: 'move_part', id: 'led1', at: { A: 'bb:d12', K: 'bb:d13' } }]));
  assert.equal(bare.checks[1].pass, false); assert.ok(bare.events.some((e) => e.kind === 'damage' && e.id === 'led1'));
  console.log('   接反：' + reversed.chains[0].steps[1].text + '\n   断开：' + open.chains[0].steps[1].text + '\n   不串电阻：' + bare.checks[1].detail);
});

test('两块面包板拼在一起：里面不相通，要用导线连过去', () => {
  const two = applyOps(start, [{ op: 'add_part', part: { id: 'bb2', type: 'breadboard-half', attrs: { dock: 'back' } } }, { op: 'move_part', id: 'led1', at: { A: 'bb2:c5', K: 'bb2:c6' } }]);
  const n = buildNetlist(two, defs);
  assert.notEqual(n.netOf('bb:c12'), n.netOf('bb2:c12')); assert.equal(n.netOf('bb2:a5'), n.netOf('bb2:e5')); assert.equal(n.problems.length, 0);
  assert.equal(run(two).pass, false);                                    // LED 搬到第二块板上，没有线连过去：不亮
  const wired = applyOps(two, [{ op: 'add_wire', wire: { id: 'w3', from: 'bb:e12', to: 'bb2:a5' } }, { op: 'move_wire', wire: 'w2', end: 'from', to: 'bb2:a6' }]);
  const r = run(wired); assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  console.log('   第二块板上的 LED，用两根线连回第一块：' + r.checks[0].detail);
});
