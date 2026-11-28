// 调试用：板子 + 一台虚拟热点，跑一段 MicroPython，看收发了什么。
//   node tools/wifi-try.ts "print(w.scan())" [秒数] [--frames]
import { readFileSync } from 'node:fs';
import { Esp32C3 } from '../packages/mcu-esp32c3/src/soc.ts';
import { Repl } from '../packages/mcu-esp32c3/src/repl.ts';
import { WifiAp } from '../packages/devices/src/wifi-ap.ts';

const dir = new URL('../out/esp32c3/', import.meta.url), hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const soc = new Esp32C3({ rom: readFileSync(new URL('esp32c3_rev3_rom.elf', dir)), flash: readFileSync(new URL('micropython.bin', dir)) }), repl = new Repl(soc);
const ap = new WifiAp({ ssid: 'Tabkit-Lab', password: process.env.AP_PASSWORD ?? '' }), verbose = process.argv.includes('--frames');
ap.pages = { '/lamp': 'on' };
let shown = 0;
ap.send = (f) => { const ok = soc.wifiRx(f, { channel: ap.channel }); if (verbose && shown++ < 40) console.log(`   ${soc.time.toFixed(4)} 热点→板子 ${ok ? '' : '（没收下）'}${hex(f).slice(0, 96)}`); };
soc.onWifiTx = (f) => { if (verbose && shown++ < 40) console.log(`   ${soc.time.toFixed(4)} 板子→热点 ${f.length} 字节 ${hex(f).slice(0, 120)}`); ap.receive(f); };
// --trace：第一帧进来以后，Wi-Fi MAC 寄存器的读写（前 N 次）
if (process.argv.includes('--trace')) { let n = 0; soc.onTrace = (k, a, v) => { if ((a >>> 12) !== 0x60033 || !soc.wifi.received || n++ > +(process.env.N ?? 60)) return; console.log('   T ' + soc.time.toFixed(4) + ' ' + k + ' 0x' + a.toString(16) + (k === 'w' ? ' = ' : ' → ') + '0x' + (v >>> 0).toString(16) + ' @0x' + soc.cpu.pc.toString(16)); }; }
// TRACEPAGES=0x6003a,0x6003f：这几页寄存器的每次读写（最多 N 行，连续重复的不打）
if (process.env.TRACEPAGES) { const pages = new Set(process.env.TRACEPAGES.split(",").map(Number)); let n = 0, last = ""; soc.onTrace = (k, a, v) => { if (!pages.has(a >>> 12) || n > +(process.env.N ?? 200)) return; const line = k + " 0x" + a.toString(16) + (k === "w" ? " = " : " → ") + "0x" + (v >>> 0).toString(16); if (line === last) return; last = line; n++; console.log("   T " + soc.time.toFixed(4) + " " + line + " @0x" + soc.cpu.pc.toString(16)); }; }
repl.boot();
const up = repl.exec('import network\nw = network.WLAN(network.STA_IF)\nprint(w.active(True))', 5); console.log('启动 Wi-Fi：', up.out.trim(), up.err.trim());
repl.start(process.argv[2] ?? 'print(w.scan())');
const end = soc.time + +(process.argv[3] ?? 4); let out = '';
while (soc.time < end) { soc.run(0.001); ap.tick(soc.time); out += repl.take(); if ((out.match(/\x04/g) ?? []).length >= 2) break; }
console.log('输出：', JSON.stringify(out.replace(/\x04/g, '␄')));
console.log(`板子发 ${soc.wifi.sent} 帧，收 ${soc.wifi.received} 帧，丢 ${soc.wifi.dropped} 帧；热点记录 ${ap.log.length} 条：`);
for (const l of ap.log.filter((x) => !/探测/.test(x.what)).slice(0, 40)) console.log(`   ${l.t.toFixed(3)} ${l.dir === 'rx' ? '板子→热点' : '热点→板子'} ${l.what}`);
console.log(`停在 pc=0x${soc.cpu.pc.toString(16)} ${soc.cpu.waiting ? '（睡着）' : '（在跑）'}`);
// 卡住的时候：最近的寄存器读写，和 pc 附近的代码（存成文件，用 objdump 反汇编）
if (!soc.cpu.waiting && process.env.DUMP) {
  const ring: string[] = []; soc.onTrace = (k, a, v) => { ring.push(`${k} 0x${a.toString(16)} ${k === 'w' ? '=' : '→'} 0x${(v >>> 0).toString(16)} @0x${soc.cpu.pc.toString(16)}`); if (ring.length > 14) ring.shift(); };
  soc.run(0.0005); console.log(ring.join('\n'));
  const base = (soc.cpu.pc & ~3) - 0x80, buf = new Uint8Array(0x140); for (let i = 0; i < buf.length; i++) buf[i] = soc.mem.read8(base + i);
  (await import('node:fs')).writeFileSync(process.env.DUMP, buf); console.log('base 0x' + base.toString(16) + ' pc 0x' + soc.cpu.pc.toString(16));
}
