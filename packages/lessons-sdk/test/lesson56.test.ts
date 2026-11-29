// 「3.3V 的板子别碰 5V」：真的 ESP32-C3 ROM 和 MicroPython。按键另一头接 5V 脚，一按 GPIO4 上是 4.65V，超过 3.6V 被打坏；改接 3V3 就好
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/56-esp32-5v/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const run = (diagram: any) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code, source: code, file: 'main.py' } });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');

test('按键接到 5V 脚：第一次按下 GPIO4 就被打坏（超过 3.6V）；没按之前什么事都没有', { skip }, () => {
  const r = run(start), dmg = r.events.filter((e: any) => e.kind === 'damage') as any[];
  assert.equal(r.checks.find((c: any) => c.promise === 'alive').pass, false, why(r));
  assert.equal(dmg.length, 1, JSON.stringify(dmg)); assert.ok(dmg[0].id.endsWith('J3.11'), dmg[0].id); assert.ok(dmg[0].t > 1 && dmg[0].t < 1.2, '按下以后才坏：' + dmg[0].t); assert.ok(dmg[0].value > 4.3 && dmg[0].value < 4.8, '引脚上的电压：' + dmg[0].value);
  console.log('   ' + why(r) + '；' + dmg[0].text);
});

test('红线改接 3V3：按住亮、松开灭，什么都不坏', { skip }, () => {
  let d = start; for (const h of lesson.hints) if (h.fix?.ops) d = applyOps(d, h.fix.ops);
  const r = run(d); assert.equal(r.pass, true, why(r)); assert.equal(r.events.some((e: any) => e.kind === 'damage'), false);
});
