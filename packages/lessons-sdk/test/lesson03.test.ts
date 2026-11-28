// 第 3 课（ESP32-C3 + SSD1306 屏幕，I2C）：真的 MicroPython 经 I2C 控制器把画面发给屏幕控制器；
// 屏幕在不在总线上，由接线决定。需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/03-esp32-oled/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const files = Object.fromEntries(Object.entries(lesson.start.files as Record<string, string>).map(([name, p]) => [name, read(dir + p.replace('./', ''))]));
const run = (source: string, diagram = start) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: source, source, file: 'main.py', files } });
const picture = (ram: Uint8Array, rows = 8, cols = 112) => Array.from({ length: rows }, (_, y) => '   ' + Array.from({ length: cols }, (_, x) => ((ram[(y >> 3) * 128 + x] >> (y & 7)) & 1 ? '#' : '.')).join('')).join('\n');

test('第 3 课，起始接线：SCL 和 SDA 接反，板子找不到屏幕，程序出错；证据链指到接线和两行代码', { skip }, () => {
  const r = run(code);
  assert.deepEqual(r.checks.map((c) => c.pass), [false, false, false], JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(r.serial.some((s) => s.error && /OSError|ENODEV|ETIMEDOUT/.test(s.text)), JSON.stringify(r.serial));
  const chain = r.chains[0].steps;
  assert.deepEqual(chain.map((s) => s.kind), ['trigger', 'path', 'reading', 'broken', 'end']);
  assert.equal(chain[0].line, 6); assert.match(chain[1].text, /接反了.*GPIO7.*GPIO6/); assert.equal(chain[3].line, 9);
  console.log(`   ${r.checks.map((c) => c.detail).join('；')}`);
  for (const s of chain) console.log(`   ${s.t.toFixed(3)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`);
  console.log('   串口：' + r.serial.map((s) => s.text).join(' ⏎ '));
});

test('第 3 课，把程序里的两个引脚号对调：找到屏幕，画面在刷新', { skip }, () => {
  const fixed = lesson.hints[2].fix.code.reduce((s: string, e: any) => s.replace(e.find, e.replace), code);
  const r = run(fixed);
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(r.serial.some((s) => s.text === "I2C 上找到的地址: ['0x3c']"), JSON.stringify(r.serial));
  const frames = r.events.filter((e) => e.kind === 'screen') as any[], first = frames.find((f) => f.lit > 300), last = frames.at(-1);
  assert.ok(last.lit !== first.lit || !last.ram.every((b: number, i: number) => b === first.ram[i]), '画面应该在变（计数和进度条）');
  // 屏幕耗电约 10mA，从板子的 3.3V 稳压器取
  const supply = (r.events.filter((e) => e.kind === 'reading') as any[]).at(-1).i.oled1; assert.ok(supply > 0.008 && supply < 0.012, `屏幕电流 ${supply}`);
  console.log(`   ${r.checks.map((c) => c.detail).join('；')}；屏幕电流 ${(supply * 1000).toFixed(1)}mA\n${picture(last.ram)}`);
});

test('第 3 课，不改程序，把两根线对调：一样能过；把电源线拔了：说得出是没电', { skip }, () => {
  const swapped = applyOps(start, [{ op: 'move_wire', wire: 'w3', end: 'to', to: 'bb:c24' }, { op: 'move_wire', wire: 'w4', end: 'to', to: 'bb:c25' }]);
  assert.equal(run(code, swapped).pass, true);
  const fixed = code.replace('scl=Pin(7), sda=Pin(6)', 'scl=Pin(6), sda=Pin(7)');
  const noPower = run(fixed, applyOps(start, [{ op: 'remove_wire', id: 'w2' }]));
  assert.equal(noPower.pass, false); assert.match(noPower.chains[0].steps[1].text, /没有电/);
  console.log('   拔掉电源线：' + noPower.chains[0].steps[1].text);
});
