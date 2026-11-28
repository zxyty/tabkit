// 基础单课（三极管、小马达、继电器、超声波、马达调速）：开局错在该错的地方，照提示改完过关，几种常见的改法结果也对。
// 用编译出来的真固件在 Uno 上跑；需要 Arduino 工具链，没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`) });
async function run(L: any, diagram = L.start, code = L.code) { const c = await compile(code); assert.equal(c.ok, true, c.text); return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: { hex: c.hex, source: code, file: 'sketch.ino' } }); }
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const bad = (r: any) => r.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；');
const after = (L: any, upto: number) => { let diagram = L.start, code = L.code; for (const h of L.lesson.hints.filter((h: any) => h.level <= upto)) { if (h.fix?.ops) diagram = applyOps(diagram, h.fix.ops); for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '要找的代码不在程序里：' + c.find); code = code.replace(c.find, c.replace); } } return { diagram, code }; };

test('三极管：基极没串电阻时蜂鸣器能响但引脚超流；1kΩ 过关；100kΩ 推不动蜂鸣器', { skip }, async () => {
  const L = load('14-transistor'), a = await run(L);
  assert.equal(passed(a, 'beep'), true, why(a)); assert.equal(passed(a, 'pin'), false, why(a));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
  const weak = await run(L, applyOps(f.diagram, [{ op: 'set_attr', id: 'rb', attr: 'ohms', value: 100000 } as any]), f.code); assert.equal(passed(weak, 'beep'), false, why(weak)); assert.equal(passed(weak, 'pin'), true);
  console.log(`   没串电阻：${bad(a)}\n   1kΩ：${b.checks.find((c: any) => c.promise === 'pin')!.detail}\n   100kΩ：${bad(weak)}`);
});

test('小马达：直接接引脚超流；换成三极管和单独的电池但没共地，一动不动；共地以后过关', { skip }, async () => {
  const L = load('15-motor'), a = await run(L); assert.equal(passed(a, 'pin'), false, why(a));      // 引脚有内阻，电压被拉低了，所以这时超的是电流不是电压
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'spin'), false, why(b)); assert.equal(passed(b, 'pin'), true, why(b));
  assert.ok(!b.events.some((e: any) => e.kind === 'state' && e.id === 'm1'), '没共地不该转');
  const base = Math.max(...(b.events.filter((e: any) => e.kind === 'reading') as any[]).map((e) => Math.abs(e.i['q1#b'] ?? 0))); assert.ok(base < 1e-5, '没共地时基极电流应该是 0：' + base);
  const f = after(L, 4), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c));
  console.log(`   直接接：${bad(a)}\n   没共地：${bad(b)}\n   共地以后：${c.checks.map((x: any) => x.detail).join('；')}`);
});

test('继电器：电源接 3V3 吸不动；接 5V 以后灯是反的；换到常开过关', { skip }, async () => {
  const L = load('16-relay'), a = await run(L); assert.equal(passed(a, 'follow'), false, why(a));
  assert.ok(!a.events.some((e: any) => e.kind === 'state' && e.id === 'k1'), '3V3 上不该吸合');
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'follow'), false, why(b)); assert.ok(b.events.some((e: any) => e.kind === 'state' && e.id === 'k1' && e.on), '5V 上该吸合');
  const f = after(L, 3), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c));
  console.log(`   3V3：${bad(a)}\n   灯在常闭：${bad(b)}\n   换到常开：${c.checks[0].detail}`);
});

test('超声波：接反时量不到；接对以后读数是两倍；换算改对过关', { skip }, async () => {
  const L = load('17-ultrasonic'), a = await run(L); assert.equal(passed(a, 'dist'), false, why(a));
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'dist'), false, why(b));
  const shown = (b.checks.find((c: any) => c.promise === 'dist') as any).rows; assert.ok(shown.every((q: any) => Math.abs(q.said - q.truth * 2) <= 3), '应该差不多是两倍：' + JSON.stringify(shown));
  const f = after(L, 3), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c));
  console.log(`   接反：${bad(a)}\n   换算错：${bad(b)}\n   改对：${c.checks[0].detail}`);
});

test('马达调速：开局尖峰超过 25V、慢速不够慢；接上续流二极管并调小慢速值过关；二极管装反会烧三极管', { skip }, async () => {
  const L = load('18-pwm-flyback'), a = await run(L);
  assert.equal(passed(a, 'spike'), false, why(a)); assert.equal(passed(a, 'speed'), false, why(a)); assert.equal(passed(a, 'pin'), true); assert.equal(passed(a, 'alive'), true, why(a));
  const wired = after(L, 3), b = await run(L, wired.diagram, wired.code); assert.equal(passed(b, 'spike'), true, why(b)); assert.equal(passed(b, 'speed'), false, why(b));
  const f = after(L, 4), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c));
  const only = await run(L, L.start, f.code); assert.equal(passed(only, 'spike'), false, '只改程序不接二极管，尖峰还在：' + why(only));
  const speeds: string[] = [];
  for (const v of [30, 40, 50, 77, 128]) { const r = await run(L, f.diagram, L.code.replace('SLOW = 128', 'SLOW = ' + v)); speeds.push(`${v} → ${r.checks.find((x: any) => x.promise === 'speed')!.detail}（${passed(r, 'speed') ? '过' : '没过'}）`); }
  const back = { ...f.diagram, parts: f.diagram.parts.map((p: any) => (p.id === 'd1' ? { ...p, at: { A: p.at.K, K: p.at.A } } : p)) }, r = await run(L, back, f.code);
  assert.equal(r.pass, false); assert.ok(Object.values(r.state).some((s) => s !== 'ok'), '装反应该烧东西：' + why(r));
  console.log(`   开局：${bad(a)}\n   只接二极管：${bad(b)}\n   改好：${c.checks.map((x: any) => x.detail).join('；')}\n   ${speeds.join('\n   ')}\n   装反：${bad(r)}`);
});
