// 调试用：板子 + 一台虚拟热点，跑一段 MicroPython，看收发了什么。
//   node tools/wifi-try.ts "print(w.scan())" [秒数] [--frames]
import { readFileSync } from 'node:fs';
import { Esp32C3 } from '../packages/mcu-esp32c3/src/soc.ts';
import { Repl } from '../packages/mcu-esp32c3/src/repl.ts';
import { WifiAp } from '../packages/devices/src/wifi-ap.ts';

const dir = new URL('../out/esp32c3/', import.meta.url), hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const soc = new Esp32C3({ rom: readFileSync(new URL('esp32c3_rev3_rom.elf', dir)), flash: readFileSync(new URL('micropython.bin', dir)) }), repl = new Repl(soc);
const ap = new WifiAp({ ssid: 'Tabkit-Lab' }), verbose = process.argv.includes('--frames');
ap.pages = { '/lamp': 'on' };
let shown = 0;
ap.send = (f) => { const ok = soc.wifiRx(f, { channel: ap.channel }); if (verbose && shown++ < 40) console.log(`   ${soc.time.toFixed(4)} 热点→板子 ${ok ? '' : '（没收下）'}${hex(f).slice(0, 96)}`); };
soc.onWifiTx = (f) => { if (verbose && shown++ < 40) console.log(`   ${soc.time.toFixed(4)} 板子→热点 ${f.length} 字节 ${hex(f).slice(0, 120)}`); ap.receive(f); };
// --trace：第一帧进来以后，Wi-Fi MAC 寄存器的读写（前 N 次）
if (process.argv.includes('--trace')) { let n = 0; soc.onTrace = (k, a, v) => { if ((a >>> 12) !== 0x60033 || !soc.wifi.received || n++ > +(process.env.N ?? 60)) return; console.log('   T ' + soc.time.toFixed(4) + ' ' + k + ' 0x' + a.toString(16) + (k === 'w' ? ' = ' : ' → ') + '0x' + (v >>> 0).toString(16) + ' @0x' + soc.cpu.pc.toString(16)); }; }
repl.boot();
const up = repl.exec('import network\nw = network.WLAN(network.STA_IF)\nprint(w.active(True))', 5); console.log('启动 Wi-Fi：', up.out.trim(), up.err.trim());
repl.start(process.argv[2] ?? 'print(w.scan())');
const end = soc.time + +(process.argv[3] ?? 4); let out = '';
while (soc.time < end) { soc.run(0.001); ap.tick(soc.time); out += repl.take(); if ((out.match(/\x04/g) ?? []).length >= 2) break; }
console.log('输出：', JSON.stringify(out.replace(/\x04/g, '␄')));
console.log(`板子发 ${soc.wifi.sent} 帧，收 ${soc.wifi.received} 帧，丢 ${soc.wifi.dropped} 帧；热点记录 ${ap.log.length} 条：`);
for (const l of ap.log.filter((x) => !/探测/.test(x.what)).slice(0, 40)) console.log(`   ${l.t.toFixed(3)} ${l.dir === 'rx' ? '板子→热点' : '热点→板子'} ${l.what}`);
console.log(`停在 pc=0x${soc.cpu.pc.toString(16)} ${soc.cpu.waiting ? '（睡着）' : '（在跑）'}`);
