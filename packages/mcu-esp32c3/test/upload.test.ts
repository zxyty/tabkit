// 往板子上传文件（给真板子用的那套代码）：对面换成仿真里的 ESP32-C3，跑的是真的芯片 ROM 和官方 MicroPython 固件。
// 需要 tools/get-esp32c3.sh 取回的两个文件（不在仓库里）；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Esp32C3 } from '../src/soc.ts';
import { uploadFiles, enterRaw, boardInfo, pyBytes, okName, UploadError, type ReplLink } from '../src/upload.ts';

const dir = new URL('../../../out/esp32c3/', import.meta.url), have = existsSync(new URL('micropython.bin', dir)) && existsSync(new URL('esp32c3_rev3_rom.elf', dir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const rom = have ? readFileSync(new URL('esp32c3_rev3_rom.elf', dir)) : new Uint8Array(), fw = have ? readFileSync(new URL('micropython.bin', dir)) : new Uint8Array();

/** 仿真板子的串口 0 当成一条线：写进去的字按 115200 的节奏喂给板子，等字的时候让仿真往前跑 */
function simLink(soc: Esp32C3) {
  let buf = '', all = ''; const dec = new TextDecoder('utf-8'), pending: number[] = [], prev = soc.onUart;
  soc.onUart = (b, port) => { prev(b, port); if (port === 'uart0') { const c = dec.decode(Uint8Array.of(b), { stream: true }); buf += c; all += c; } };
  const step = () => { if (pending.length && soc.rxFree('uart0') >= 16) soc.send(Uint8Array.from(pending.splice(0, 5))); soc.run(0.0005); };
  const link: ReplLink & { all(): string } = {
    async write(d) { pending.push(...d); },
    async until(text, ms) { const end = soc.time + ms / 1000; while (!buf.includes(text)) { if (soc.time >= end) return null; step(); } const s = buf; buf = ''; return s; },
    flush() { buf = ''; },
    async wait(ms) { const end = soc.time + ms / 1000; while (soc.time < end || pending.length) step(); },
    all: () => all,
  };
  return link;
}

test('字节写成 Python 字面量、文件名的规矩', () => {
  assert.equal(pyBytes(new TextEncoder().encode("a'\\\n灯")), "b'\\x61\\x27\\x5c\\x0a\\xe7\\x81\\xaf'");
  assert.ok(okName('main.py')); assert.ok(okName('ssd1306.py')); assert.ok(!okName('../x.py')); assert.ok(!okName('a b.py')); assert.ok(!okName(''));
});

test('传文件：main.py 和一个 1.5KB 的驱动写进板子，大小核对一致；板子重启后跑的是新的 main.py，能 import 那个驱动', { skip }, async () => {
  const soc = new Esp32C3({ rom, flash: fw }), link = simLink(soc);
  assert.ok(await link.until('>>> ', 3000) != null, '板子没有启动到提示符');
  const lib = '# 一个假的驱动：带汉字、引号 \' " 和反斜杠 \\ 的注释\n' + Array.from({ length: 130 }, (_, i) => `V${i} = ${i * 7}`).join('\n') + '\ndef name():\n    return "驱动"\n';
  const main = 'import mylib\nprint("新程序在跑", mylib.V129, mylib.name())\n', seen: string[] = [];
  const r = await uploadFiles(link, { 'mylib.py': lib, 'main.py': main }, (p) => { if (p.stage !== 'file') seen.push(p.text); });
  assert.equal(r.board?.impl, 'micropython'); assert.match(r.board!.machine, /ESP32C3/); assert.match(r.board!.release, /^[0-9]+[.][0-9]+/); assert.ok(r.board!.free > 100000, '文件系统剩余 ' + r.board!.free);
  assert.ok(seen.some((t) => /板子上是 MicroPython [0-9]/.test(t)), seen.join('；'));
  assert.equal(r.files, 2); assert.equal(r.bytes, new TextEncoder().encode(lib).length + new TextEncoder().encode(main).length);
  const out = await link.until('新程序在跑 903 驱动', 4000);
  assert.ok(out != null, '重启后没有看到新程序的输出：' + JSON.stringify(link.all().slice(-300)));
  console.log('   ' + seen.join('；'));
});

test('板子上原来的程序是死循环：照样能打断、传进新的', { skip }, async () => {
  const soc = new Esp32C3({ rom, flash: fw }), link = simLink(soc);
  assert.ok(await link.until('>>> ', 3000) != null);
  await uploadFiles(link, { 'main.py': 'import time\nwhile True:\n    print("旧程序")\n    time.sleep_ms(200)\n' });
  assert.ok(await link.until('旧程序', 4000) != null, '旧程序没跑起来');
  await uploadFiles(link, { 'main.py': 'print("换成新的了")\n' });
  assert.ok(await link.until('换成新的了', 4000) != null, JSON.stringify(link.all().slice(-300)));
});

test('对面不是 MicroPython（一直不回答）：说清楚进不去，不会一直等', async () => {
  let waited = 0; const dead: ReplLink = { async write() {}, async until(_t, ms) { waited += ms; return null; }, flush() {}, async wait(ms) { waited += ms; } };
  await assert.rejects(enterRaw(dead), (e: any) => e instanceof UploadError && e.stage === 'enter' && /MicroPython/.test(e.message));
  assert.ok(waited < 10000, `一共等了 ${waited} 毫秒`);
  await assert.rejects(uploadFiles(dead, { '../evil.py': 'x' }), (e: any) => e.stage === 'name');
});
