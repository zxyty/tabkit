// 「两只电阻分压」：真的 ESP32-C3 ROM 和 MicroPython。5V 信号直连 GPIO4 会打坏；10kΩ 在上、20kΩ 靠地分出约 3.1V，灯跟着信号走；两只放反了分出来太低，板子认不出高
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/63-divider-5v/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const run = (diagram: any) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code, source: code, file: 'main.py' } });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const fixed = () => { let d = start; for (const h of lesson.hints) if (h.fix?.ops) d = applyOps(d, h.fix.ops); return d; };

test('直连：信号一变高 GPIO4 就被打坏', { skip }, () => {
  const r = run(start); assert.equal(passed(r, 'alive'), false, why(r)); assert.equal(passed(r, 'volts'), false, why(r));
  console.log('   ' + why(r));
});

test('10kΩ 在上、20kΩ 靠地：GPIO4 上约 3.1V，灯跟着信号走，什么都不坏', { skip }, () => {
  const r = run(fixed()); assert.equal(r.pass, true, why(r)); console.log('   ' + why(r));
});

test('两只电阻放反了：分出来只有一半不到，板子认不出高，灯不亮；但不会坏', { skip }, () => {
  const d = fixed(); d.parts = d.parts.map((p: any) => (p.id === 'ra' ? { ...p, attrs: { ohms: 20000 } } : p.id === 'rb' ? { ...p, attrs: { ohms: 10000 } } : p));
  const r = run(d); assert.equal(passed(r, 'alive'), true, why(r)); assert.equal(passed(r, 'volts'), false, why(r)); assert.equal(passed(r, 'follow'), false, why(r));
  console.log('   ' + why(r));
});
