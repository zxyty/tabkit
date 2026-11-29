// 阶段六「做项目的基本功」：按键消抖、舵机的供电。开局错在该错的地方，照提示一步步改，每一步的结果都对。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';
import { compile, available } from '../../../apps/server/arduino.mjs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const skip = !available() && '没有 Arduino 工具链';
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/sketch.ino`) });
async function run(L: any, diagram = L.start, code = L.code, scenario = L.lesson.scenarios[0]) {
  const c = await compile(code); assert.equal(c.ok, true, c.text);
  return runScenario({ lesson: L.lesson, scenario, diagram, defs, firmware: { hex: c.hex, source: code, file: 'sketch.ino' } });
}
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const after = (L: any, upto: number) => { let diagram = L.start, code = L.code; for (const h of L.lesson.hints.filter((h: any) => h.level <= upto)) { if (h.fix?.ops) diagram = applyOps(diagram, h.fix.ops); for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '程序里找不到：' + c.find); code = code.replace(c.find, c.replace); } } return { diagram, code }; };

test('消抖：按键会弹时原程序按一下变好几次；加上等 20 毫秒过关；同一份原程序配干净的按键本来是好的', { skip }, async () => {
  const L = load('23-debounce'), a = await run(L);
  assert.equal(passed(a, 'press'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
  const clean = await run(L, L.start, L.code, { ...L.lesson.scenarios[0], real: {} }); assert.equal(clean.pass, true, '干净的按键：' + why(clean));
  console.log(`   会弹：${a.checks[0].detail}\n   消抖后：${b.checks[0].detail}`);
});

test('供电：四个舵机接板子的 5V 超过 500mA；改接电池后没共地不动；共地后过关', { skip }, async () => {
  const L = load('24-servo-power'), a = await run(L);
  assert.equal(passed(a, 'supply'), false, why(a)); assert.equal(passed(a, 'move'), true, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const mid = after(L, 2), b = await run(L, mid.diagram); assert.equal(passed(b, 'supply'), true, why(b)); assert.equal(passed(b, 'move'), false, '没共地舵机不该动：' + why(b));
  const f = after(L, 3), c = await run(L, f.diagram); assert.equal(c.pass, true, why(c));
  const one = await run(L, applyOps(L.start, [1, 2, 3].flatMap((k) => [{ op: 'remove_wire', id: `v${k + 1}` }]) as any)); assert.equal(passed(one, 'supply'), true, '只有一个舵机时带得动：' + why(one));
  console.log(`   开局：${a.checks.find((c: any) => c.promise === 'supply').detail}`);
});

test('不用 delay：原程序红灯照闪、很快的按键全漏掉；换成 millis 的写法两件事都对', { skip }, async () => {
  const L = load('25-millis'), a = await run(L);
  assert.equal(passed(a, 'blink'), true, why(a)); assert.equal(passed(a, 'press'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
  console.log('   原程序：' + a.checks.find((c: any) => c.promise === 'press').detail + '\n   millis：' + why(b));
});

test('读数平滑：读数会跳时原程序在门限上乱闪；平均加回差以后只变一次', { skip }, async () => {
  const L = load('26-smoothing'), a = await run(L);
  assert.equal(passed(a, 'steady'), false, why(a)); assert.equal(passed(a, 'dark'), true, why(a)); assert.equal(passed(a, 'on'), true, why(a));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
  const calm = await run(L, L.start, L.code, { ...L.lesson.scenarios[0], real: {} }), d = (r: any) => r.checks.find((c: any) => c.promise === 'steady').detail;
  console.log('   会跳：' + d(a) + '\n   平均加回差：' + d(b) + '\n   读数不跳时的原程序：' + d(calm));
});

test('排查故障：三处毛病要都修好才亮；只修其中一两处都不行', { skip }, async () => {
  const L = load('27-troubleshoot'), a = await run(L); assert.equal(passed(a, 'press'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  for (const upto of [2, 3]) { const f = after(L, upto), r = await run(L, f.diagram, f.code); assert.equal(passed(r, 'press'), false, '修到第 ' + upto + ' 条提示还不该亮：' + why(r)); assert.equal(passed(r, 'alive'), true, why(r)); }
  const f = after(L, 4), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
});

test('EEPROM：变量复位后归零；存进 EEPROM 能接着数但全新的板子先打印 count 0；认得 255 以后过关', { skip }, async () => {
  const L = load('28-eeprom'), said = (r: any) => r.serial.map((s: any) => s.text).join(' / ');
  const a = await run(L); assert.equal(passed(a, 'keep'), false, said(a)); assert.equal(passed(a, 'fresh'), true, said(a)); assert.ok(a.events.some((e: any) => e.kind === 'reset'));
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'fresh'), false, said(b));
  const f = after(L, 3), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, said(c) + ' | ' + why(c));
  console.log('   变量：' + said(a) + '\n   只存不认 255：' + said(b) + '\n   修好：' + said(c));
});

test('电机驱动板：开局能正转但不会反转、从板子取电超限；改接电池后供电过关；改对程序后正转、停、反转、停', { skip }, async () => {
  const L = load('29-motor-driver'), a = await run(L);
  assert.equal(passed(a, 'dir'), false, why(a)); assert.equal(passed(a, 'supply'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const mid = after(L, 2), b = await run(L, mid.diagram, mid.code); assert.equal(passed(b, 'supply'), true, why(b)); assert.equal(passed(b, 'dir'), false, why(b));
  const f = after(L, 3), c = await run(L, f.diagram, f.code); assert.equal(c.pass, true, why(c));
  const ws = (c.events.filter((e: any) => e.kind === 'reading') as any[]).map((e) => e.w?.m1 ?? 0), amps = Math.max(...(c.events.filter((e: any) => e.kind === 'reading') as any[]).map((e) => Math.abs(e.i.m1 ?? 0)));
  assert.ok(Math.max(...ws) > 300 && Math.min(...ws) < -300, '正反两个方向都要转起来：' + Math.max(...ws) + ' / ' + Math.min(...ws));
  console.log('   开局：' + why(a) + '\n   修好：' + why(c) + '\n   最高转速 ' + Math.round(Math.max(...ws) * 9.55) + ' / ' + Math.round(Math.min(...ws) * 9.55) + ' 转每分，马达电流最大 ' + amps.toFixed(2) + 'A');
});

test('驱动板调速：输入脚给 PWM，马达慢下来但还在转；占空比越大越快；反过来给另一只脚就反转', { skip }, async () => {
  const L = load('29-motor-driver'), fixed = after(L, 3);
  const sketch = (a: string, b: string) => `void setup() { pinMode(5, OUTPUT); pinMode(6, OUTPUT); ${a} ${b} } void loop() {}`;
  const speed = async (a: string, b: string) => { const r = await run(L, fixed.diagram, sketch(a, b), { run: 1.2, real: {}, expect: [] }); return (r.events.filter((e: any) => e.kind === 'reading') as any[]).at(-1).w.m1 as number; };
  const full = await speed('digitalWrite(5, HIGH);', 'digitalWrite(6, LOW);'), half = await speed('analogWrite(5, 128);', 'digitalWrite(6, LOW);'), low = await speed('analogWrite(5, 60);', 'digitalWrite(6, LOW);'), back = await speed('digitalWrite(5, LOW);', 'analogWrite(6, 128);');
  console.log('   全速 ' + Math.round(full * 9.55) + '，128 时 ' + Math.round(half * 9.55) + '，60 时 ' + Math.round(low * 9.55) + '，另一只脚 128 时 ' + Math.round(back * 9.55) + ' 转每分');
  assert.ok(full > 800, '全速 ' + full); assert.ok(half > 0.25 * full && half < 0.95 * full, '128：' + half); assert.ok(low > 20 && low < half, '60：' + low); assert.ok(back < -0.25 * full && back > -0.95 * full, '反转：' + back);
});

test('舵机带负载：带得越重转得越慢、吃电越多；超过 1.8 公斤·厘米转不动，电流到堵转，板子的 5V 脚带不动', { skip }, async () => {
  const L = load('22-servo'), f = after(L, 3), sweep = 'void setup() { s.attach(9); s.write(0); delay(700); s.write(180); } void loop() {}', code = '#include <Servo.h>\nServo s;\n' + sweep;
  const go = async (kg: number) => { const d = applyOps(f.diagram, [{ op: 'set_attr', id: 'sv1', attr: 'load', value: kg }] as any), r = await run(L, d, code, { run: 2, real: { supply: true }, expect: [{ promise: 'follow', supply: true }] });
    const ev = r.events.filter((e: any) => e.kind === 'servo') as any[], at = (t: number) => ev.filter((e) => e.t <= t).at(-1)?.angle ?? 90, amps = Math.max(...(r.events.filter((e: any) => e.kind === 'reading' && e.t > 0.75) as any[]).map((e) => Math.abs(e.i.sv1 ?? 0)));
    return { a1: at(0.95), a2: at(1.9), amps, ok: r.checks[0].pass }; };
  const free = await go(0), half = await go(0.9), over = await go(2);
  console.log(`   空着：0.25 秒转到 ${free.a1}°，最大 ${Math.round(free.amps * 1000)}mA；带 0.9：转到 ${half.a1}°，${Math.round(half.amps * 1000)}mA；带 2.0：一步没动，还在 ${over.a2}°，${Math.round(over.amps * 1000)}mA`);
  assert.ok(free.a1 > 120 && free.amps > 0.1 && free.amps < 0.2 && free.ok, JSON.stringify(free));
  assert.ok(half.a1 < free.a1 - 30 && half.a2 > 170 && half.amps > 0.35 && half.amps < 0.55, JSON.stringify(half));
  assert.ok(over.a2 === over.a1 && over.amps > 0.6 && !over.ok, JSON.stringify(over));
});

test('矩阵键盘：行线全接低时只分得出列，按 5 打印成 2；一行一行扫就对了；同一列按住两个键也不出事；按住三个键会出鬼键', { skip }, async () => {
  const L = load('46-keypad'), said = (r: any) => r.serial.map((s: any) => s.text).join(' / ');
  const a = await run(L); assert.equal(passed(a, 'wrong'), false, said(a)); assert.equal(passed(a, 'right'), false, said(a));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, said(b) + ' | ' + why(b));
  assert.deepEqual(b.serial.map((s: any) => s.text), ['key 5', 'key 9', 'key 0', 'key #']);
  const all = await run(L, f.diagram, f.code, { run: 13.5, real: {}, steps: ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'].map((k, i) => ({ at: 0.4 + i * 0.8, press: 'kp1#' + k, for: 0.3 })), expect: [] });
  assert.equal(all.serial.map((s: any) => s.text.slice(4)).join(''), '123A456B789C*0#D', '16 个键挨个按一遍：' + said(all));
  const two = await run(L, f.diagram, f.code, { run: 2, real: {}, steps: [{ at: 0.5, press: 'kp1#5', for: 1 }, { at: 0.8, press: 'kp1#0', for: 0.3 }], expect: [{ promise: 'alive', damaged: [] }] });
  assert.equal(said(two), 'key 5', '同一列按住两个键'); assert.equal(two.pass, true, why(two));
  // 鬼键：按住 1、2、4，只问第 2 行，第 2 列也跟着低了（5 没按，却读成按下）
  const ghost = 'void setup() { Serial.begin(9600); for (int p = 2; p <= 5; p++) pinMode(p, INPUT_PULLUP); for (int p = 6; p <= 9; p++) pinMode(p, INPUT_PULLUP); delay(600); pinMode(8, OUTPUT); digitalWrite(8, LOW); Serial.print(digitalRead(5)); Serial.print(digitalRead(4)); Serial.print(digitalRead(3)); Serial.println(digitalRead(2)); } void loop() {}';
  const gh = await run(L, f.diagram, ghost, { run: 1, real: {}, steps: ['1', '2', '4'].map((k) => ({ at: 0.2, press: 'kp1#' + k, for: 0.7 })), expect: [] });
  assert.equal(said(gh), '0011', '按住 1、2、4 时问第 2 行');
  const n = b.events.length; assert.ok(n < 6000, '扫描的时候不该把每一下都记进时间线：' + n);
  console.log('   开局：' + said(a) + '\n   修好：' + said(b) + '（时间线 ' + n + ' 条）');
});

test('照着原理图接线：一根线都没有时灯不亮；只接按键那一路还是不亮；接完过关。换一种摆法（不走电源轨、换孔）对照也算一致，照样过关', { skip }, async () => {
  const { compareWiring } = await import('../../board/src/schematic.ts');
  const L = load('47-schematic-build'), T = L.lesson.target, a = await run(L); assert.equal(passed(a, 'red'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const d0 = compareWiring(L.start, T, defs); assert.equal(d0.ok, false); assert.equal(d0.items.length, 4, d0.items.join(' / '));
  const h2 = after(L, 2), d2 = compareWiring(h2.diagram, T, defs), b2 = await run(L, h2.diagram, h2.code); assert.equal(b2.pass, false); assert.ok(d2.items.length > 0 && d2.items.length < d0.items.length, d2.items.join(' / '));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b)); assert.deepEqual(compareWiring(f.diagram, T, defs), { ok: true, items: [] });
  // 另一种摆法：地不走电源轨，直接用开发板的三个 GND 脚；电阻两头对调着接
  const alt = { parts: L.start.parts, wires: [['uno:D2', 'bb:j6'], ['bb:j4', 'uno:GND'], ['uno:D9', 'bb:e16'], ['bb:b12', 'bb:b30'], ['bb:e30', 'bb:d16'], ['bb:e17', 'uno:GND2'], ['uno:D10', 'bb:d21'], ['bb:b26', 'uno:GND3']].map(([from, to], i) => ({ id: 'x' + i, from, to })) };
  // 上面故意把 r1 接坏了一下（第 12 列绕到第 30 列再回第 16 列，把电阻短路）：对照要说得出来
  const bad = compareWiring(alt, T, defs); assert.equal(bad.ok, false, '短路的电阻'); assert.ok(bad.items.some((s: string) => s.includes('r1')), bad.items.join(' / '));
  alt.wires = alt.wires.filter((w: any) => w.id !== 'x3' && w.id !== 'x4'); alt.wires[2].to = 'bb:e12';
  assert.deepEqual(compareWiring(alt, T, defs), { ok: true, items: [] }); const c = await run(L, alt, L.code); assert.equal(c.pass, true, why(c));
  console.log('   一根线都没有：' + d0.items[0] + '\n   短路的电阻：' + bad.items.join('；'));
});

test('对着原理图找错：三处接错，三盏灯都不亮；对照列出三路各自的错；改一处亮一盏，全改完过关', { skip }, async () => {
  const { compareWiring, schematic } = await import('../../board/src/schematic.ts');
  const L = load('48-schematic-debug'), T = L.lesson.target, a = await run(L);
  for (const id of ['red', 'yellow', 'green']) assert.equal(passed(a, id), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const d0 = compareWiring(L.start, T, defs); assert.equal(d0.ok, false); for (const k of ['D10', 'led1', 'led3']) assert.ok(d0.items.some((s: string) => s.includes(k)), k + '：' + d0.items.join(' / '));
  const now = schematic(L.start, defs); assert.equal(now.syms.find((x: any) => x.id === 'led3').flip, true, '绿灯在图上是反的'); assert.ok(now.ends.some((e: any) => e.kind === 'open'), '有「没接」的尽头');
  const h2 = after(L, 2), b2 = await run(L, h2.diagram, h2.code); assert.equal(passed(b2, 'yellow'), true, why(b2)); assert.equal(passed(b2, 'green'), false, why(b2));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b)); assert.deepEqual(compareWiring(f.diagram, T, defs), { ok: true, items: [] });
  console.log('   对照：' + d0.items.join('；'));
});

test('洞洞板：孔互不相通，照面包板的习惯焊上去一盏灯都不亮；连上红灯那一路红灯亮；全连上过关。焊锡桥只能连挨着的孔以外的也照样算连接', { skip }, async () => {
  const { compareWiring, schematic } = await import('../../board/src/schematic.ts'); const { buildNetlist } = await import('../../board/src/index.ts');
  const L = load('49-perfboard'), T = L.lesson.target, net = buildNetlist(L.start, defs);
  assert.notEqual(net.netOf('pb:a12'), net.netOf('pb:b12'), '同一列挨着的两个孔不通'); assert.notEqual(net.netOf('r1:1'), net.netOf('uno:D9')); assert.deepEqual(net.problems, []);
  const a = await run(L); assert.equal(passed(a, 'red'), false, why(a)); assert.equal(passed(a, 'swap'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  assert.ok(schematic(L.start, defs).ends.filter((e: any) => e.kind === 'open').length >= 3, '原理图上到处是「没接」');
  const d0 = compareWiring(L.start, T, defs); assert.equal(d0.ok, false);
  const h2 = after(L, 2), b2 = await run(L, h2.diagram, h2.code); assert.equal(passed(b2, 'red'), true, why(b2)); assert.equal(passed(b2, 'swap'), false, why(b2));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b)); assert.deepEqual(compareWiring(f.diagram, T, defs), { ok: true, items: [] });
  console.log('   开局对照：' + d0.items.length + ' 处；' + d0.items[0]);
});

test('洞洞板布局：开局灯是闪的但板上有 2 根飞线；把 LED 挪到电阻旁边以后一根飞线都没有，灯照样闪；只拆飞线不挪元件灯就不亮了', { skip }, async () => {
  const L = load('50-perf-layout'), a = await run(L); assert.equal(passed(a, 'blink'), true, why(a)); assert.equal(passed(a, 'tidy'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
  const cut = applyOps(L.start, [{ op: 'remove_wire', id: 'f1' }, { op: 'remove_wire', id: 'f2' }] as any), c = await run(L, cut, L.code); assert.equal(passed(c, 'tidy'), true, why(c)); assert.equal(passed(c, 'blink'), false, '只拆不挪：' + why(c));
  console.log('   开局：' + a.checks.find((x: any) => x.promise === 'tidy').detail + '；修好：' + b.checks.find((x: any) => x.promise === 'tidy').detail);
});

test('小夜灯两关：空板子通电不出错只是没做到；只做感光那一块灯还不亮；做完以后亮的时候灭、天黑了亮。洞洞板那一关全靠焊锡、没有飞线；两关的程序一样', { skip }, async () => {
  const A = load('53-nightlight-breadboard'), B = load('54-nightlight-perfboard'); assert.equal(A.code, B.code);
  for (const L of [A, B]) {
    const a = await run(L); assert.equal(passed(a, 'night'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
    const h2 = after(L, 2), b2 = await run(L, h2.diagram, h2.code); assert.equal(passed(b2, 'night'), false, '只有感光：' + why(b2));
    const light = b2.serial.map((s: any) => +s.text.split(' ')[1]); assert.ok(light[3] > 550 && light.at(-1)! < 250, '串口上的光照读数：' + light.join(','));
    const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b));
    console.log('   ' + L.lesson.title['zh-CN'] + '：亮时读数 ' + light[3] + '，暗时 ' + light.at(-1) + '；' + why(b));
  }
  // 洞洞板上照面包板的习惯摆（脚落在同一列但不连焊锡）：不亮
  const f = after(B, 3), lazy = { ...f.diagram, wires: f.diagram.wires.filter((w: any) => !w.solder) }, c = await run(B, lazy, f.code); assert.equal(passed(c, 'night'), false, '不连焊锡：' + why(c));
});

test('总览课：面包板和洞洞板摆在一起，同一个电路。面包板上的灯亮，洞洞板上的不亮（挨着的两个孔没连）；补一道焊锡两盏都亮', { skip }, async () => {
  const { compareWiring } = await import('../../board/src/schematic.ts');
  const L = load('55-overview'), a = await run(L); assert.equal(passed(a, 'bread'), true, why(a)); assert.equal(passed(a, 'perf'), false, why(a)); assert.equal(passed(a, 'alive'), true, why(a));
  assert.equal(compareWiring(L.start, L.lesson.target, defs).items.length, 1);
  const f = after(L, 3), b = await run(L, f.diagram, f.code); assert.equal(b.pass, true, why(b)); assert.equal(compareWiring(f.diagram, L.lesson.target, defs).ok, true);
});
