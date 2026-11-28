import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/01-light-an-led/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json'));
const firmware = { hex: read(dir + 'blink.hex'), source: read(dir + 'blink.ino'), file: 'blink.ino' };

test('第 1 课，起始电路：LED 0.3 秒左右烧断，两条承诺都没守住，证据链指到代码行和没有电阻的回路', () => {
  const r = runScenario({ lesson, scenario: lesson.scenarios[0], diagram: start, defs, firmware });
  assert.equal(r.pass, false); assert.equal(r.state.led1, 'open');
  const dmg = r.events.find((e) => e.kind === 'damage')!; assert.ok(dmg.t > 0.25 && dmg.t < 0.45, `损坏时刻 ${dmg.t}`);
  assert.deepEqual(r.checks.map((c) => c.pass), [false, false]);
  const chain = r.chains.find((c) => c.promise === 'alive')!.steps;
  assert.deepEqual(chain.map((s) => s.kind), ['trigger', 'path', 'reading', 'note', 'broken', 'end']);
  assert.equal(chain[0].line, 7); assert.ok(chain[1].broken); assert.match(chain[2].data!, /8\d(\.\d)?mA.*20mA/);
  for (const s of chain) console.log(`   ${s.t.toFixed(3)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`);
});

test('第 1 课，按第三级提示加上 220Ω：闪 10 次，电流约 12mA，没有损坏', () => {
  const fixed = applyOps(start, lesson.hints[2].fix.ops);
  const r = runScenario({ lesson, scenario: lesson.scenarios[0], diagram: fixed, defs, firmware });
  assert.equal(r.pass, true, JSON.stringify(r.checks)); assert.equal(r.preflight.length, 0);
  const on = r.events.filter((e) => e.kind === 'reading').map((e: any) => e.i.led1).filter((i: number) => i > 1e-3);
  assert.ok(on[0] > 0.011 && on[0] < 0.013, `LED 电流 ${on[0]}`);
  console.log('   ' + r.checks.map((c) => c.detail).join('；'), `LED ${(on[0] * 1000).toFixed(1)}mA`);
});
