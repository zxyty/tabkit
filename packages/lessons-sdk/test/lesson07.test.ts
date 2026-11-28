// 第 7 课（ESP32-C3 读 AHT20 并经 Wi-Fi 上报）：传感器、网关是模型；板子上的 I2C、TCP/IP 和 requests 是固件里真的代码。
// 需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/07-esp32-sensor/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const files = Object.fromEntries(Object.entries(lesson.start.files as Record<string, string>).map(([name, p]) => [name, read(dir + p.replace('./', ''))]));
const run = (source: string, diagram = start) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: source, source, file: 'main.py', files } });
const show = (r: any) => { console.log(`   ${r.checks.map((c: any) => c.detail).join('；')}`); for (const s of r.chains.at(-1)?.steps ?? []) console.log(`   ${s.t.toFixed(2)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`); console.log('   串口：' + r.serial.map((s: any) => s.text).join(' ⏎ ')); };
const fixed = lesson.hints[2].fix.code.reduce((s: string, e: any) => s.replace(e.find, e.replace), code);

test('第 7 课，起始程序：只在循环外读了一次，温度变了上报还是旧的；证据链指到读传感器和上报的两行', { skip }, () => {
  const r = run(code);
  assert.deepEqual(r.checks.map((c) => c.pass), [true, true, false, true], JSON.stringify(r.checks.map((c) => c.detail)));
  assert.equal(r.events.filter((e) => e.kind === 'measure').length, 1);
  const chain = r.chains[0].steps; assert.equal(chain[0].line, 16); assert.match(chain.map((s) => s.text).join('\n'), /循环之前读了一次[\s\S]*31℃[\s\S]*24℃[\s\S]*31℃/);
  show(r);
});

test('第 7 课，把读数挪进循环：每条上报都跟当时的实际温度一致', { skip }, () => {
  assert.notEqual(fixed, code);
  const r = run(fixed);
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(r.serial.some((s) => s.text === '上报 temp=24.0&hum=55.0 → 200') && r.serial.some((s) => s.text === '上报 temp=31.0&hum=48.0 → 200'), JSON.stringify(r.serial));
  assert.ok(r.events.filter((e) => e.kind === 'measure').length >= 3);
  show(r);
});

test('第 7 课，接线接反：找不到传感器，说得出是线接反了；改一下周围温度，读到的跟着变', { skip }, () => {
  const swapped = applyOps(start, [{ op: 'move_wire', wire: 'w3', end: 'to', to: 'bb:c25' }, { op: 'move_wire', wire: 'w4', end: 'to', to: 'bb:c24' }]);
  const bad = run(fixed, swapped);
  assert.equal(bad.checks[0].pass, false); assert.match(bad.chains[0].steps.map((s) => s.text).join('\n'), /接反了.*传感器的 SCL/);
  const cold = run(fixed, applyOps(start, [{ op: 'set_attr', id: 'sensor1', attr: 'temp', value: -12.5 }]));
  assert.ok(cold.serial.some((s) => s.text.startsWith('上报 temp=-12.5&')), JSON.stringify(cold.serial));
  console.log('   接反：' + bad.chains[0].steps[1].text);
});
