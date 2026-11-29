// 万用表课：里面断了的导线。外表和接法都对，电路不通；原理图上看不出来；换一根新线就好
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { buildNetlist } from '../../board/src/index.ts';
import { schematic } from '../../board/src/schematic.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const lesson = JSON.parse(read('lessons/51-multimeter/lesson.json')), start = JSON.parse(read('lessons/51-multimeter/start.json'));
const run = (diagram: any) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');

test('断在里面的导线：两头不通，别的线两头是通的；灯不亮；原理图上这根线照样画着', async () => {
  const net = buildNetlist(start, defs);
  assert.notEqual(net.netOf('bb:b4'), net.netOf('bb:b9'), '黄线两头不通'); assert.equal(net.netOf('bb:bp.3'), net.netOf('bb:a4'), '红线两头通'); assert.equal(net.netOf('bb:a14'), net.netOf('bb:bn.12'), '黑线两头通'); assert.deepEqual(net.problems, []);
  const a = await run(start); assert.equal(a.pass, false, why(a)); assert.equal(a.checks.find((c: any) => c.promise === 'safe').pass, true);
  assert.equal(schematic(start, defs).ends.some((e) => e.kind === 'open'), false, '原理图看不出哪根线断了');
  // 通着电量电压：断点之前是电池电压，之后没有
  const v = (hole: string) => (a.events.filter((e: any) => e.kind === 'reading').at(-1) as any).v[net.netOf(hole)] ?? 0;
  assert.ok(v('bb:b4') > 4.2, '黄线前头有电：' + v('bb:b4')); assert.ok(Math.abs(v('bb:b9')) < 0.3, '黄线后头没电：' + v('bb:b9'));
  console.log('   ' + why(a) + `；黄线前 ${v('bb:b4').toFixed(2)}V，后 ${v('bb:b9').toFixed(2)}V`);
});

test('换一根新线过关；只是把坏线挪个孔，它还是坏的', async () => {
  let d = start; for (const h of lesson.hints) if (h.fix?.ops) d = applyOps(d, h.fix.ops);
  const b = await run(d); assert.equal(b.pass, true, why(b));
  const moved = applyOps(start, [{ op: 'move_wire', wire: 'j1', end: 'to', to: 'bb:a9' }] as any), c = await run(moved); assert.equal(c.pass, false, '挪孔没用：' + why(c));
});

test('短路课：两条电源轨之间搭了一根线，电池输出好几安、灯不亮；拔掉以后电流十几毫安、灯亮', async () => {
  const L = JSON.parse(read('lessons/57-short-circuit/lesson.json')), S = JSON.parse(read('lessons/57-short-circuit/start.json')), go = (d: any) => runScenario({ lesson: L, scenario: L.scenarios[0], diagram: d, defs });
  const by = (r: any, id: string) => r.checks.find((c: any) => c.promise === id);
  const a = await go(S); assert.equal(by(a, 'lit').pass, false, why(a)); assert.equal(by(a, 'cool').pass, false, why(a)); assert.ok(by(a, 'cool').amps > 5 && by(a, 'cool').amps < 11, '短路电流：' + by(a, 'cool').amps);
  let d = S; for (const h of L.hints) if (h.fix?.ops) d = applyOps(d, h.fix.ops);
  const b = await go(d); assert.equal(b.pass, true, why(b)); assert.ok(by(b, 'cool').amps > 0.005 && by(b, 'cool').amps < 0.02, '正常电流：' + by(b, 'cool').amps);
  console.log('   短路：' + by(a, 'cool').detail + '；修好：' + by(b, 'cool').detail);
});
