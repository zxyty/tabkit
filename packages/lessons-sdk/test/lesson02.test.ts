// 第 2 课（ESP32-C3 + 按键 + LED）：真的芯片 ROM 和官方 MicroPython 跑 main.py，电路实时求解，按键由情景按。
// 需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/02-esp32-button/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const run = (source: string) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram: start, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: source, source, file: 'main.py' } });

test('第 2 课，起始代码：GPIO4 悬空，没按的时候灯自己乱变；证据链指到代码行和悬空的节点', { skip }, () => {
  const r = run(code);
  const by = Object.fromEntries(r.checks.map((c) => [c.promise, c]));
  assert.equal(by.quiet.pass, false, by.quiet.detail); assert.equal(by.alive.pass, true, by.alive.detail);
  assert.ok(r.events.some((e) => e.kind === 'floating' && e.floating && e.id.endsWith('J3.11')), '应该发现 GPIO4（J3 的 11 号针）悬空');
  const chain = r.chains.find((c) => c.promise === 'quiet')!.steps;
  assert.deepEqual(chain.map((s) => s.kind), ['trigger', 'path', 'reading', 'broken', 'end']);
  assert.equal(chain[0].line, 6); assert.ok(chain[1].broken); assert.equal(chain[3].line, 12);
  console.log(`   ${r.checks.map((c) => c.detail).join('；')}（板子启动 ${r.bootSeconds.toFixed(2)} 秒）`);
  for (const s of chain) console.log(`   ${s.t.toFixed(3)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`);
});

test('第 2 课，打开内部上拉：按 3 下灯变 3 次，没按时不变，LED 电流约 5mA，没有损坏', { skip }, () => {
  const fixed = lesson.hints[2].fix.code.reduce((s: string, e: any) => s.replace(e.find, e.replace), code);
  assert.notEqual(fixed, code);
  const r = run(fixed);
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(!r.events.some((e) => e.kind === 'floating' && e.floating), '上拉之后不该再有悬空的输入');
  // 松开时 GPIO4 被 45kΩ 上拉到 3.3V，按下时被按键拉到地
  const inputs = r.events.filter((e) => e.kind === 'input' && e.id.endsWith('J3.11')) as any[];
  assert.ok(inputs.some((e) => e.level === 1 && e.volts > 3.2) && inputs.some((e) => e.level === 0 && e.volts < 0.1), JSON.stringify(inputs.slice(0, 4)));
  const on = (r.events.filter((e) => e.kind === 'reading') as any[]).map((e) => e.i.led1).filter((i) => i > 1e-3);
  assert.ok(on[0] > 0.0035 && on[0] < 0.0065, `LED 电流 ${on[0]}`);      // (3.3V − 约 2.0V) ÷ (220Ω + 33Ω + 10Ω)
  console.log(`   ${r.checks.map((c) => c.detail).join('；')}；LED ${(on[0] * 1000).toFixed(2)}mA`);
});

test('第 2 课：LED 不串电阻直接接 GPIO5（默认 10mA 驱动档）：约 17mA，不超额定，不损坏', { skip }, () => {
  const d = structuredClone(start); d.parts = d.parts.filter((p: any) => p.id !== 'r1'); d.wires.find((w: any) => w.id === 'w1').to = 'bb:a24';
  const fixed = code.replace('Pin(4, Pin.IN)', 'Pin(4, Pin.IN, Pin.PULL_UP)');
  const r = runScenario({ lesson, scenario: lesson.scenarios[0], diagram: d, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: fixed, source: fixed, file: 'main.py' } });
  const peak = Math.max(...(r.events.filter((e) => e.kind === 'reading') as any[]).map((e) => e.i.led1 ?? 0));
  // 和 Uno 不一样：3.3V 供电，GPIO5 的默认驱动档只有 10mA（输出内阻约 66Ω），(3.3V − 约 2.1V) ÷ (66Ω + 10Ω) ≈ 16mA，在额定 20mA 以内。
  // 实物上这么接灯会亮、不会烧，但电流全靠引脚内阻限着，不是好做法；课程里仍然教串电阻。
  assert.ok(peak > 0.013 && peak < 0.02, `不串电阻时 LED 电流 ${peak}`);
  assert.equal(r.preflight.length, 0); assert.equal(r.state.led1, 'ok'); assert.equal(r.pass, true);
  console.log(`   不串电阻：LED 峰值 ${(peak * 1000).toFixed(1)}mA（额定 20mA）`);
});

test('同一块板子上用 PWM 调光：占空比 10% / 50% / 100% 时 LED 的平均电流按比例变', { skip }, () => {
  const src = 'from machine import Pin, PWM\nimport time\npwm = PWM(Pin(5), freq=1000, duty_u16=0)\nfor d in (6554, 32768, 65535):\n    pwm.duty_u16(d)\n    time.sleep_ms(300)\n';
  const r = runScenario({ lesson, scenario: { id: 'pwm', run: 1.0, expect: [{ promise: 'alive', damaged: [] }] }, diagram: start, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: src, source: src, file: 'main.py' } });
  const at = (t: number) => { let v = 0; for (const e of r.events) { if (e.t > t) break; if (e.kind === 'reading') v = (e as any).i.led1 ?? 0; } return v; };
  const [a, b, c] = [0.15, 0.45, 0.75].map(at);
  assert.ok(c > 0.003 && c < 0.006, `100% 时 ${c}`); assert.ok(Math.abs(a / c - 0.1) < 0.01, `10% ÷ 100% = ${a / c}`); assert.ok(Math.abs(b / c - 0.5) < 0.01, `50% ÷ 100% = ${b / c}`);
  assert.ok(r.events.some((e) => e.kind === 'pin' && (e as any).pwm && Math.abs((e as any).pwm.freq - 1000) < 5));
  console.log(`   LED 平均电流：10% → ${(a * 1000).toFixed(2)}mA，50% → ${(b * 1000).toFixed(2)}mA，100% → ${(c * 1000).toFixed(2)}mA`);
});
