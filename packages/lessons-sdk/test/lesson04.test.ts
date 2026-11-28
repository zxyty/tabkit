// 第 4 课（ESP32-C3 连 Wi-Fi）：板子上是固件自带的乐鑫 Wi-Fi 协议栈，空中是一台虚拟热点。
// 需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario, applyOps } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/04-esp32-wifi/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const run = (source: string, diagram = start) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: source, source, file: 'main.py' } });
const show = (r: any) => { console.log(`   ${r.checks.map((c: any) => c.detail).join('；')}`); for (const s of r.chains[0]?.steps ?? []) console.log(`   ${s.t.toFixed(2)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`); console.log('   串口：' + r.serial.map((s: any) => s.text).join(' ⏎ ')); };

test('第 4 课，起始程序：网络名大小写写错，扫得到却连不上，灯不亮；证据链指到 connect 那一行和名字的差别', { skip }, () => {
  const r = run(code);
  assert.deepEqual(r.checks.map((c) => c.pass), [false, false, true], JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(r.serial.some((s) => s.text === "附近的网络: ['Tabkit-Lab']"), JSON.stringify(r.serial));
  const chain = r.chains[0].steps; assert.equal(chain[0].line, 11); assert.match(chain.map((s) => s.text).join('\n'), /Tabkit-Lab.*Tabkit-lab.*大小写/);
  show(r);
});

test('第 4 课，把名字改对：认证、关联、拿到 192.168.4.2，绿灯亮', { skip }, () => {
  const fixed = lesson.hints[2].fix.code.reduce((s: string, e: any) => s.replace(e.find, e.replace), code);
  const r = run(fixed);
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(r.serial.some((s) => s.text === '连上了，我的地址: 192.168.4.2'), JSON.stringify(r.serial));
  const codes = (r.events.filter((e) => e.kind === 'wifi') as any[]).map((e) => e.code).filter((c) => c && !/probe|arp/.test(c));
  assert.deepEqual(codes.slice(0, 6), ['auth', 'auth-ok', 'assoc', 'assoc-ok', 'dhcp-offer', 'dhcp-ack']);
  show(r);
});

test('第 4 课，把路由器拿走：扫不到任何网络', { skip }, () => {
  const r = run(code.replace('Tabkit-lab', 'Tabkit-Lab'), applyOps(start, [{ op: 'remove_part', id: 'router' }]));
  assert.ok(r.serial.some((s) => s.text === '附近的网络: []')); assert.ok(r.serial.some((s) => s.text === '没连上'));
});
