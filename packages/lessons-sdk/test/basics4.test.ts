// 补在最前面的基础课：电压电流电阻、认元件、按键和上拉、旋钮和分压。开局错在该错的地方，照提示改完过关
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: existsSync(new URL(`lessons/${dir}/sketch.ino`, ROOT)) ? read(`lessons/${dir}/sketch.ino`) : '' });
async function run(L: any, diagram = L.start, code = L.code, scenario = L.lesson.scenarios[0]) {
  if (!code) return runScenario({ lesson: L.lesson, scenario, diagram, defs });
  const c = await compile(code); assert.equal(c.ok, true, c.text);
  return runScenario({ lesson: L.lesson, scenario, diagram, defs, firmware: { hex: c.hex, source: code, file: 'sketch.ino' } });
}
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const after = (L: any, upto: number) => { let diagram = L.start, code = L.code; for (const h of L.lesson.hints.filter((h: any) => h.level <= upto)) { if (h.fix?.ops) diagram = applyOps(diagram, h.fix.ops); for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '程序里找不到：' + c.find); code = code.replace(c.find, c.replace); } } return { diagram, code }; };
const amps = (r: any, id: string) => r.checks.find((c: any) => c.promise === id).amps;
const ohms = (L: any, v: number) => applyOps(L.start, [{ op: 'set_attr', id: 'r1', attr: 'ohms', value: v }]);

test('电压电流电阻：10kΩ 时电流零点几毫安；课文里说的几档阻值，电流和算出来的对得上；100Ω 超过 20mA', async () => {
  const L = load('58-ohm'), a = await run(L); assert.equal(passed(a, 'lit'), false, why(a)); assert.ok(amps(a, 'lit') > 0.0002 && amps(a, 'lit') < 0.0003, '10kΩ：' + amps(a, 'lit'));
  const k1 = await run(L, ohms(L, 1000)); assert.ok(amps(k1, 'lit') > 0.002 && amps(k1, 'lit') < 0.003, '1kΩ：' + amps(k1, 'lit')); assert.equal(passed(k1, 'lit'), false);
  const ok = await run(L, after(L, 3).diagram); assert.equal(ok.pass, true, why(ok)); assert.ok(amps(ok, 'lit') > 0.0095 && amps(ok, 'lit') < 0.0125, '220Ω：' + amps(ok, 'lit'));
  const hot = await run(L, ohms(L, 100)); assert.equal(hot.pass, false, why(hot)); assert.ok(amps(hot, 'lit') === 0 || amps(hot, 'lit') > 0.02, '100Ω：' + amps(hot, 'lit'));
  console.log(`   10kΩ ${(amps(a, 'lit') * 1000).toFixed(2)}mA，1kΩ ${(amps(k1, 'lit') * 1000).toFixed(2)}mA，220Ω ${(amps(ok, 'lit') * 1000).toFixed(1)}mA，100Ω：${why(hot)}`);
});

test('认元件：阻值拿错、灯插反，两处都改了才亮；只改一处不行', async () => {
  const L = load('59-parts-id'), a = await run(L); assert.equal(passed(a, 'lit'), false, why(a));
  const one = await run(L, after(L, 2).diagram); assert.equal(passed(one, 'lit'), false, '只换电阻：' + why(one)); assert.equal(passed(one, 'safe'), true, why(one));
  const two = await run(L, after(L, 3).diagram); assert.equal(two.pass, true, why(two));
});

