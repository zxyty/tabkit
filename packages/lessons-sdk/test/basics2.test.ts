// 第 14–17 课（串并联、电容、门铃、舵机）：开局错在该错的地方，照提示改完过关，几种常见的改法结果也对。
// 带开发板的两课用编译出来的真固件跑；没有 Arduino 工具链就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: existsSync(new URL(`lessons/${dir}/sketch.ino`, ROOT)) ? read(`lessons/${dir}/sketch.ino`) : '' });
async function run(L: any, diagram = L.start, code = L.code) {
  let firmware: any; if (code) { const c = await compile(code); assert.equal(c.ok, true, c.text); firmware = { hex: c.hex, source: code, file: 'sketch.ino' }; }
  return runScenario({ lesson: L.lesson, scenario: L.lesson.scenarios[0], diagram, defs, firmware });
}
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const bad = (r: any) => r.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('；');
const after = (L: any, upto: number) => { let diagram = L.start, code = L.code; for (const h of L.lesson.hints.filter((h: any) => h.level <= upto)) { if (h.fix?.ops) diagram = applyOps(diagram, h.fix.ops); for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '要找的代码不在程序里：' + c.find); code = code.replace(c.find, c.replace); } } return { diagram, code }; };
const all = (r: any) => r.checks.map((c: any) => c.detail).join('；');

test('串并联：串着时两颗都暗；各配一只电阻过关；共用一只电阻红灯抢走电流', async () => {
  const L = load('19-series-parallel'), a = await run(L);
  assert.equal(passed(a, 'red'), false, why(a)); assert.equal(passed(a, 'green'), false, why(a)); assert.equal(passed(a, 'safe'), true);
  assert.ok(a.chains.length === 2 && a.chains.every((c: any) => !JSON.stringify(c).includes('没有接通')), '灯只是暗，不能说没接通：' + JSON.stringify(a.chains));
  const f = after(L, 3), b = await run(L, f.diagram); assert.equal(b.pass, true, why(b));
  const shared = applyOps(L.start, [{ op: 'remove_wire', id: 'j1' }, { op: 'add_wire', wire: { id: 'g1', from: 'bb:a13', to: 'bb:bn.12' } }, { op: 'add_wire', wire: { id: 'j2', from: 'bb:a12', to: 'bb:a18' } }] as any), c = await run(L, shared);
  assert.equal(passed(c, 'green'), false, '共用一只电阻时绿灯应该不够：' + why(c));
  console.log(`   串联：${bad(a)}\n   各配电阻：${all(b)}\n   共用电阻：${all(c)}`);
});

test('电容：插反了会坏；只调对方向撑不住半秒；换 1000µF 过关；470µF 不够', async () => {
  const L = load('20-capacitor'), a = await run(L);
  assert.equal(passed(a, 'safe'), false, why(a)); assert.equal(passed(a, 'press'), false, why(a));
  const mid = after(L, 2), b = await run(L, mid.diagram); assert.equal(passed(b, 'press'), true, why(b)); assert.equal(passed(b, 'safe'), true, why(b)); assert.equal(passed(b, 'hold'), false, why(b)); assert.equal(passed(b, 'off'), true);
  const f = after(L, 3), c = await run(L, f.diagram); assert.equal(c.pass, true, why(c));
  const small = await run(L, applyOps(f.diagram, [{ op: 'set_attr', id: 'c1', attr: 'value', value: '470u' }] as any)); assert.equal(passed(small, 'hold'), false, why(small));
  const wentOut = (r: any) => r.lights.led1.find(([t, v]: any) => t > 1.5 && v <= 0.05)?.[0] as number;     // 松手以后第一次算作灭的时刻
  assert.ok(wentOut(c) > 2.2 && wentOut(c) < 3.0, '1000µF 灯灭的时刻：' + wentOut(c)); assert.ok(wentOut(small) < 2.05, '470µF 灯灭的时刻：' + wentOut(small));
  console.log(`   插反：${bad(a)}
   100µF：${bad(b)}
   470µF：第 ${wentOut(small).toFixed(2)} 秒灭
   1000µF：第 ${wentOut(c).toFixed(2)} 秒灭（第 1.5 秒松手）`);
});

test('门铃：蜂鸣器反着不响；调过来以后不按就响；判断改成 LOW 过关', { skip }, async () => {
  const L = load('21-doorbell'), a = await run(L); assert.equal(passed(a, 'beep'), false, why(a)); assert.ok(!a.events.some((e: any) => e.kind === 'state' && e.on), '反着不该响');
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'idle'), false, why(b)); assert.equal(passed(b, 'beep'), false, why(b)); assert.equal(passed(b, 'stop'), false, why(b));
  const f = after(L, 3), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c));
  const codeOnly = await run(L, L.start, f.code); assert.equal(passed(codeOnly, 'beep'), false, why(codeOnly));
  const long = await run(L, f.diagram, f.code.replace('delay(200);\n    digitalWrite(BUZZ, LOW);\n    delay(200);', 'delay(10);')); assert.equal(passed(long, 'beep'), false, '一直长响不算嘀嘀响：' + why(long));
  console.log(`   开局：${bad(a)}\n   只调蜂鸣器：${bad(b)}\n   改对：${all(c)}\n   一直长响：${bad(long)}`);
});

test('舵机：信号线接错脚不动；接对但没换算角度不对；用 map 过关', { skip }, async () => {
  const L = load('22-servo'), a = await run(L); assert.equal(passed(a, 'follow'), false, why(a)); assert.ok(!a.events.some((e: any) => e.kind === 'servo'));
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'follow'), false, why(b)); assert.ok(b.events.some((e: any) => e.kind === 'servo'), why(b));
  const angles = [0.95, 1.95, 2.95].map((t) => (b.events.filter((e: any) => e.kind === 'servo' && e.t <= t).at(-1) as any)?.angle);
  assert.ok(Math.abs(angles[0] - 102) <= 3 && angles[1] === 180 && angles[2] < 50, '和官方 Servo 库一样：102 是角度、511 顶到 180、920 当微秒：' + angles.join());
  const f = after(L, 3), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c)); assert.equal(passed(c, 'alive'), true);
  console.log(`   接错脚：${bad(a)}\n   没换算：三个时刻是 ${angles.join('°、')}°；${bad(b)}\n   改对：${all(c)}`);
});

test('每一课里接线类的提示都只能用一次：再套一遍不会多出一根一样的线', () => {
  let checked = 0;
  for (const dir of readdirSync(new URL('lessons/', ROOT)).filter((d) => d !== 'curriculum.json')) {
    const L = load(dir); let diagram = L.start;
    for (const h of L.lesson.hints ?? []) {
      if (!h.fix?.ops) continue;
      diagram = applyOps(diagram, h.fix.ops);
      if (!h.fix.ops.some((o: any) => o.op === 'add_wire')) continue;
      assert.throws(() => applyOps(diagram, h.fix.ops), dir + ' 提示 ' + h.level + ' 能重复套用'); checked++;
    }
  }
  assert.ok(checked >= 5, '检查到的提示太少：' + checked);
  console.log('   查了 ' + checked + ' 条带接线的提示');
});
