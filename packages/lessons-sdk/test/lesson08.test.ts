// 第 8 课：照着手册修好一盏小夜灯。三处接错各自错在该错的地方；元件盒里的四个电阻只有查手册算对的那个能过关；全修好才过关。
// 用真的 MicroPython 固件跑（见 tools/get-esp32c3.sh）；没有固件就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const lesson = JSON.parse(read('lessons/08-read-datasheet/lesson.json')), start = JSON.parse(read('lessons/08-read-datasheet/start.json')), code = read('lessons/08-read-datasheet/main.py');
const fw = ['out/esp32c3/esp32c3_rev3_rom.elf', 'out/esp32c3/micropython.bin'], skip = !fw.every((f) => existsSync(new URL(f, ROOT))) && '没有 ESP32-C3 固件';
const firmware = () => ({ rom: new Uint8Array(readFileSync(new URL(fw[0], ROOT))), flash: new Uint8Array(readFileSync(new URL(fw[1], ROOT))), code, source: code, file: 'main.py' });
const run = (diagram: any) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: firmware() as any });
const hint = (n: number) => lesson.hints.find((h: any) => h.level === n).fix.ops;
const fix = (...levels: number[]) => levels.reduce((d, n) => applyOps(d, hint(n)), start);
const ok = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');

test('开局：夜灯不亮，旋钮没用，什么都没坏；「为什么」里摆出那一刻两只脚的电压', { skip }, () => {
  const r = run(start);
  assert.equal(r.pass, false); assert.equal(ok(r, 'night'), false, why(r)); assert.equal(ok(r, 'knob'), false, why(r)); assert.equal(ok(r, 'alive'), true, why(r));
  const chain = r.chains.find((c: any) => c.promise === 'night')!; assert.ok(chain, '要有一条证据链');
  const text = chain.steps.map((s: any) => s.text + ' ' + (s.data ?? '')).join(' / '); assert.match(text, /阻值约/); assert.match(text, /GPIO3（旋钮定的门限） 0\.00V/); console.log('   ' + text);
});

test('只把电阻换对、还接着 5V：天亮那一刻 GPIO4 超过 3.6V，引脚被打坏——这个错要等别的修好才露出来', { skip }, () => {
  const r = run(fix(3, 5));
  assert.equal(ok(r, 'alive'), false, why(r)); const d = r.events.find((e: any) => e.kind === 'damage') as any; assert.ok(d && /3\.6V/.test(d.text), JSON.stringify(d)); console.log('   ' + d.text);
});

test('元件盒里的四个电阻：只有 10kΩ 能让灯天亮灭、天黑亮（电位器和供电都已修好）', { skip }, () => {
  const out: string[] = [];
  for (const ohms of [220, 1000, 10000, 100000]) {
    const d = applyOps(fix(3, 4), [{ op: 'set_attr', id: 'r2', attr: 'ohms', value: ohms } as any]), r = run(d);
    out.push(`${ohms}Ω：${r.pass ? '过关' : r.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join('、')}`);
    assert.equal(r.pass, ohms === 10000, `${ohms}Ω ${why(r)}`);
  }
  console.log('   ' + out.join('\n   '));
});

test('照提示三处都修好：过关；串口里看得到两个读数在天黑时换了大小', { skip }, () => {
  const r = run(fix(3, 4, 5));
  assert.equal(r.pass, true, why(r));
  const pairs = r.serial.map((s: any) => /light (\d+) knob (\d+)/.exec(s.text)).filter(Boolean).map((m: any) => ({ light: +m![1], knob: +m![2] }));
  assert.ok(pairs[1].light > pairs[1].knob, '天亮：光的读数高于门限 ' + JSON.stringify(pairs[1])); assert.ok(pairs.some((p) => p.light < p.knob), '天黑：低于门限');
});

test('换一颗偏到手册范围两头的光敏电阻（10 Lux 时 10kΩ 或 20kΩ）：旋钮在中间照样能用', { skip }, () => {
  for (const r10 of [10000, 20000]) {
    const own = JSON.parse(JSON.stringify(defs)), k = r10 / 15000; own['ldr-gl5528'].model.ohms_by.points = own['ldr-gl5528'].model.ohms_by.points.map(([x, y]: number[]) => [x, x === 0 ? y : y * k]);
    const r = runScenario({ lesson, scenario: lesson.scenarios[0], diagram: fix(3, 4, 5), defs: own, firmware: firmware() as any });
    assert.equal(r.pass, true, `${r10}Ω ${why(r)}`);
  }
});