test('按键和上拉：没接上拉时没按灯也乱闪；加一只 10kΩ 到 5V 以后按住才亮', { skip }, async () => {
  const L = load('60-button-pullup'), a = await run(L); assert.equal(passed(a, 'quiet'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const b = await run(L, after(L, 3).diagram); assert.equal(b.pass, true, why(b));
  console.log('   悬空：' + a.checks.find((c: any) => c.promise === 'quiet').detail);
});

test('旋钮和分压：一只边脚没接地时 A0 一直 5V、灯一直最亮；接上以后电压和亮度跟着旋钮走', { skip }, async () => {
  const L = load('61-knob-divider'), a = await run(L); assert.equal(passed(a, 'volts'), false, why(a)); assert.equal(passed(a, 'dim'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  assert.ok(a.events.some((e: any) => e.kind === 'serial' && /knob 10[12]\d/.test(e.text)), '串口里应该一直是 1023 上下');
  const b = await run(L, after(L, 3).diagram); assert.equal(b.pass, true, why(b));
  console.log('   没接地：' + why(a) + '\n   接上：' + why(b));
});

test('串口课：分压的固定电阻是 220Ω 时，亮的时候读数也只有一百上下、灯一直亮；换成 10kΩ 以后亮灭都对', { skip }, async () => {
  const L = load('62-serial'), a = await run(L), nums = (r: any, from: number, to: number) => r.events.filter((e: any) => e.kind === 'serial' && e.t > from && e.t < to).map((e: any) => +(/light (\d+)/.exec(e.text)?.[1] ?? NaN)).filter((n: number) => !isNaN(n));
  assert.equal(passed(a, 'day'), false, why(a)); const day = nums(a, 0.5, 1.9), night = nums(a, 2.5, 3.9);
  assert.ok(day.length && day.every((n: number) => n > 60 && n < 160), '亮的时候：' + day); assert.ok(night.length && night.every((n: number) => n < 20), '暗的时候：' + night);
  const b = await run(L, after(L, 3).diagram); assert.equal(b.pass, true, why(b)); const d2 = nums(b, 0.5, 1.9), n2 = nums(b, 2.5, 3.9); assert.ok(d2.every((n: number) => n > 450) && n2.every((n: number) => n < 350), d2 + ' / ' + n2);
  console.log(`   220Ω：亮 ${day[0]}，暗 ${night[0]}；10kΩ：亮 ${d2[0]}，暗 ${n2[0]}`);
});

test('电池续航：三盏灯各 220Ω 时三十多毫安、撑不到三天；都换成 1kΩ 能撑 7 天以上而且还看得见；换成 10kΩ 太暗', async () => {
  const L = load('64-battery-life'), by = (r: any, id: string) => r.checks.find((c: any) => c.promise === id), a = await run(L);
  assert.equal(passed(a, 'life'), false, why(a)); assert.equal(passed(a, 'see'), true, why(a)); assert.ok(by(a, 'life').amps > 0.03 && by(a, 'life').amps < 0.036, '' + by(a, 'life').amps); assert.ok(by(a, 'life').hoursNow > 55 && by(a, 'life').hoursNow < 67);
  const b = await run(L, after(L, 3).diagram); assert.equal(b.pass, true, why(b));
  const dim = await run(L, applyOps(L.start, [1, 2, 3].map((i) => ({ op: 'set_attr', id: 'r' + i, attr: 'ohms', value: 10000 })))); assert.equal(passed(dim, 'life'), true); assert.equal(passed(dim, 'see'), false, why(dim));
  console.log('   ' + by(a, 'life').detail + '；' + by(b, 'life').detail + '；每盏 ' + (by(b, 'see').amps * 1000).toFixed(2) + 'mA');
});

test('焊接课：虚焊和连锡各一处，只修一处灯都不亮；两处都修了才亮，接线和原理图一致', { skip }, async () => {
  const { compareWiring } = await import('../../board/src/schematic.ts');
  const L = load('65-soldering'), a = await run(L); assert.equal(passed(a, 'lit'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const one = await run(L, after(L, 2).diagram); assert.equal(passed(one, 'lit'), false, '只修虚焊：' + why(one)); assert.equal(passed(one, 'alive'), true, why(one));
  const other = await run(L, applyOps(L.start, L.lesson.hints[2].fix.ops)); assert.equal(passed(other, 'lit'), false, '只去连锡：' + why(other));
  const f = after(L, 3), b = await run(L, f.diagram); assert.equal(b.pass, true, why(b)); assert.equal(compareWiring(f.diagram, L.lesson.target, defs).ok, true);
});
