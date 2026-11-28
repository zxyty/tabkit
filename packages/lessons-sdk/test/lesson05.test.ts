// 第 5 课（ESP32-C3 经 Wi-Fi 向网关取数据）：板子上是固件自带的 TCP/IP 协议栈和 requests 库，网关上的 TCP 和网页服务是虚拟的。
// 需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/05-esp32-http/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const run = (source: string, diagram = start) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: source, source, file: 'main.py' } });
const show = (r: any) => { console.log(`   ${r.checks.map((c: any) => c.detail).join('；')}`); for (const s of r.chains[0]?.steps ?? []) console.log(`   ${s.t.toFixed(2)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`); console.log('   串口：' + r.serial.map((s: any) => s.text).join(' ⏎ ')); };
const fixed = lesson.hints[2].fix.code.reduce((s: string, e: any) => s.replace(e.find, e.replace), code);

test('第 5 课，起始程序：路径多写了一个 s，网关回 404，程序把报错当成内容，灯不亮', { skip }, () => {
  const r = run(code);
  assert.deepEqual(r.checks.map((c) => c.pass), [false, false, true], JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(r.serial.some((s) => s.text === '状态码 404 内容 no such page: /lamps'), JSON.stringify(r.serial));
  const chain = r.chains[0].steps; assert.equal(chain[0].line, 14); assert.equal(chain.at(-2)!.line, 16); assert.match(chain.map((s) => s.text).join('\n'), /GET \/lamps[\s\S]*404[\s\S]*只有 \/lamp/);
  show(r);
});

test('第 5 课，把路径改对：每两秒取一次，都是 200，灯亮', { skip }, () => {
  const r = run(fixed);
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  const got = r.events.filter((e: any) => e.kind === 'wifi' && e.code === 'http-200'); assert.ok(got.length >= 3, `取到 ${got.length} 次`);
  show(r);
});

test('第 5 课，网关上把 /lamp 改成 off：请求成功，但灯不该亮', { skip }, () => {
  const r = run(fixed, applyOps(start, [{ op: 'set_attr', id: 'router', attr: 'pages', value: { '/lamp': 'off' } }]));
  assert.deepEqual(r.checks.map((c) => c.pass), [true, false, true]);
  assert.ok(r.serial.some((s) => s.text === '状态码 200 内容 off'));
});
