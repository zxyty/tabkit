// 第 6 课（ESP32-C3 连 WPA2 热点）：四次握手两边都是真算的——板子这边是乐鑫固件，热点那边是 packages/devices/src/wpa.ts。
// 需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const dir = 'lessons/06-esp32-wpa2/', lesson = JSON.parse(read(dir + 'lesson.json')), start = JSON.parse(read(dir + 'start.json')), code = read(dir + 'main.py');
const run = (source: string) => runScenario({ lesson, scenario: lesson.scenarios[0], diagram: start, defs, firmware: { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)), code: source, source, file: 'main.py' } });
const show = (r: any) => { console.log(`   ${r.checks.map((c: any) => c.detail).join('；')}`); for (const s of r.chains[0]?.steps ?? []) console.log(`   ${s.t.toFixed(2)}s [${s.lane}] ${s.text}${s.data ? '  | ' + s.data : ''}${s.line ? `  (${s.file}:${s.line})` : ''}`); console.log('   串口：' + r.serial.map((s: any) => s.text).join(' ⏎ ')); };
const codes = (r: any) => (r.events.filter((e: any) => e.kind === 'wifi') as any[]).map((e) => e.code).filter((c) => c && !/probe|arp/.test(c));

test('第 6 课，起始程序：密码少一位，认证关联都过了，握手第 2 步签名对不上，被踢下线', { skip }, () => {
  const r = run(code);
  assert.deepEqual(r.checks.map((c) => c.pass), [false, false, true], JSON.stringify(r.checks.map((c) => c.detail)));
  assert.ok(codes(r).includes('hs-bad') && !codes(r).includes('hs-4'));
  assert.ok(r.serial.some((s) => s.text === '等了 6 秒还没连上'), JSON.stringify(r.serial));
  assert.ok(codes(r).filter((c: string) => c === 'hs-bad').length >= 2, '板子会隔两秒多重试');
  assert.match(r.chains[0].steps.map((s) => s.text).join('\n'), /lab-1234567」[\s\S]*不看密码[\s\S]*11 位.*12 位/);
  show(r);
});

test('第 6 课，把密码改对：四次握手走完，拿到地址，绿灯亮', { skip }, () => {
  const fixed = lesson.hints[2].fix.code.reduce((s: string, e: any) => s.replace(e.find, e.replace), code);
  const r = run(fixed);
  assert.equal(r.pass, true, JSON.stringify(r.checks.map((c) => c.detail)));
  assert.deepEqual(codes(r).slice(0, 10), ['auth', 'auth-ok', 'assoc', 'assoc-ok', 'hs-1', 'hs-2', 'hs-3', 'hs-4', 'dhcp-offer', 'dhcp-ack']);
  show(r);
});

test('第 6 课，不给密码去连带密码的网络：连不上', { skip }, () => {
  const r = run(code.replace(", 'lab-1234567')", ')'));
  assert.equal(r.checks[0].pass, false); assert.ok(!codes(r).includes('dhcp-ack')); assert.match(r.checks[0].detail, /没有给密码/);
  console.log('   ' + r.checks[0].detail + '；串口：' + r.serial.map((s: any) => s.text).join(' ⏎ '));
});
