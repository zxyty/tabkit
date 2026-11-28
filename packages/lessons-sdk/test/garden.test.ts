// 浇花项目：每一关开局错在该错的地方，照提示改完过关。用真的 MicroPython 固件跑；没有固件就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { Garden } from '../../devices/src/garden.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const fw = ['out/esp32c3/esp32c3_rev3_rom.elf', 'out/esp32c3/micropython.bin'], skip = !fw.every((f) => existsSync(new URL(f, ROOT))) && '没有 ESP32-C3 固件';
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/main.py`) });
const run = (L: any, diagram = L.start, code = L.code) => runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware: { rom: new Uint8Array(readFileSync(new URL(fw[0], ROOT))), flash: new Uint8Array(readFileSync(new URL(fw[1], ROOT))), code, source: code, file: 'main.py' } as any });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
/** 照最后一条带改法的提示改 */
const fixed = (L: any) => { let diagram = L.start, code = L.code; for (const h of L.lesson.hints) { if (h.fix?.ops) diagram = applyOps(diagram, h.fix.ops); for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '提示里要找的代码在程序里没有：' + c.find.slice(0, 40)); code = code.replace(c.find, c.replace); } } return { diagram, code }; };

test('花盆模型：浇完以后湿度还会接着涨一会儿（水在往下渗），然后慢慢变干', () => {
  const g = new Garden({ moisture: 36, dry: 2, flow: 44, soak: 0.6 }), step = (s: number, on: boolean) => { for (let k = 0; k < s * 1000; k++) g.step(0.001, on); };
  step(0.5, true); const atOff = g.moisture; step(1.5, false); const later = g.moisture; step(8, false);
  assert.ok(later > atOff + 5, `关泵时 ${atOff.toFixed(1)}%，1.5 秒后 ${later.toFixed(1)}%`); assert.ok(g.moisture < later - 8, '之后变干');
});

test('第 1 关：标定数是瞎填的时读数全错；照串口里看到的两头填上就对了', { skip }, () => {
  const L = load('09-garden-read'), bad = run(L);
  assert.equal(passed(bad, 'right'), false, why(bad));
  const raws = bad.serial.map((s: any) => /raw (\d+)/.exec(s.text)).filter(Boolean).map((m: any) => +m[1]);
  console.log(`   干透时 raw ≈ ${raws[2]}，泡透时 ≈ ${Math.min(...raws)}`);
  assert.ok(Math.abs(Math.max(...raws) - 59300) < 900, '干透 ' + Math.max(...raws)); assert.ok(Math.abs(Math.min(...raws) - 24400) < 900, '泡透 ' + Math.min(...raws));
  const f = fixed(L), good = run(L, f.diagram, f.code); assert.equal(good.pass, true, why(good)); console.log('   ' + good.checks[0].detail);
});

test('第 2 关：水泵直接接引脚，抽不动而且引脚超流；换成继电器就好了', { skip }, () => {
  const L = load('10-garden-pump'), bad = run(L);
  assert.equal(passed(bad, 'runs'), false, why(bad)); assert.equal(passed(bad, 'pin'), false, why(bad));
  const f = fixed(L), good = run(L, f.diagram, f.code); assert.equal(good.pass, true, why(good)); console.log('   接错：' + bad.checks.find((c: any) => c.promise === 'pin')!.detail + '\n   接对：' + good.checks.find((c: any) => c.promise === 'pin')!.detail);
});

test('第 3 关：干了就开、够了就关会浇过头；浇一小口等一等才守得住', { skip }, () => {
  const L = load('11-garden-auto'), bad = run(L);
  assert.equal(passed(bad, 'keep'), false, why(bad)); const f = fixed(L), good = run(L, f.diagram, f.code); assert.equal(good.pass, true, why(good));
  console.log(`   原来：${bad.checks[0].detail}\n   改后：${good.checks[0].detail}；${good.checks[1].detail}`);
});

test('第 4 关：探头掉出来以后原程序一直灌水；加上「浇了没效果就停」才过关', { skip }, () => {
  const L = load('12-garden-safe'), bad = run(L);
  assert.equal(passed(bad, 'nofl'), false, why(bad)); assert.equal(passed(bad, 'alarm'), false); assert.equal(passed(bad, 'dry'), true, why(bad));
  const f = fixed(L), good = run(L, f.diagram, f.code); assert.equal(good.pass, true, why(good));
  console.log(`   原来：${bad.checks.find((c: any) => c.promise === 'nofl')!.detail}\n   改后：${good.checks.find((c: any) => c.promise === 'nofl')!.detail}`);
});

test('第 5 关：路由器一断电，不设超时的上报把整个程序卡住，花就没人浇了；给网络等待设期限就好了', { skip }, () => {
  const L = load('13-garden-online'), bad = run(L);
  assert.equal(passed(bad, 'report'), true, why(bad)); assert.equal(passed(bad, 'keep'), false, why(bad));
  const f = fixed(L), good = run(L, f.diagram, f.code); assert.equal(good.pass, true, why(good));
  assert.ok(good.serial.some((s: any) => /report failed/.test(s.text)), '断电以后应该打印上报失败'); assert.ok(!good.serial.some((s: any) => s.error), good.serial.filter((s: any) => s.error).map((s: any) => s.text).join(' / '));
  console.log(`   原来：${bad.checks.find((c: any) => c.promise === 'keep')!.detail}\n   改后：${good.checks.find((c: any) => c.promise === 'keep')!.detail}；${good.checks.find((c: any) => c.promise === 'report')!.detail}`);
});

test('第 4 关修好的程序放回第 3 关的好天气里：不会误报警，照样守得住湿度', { skip }, () => {
  const L3 = load('11-garden-auto'), L4 = load('12-garden-safe'), f = fixed(L4), r = run(L3, L3.start, f.code);
  assert.equal(r.pass, true, why(r)); assert.ok(!r.serial.some((s: any) => /alarm/.test(s.text)), '好天气里不该报警');
});
