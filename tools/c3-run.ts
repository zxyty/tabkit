// 调试用：在命令行里跑 ESP32-C3（真 ROM + 真固件），打印串口输出、没实现的寄存器、停在哪。
//   node tools/c3-run.ts [--seconds 2] [--unknown] [--send "print(1+1)\r\n" --at 1.5] [--trace-faults]
import { readFileSync } from 'node:fs';
import { Esp32C3, elfSymbols } from '../packages/mcu-esp32c3/src/soc.ts';

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1]; };
const has = (n: string) => process.argv.includes(n);
const dir = new URL('../out/esp32c3/', import.meta.url);
const romElf = readFileSync(new URL('esp32c3_rev3_rom.elf', dir)), syms = elfSymbols(romElf);
const sym = (pc: number) => { let best = null; for (const s of syms) { if (s.addr > pc) break; if (s.addr >= 0x40000000) best = s; } return best && pc - best.addr < 0x2000 ? `${best.name}+0x${(pc - best.addr).toString(16)}` : pc >= 0x42000000 && pc < 0x42800000 ? '(应用，闪存里)' : pc >= 0x40380000 && pc < 0x403e0000 ? '(RAM 里的代码)' : '?'; };
const soc = new Esp32C3({ rom: romElf, flash: readFileSync(new URL(arg('--flash', 'micropython.bin')!, dir)) });
for (const n of soc.notes) console.log('   注意：' + n);
const lines: Record<string, string> = { uart0: '', usb: '' }, only = arg('--port-show');
soc.onUart = (b, port) => { if (only && only !== port) return; if (b === 10) { console.log(`[${port} ${soc.time.toFixed(4)}s] ${lines[port]}`); lines[port] = ''; } else if (b !== 13) lines[port] += b >= 32 && b < 127 ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`; };
const unknown = new Map<string, number>();
if (has('--unknown')) soc.onUnknown = (k, a, v) => { const key = `${k} 0x${a.toString(16)}`; if (!unknown.has(key) && has('--verbose')) console.log(`   寄存器 ${key}${k === 'w' ? ` = 0x${(v >>> 0).toString(16)}` : ''}   @ ${sym(soc.cpu.pc)} pc=0x${soc.cpu.pc.toString(16)}`); unknown.set(key, (unknown.get(key) ?? 0) + 1); };
// --trace 0x60033,0x60034 [--trace-from 秒]：这几页寄存器的每次读写都打出来（连续重复的合并计数）
if (arg('--trace')) { const pages = new Set(arg('--trace')!.split(',').map((x) => +x)), from = +arg('--trace-from', '0')!; let last = '', rpt = 0, n = 0; soc.onTrace = (k, a, v) => { if (!pages.has(a >>> 12) || soc.time < from || n > 20000) return; const line = `${k} 0x${a.toString(16)} ${k === 'w' ? '=' : '→'} 0x${(v >>> 0).toString(16)} @0x${soc.cpu.pc.toString(16)}`; if (line === last) { rpt++; return; } if (rpt) console.log(`      （重复 ${rpt} 次）`); rpt = 0; last = line; n++; console.log(`   T ${soc.time.toFixed(4)} ${line} ${sym(soc.cpu.pc)}`); }; }
let faults = 0;
soc.cpu.onFault = (cause, pc, info) => { if (faults++ < 12 || has('--trace-faults')) console.log(`   异常 cause=${cause} pc=0x${pc.toString(16)} ${sym(pc)} info=0x${(info >>> 0).toString(16)} ra=0x${(soc.cpu.x[1] >>> 0).toString(16)} ${sym(soc.cpu.x[1] >>> 0)}`); return false; };
const total = +arg('--seconds', '1')!, sendAt = +arg('--at', '-1')!, text = arg('--send');
const t0 = performance.now(); let sent = false;
for (let t = 0; t < total; t += 0.01) {
  soc.run(0.01);
  if (text && !sent && soc.time >= sendAt) { soc.send(text.replace(/\\r/g, '\r').replace(/\\n/g, '\n'), (arg('--port', 'uart0') as any)); sent = true; }
}
for (const [p, l] of Object.entries(lines)) if (l) console.log(`[${p} … ${soc.time.toFixed(4)}s] ${l}`);
if (unknown.size) console.log('--- 没专门实现的寄存器（按页）：' + [...new Set([...unknown.keys()].map((k) => k.slice(2, -3) + 'xxx'))].join(' '));
const wall = (performance.now() - t0) / 1000;
console.log(`--- 仿真 ${soc.time.toFixed(3)} 秒，${(soc.cpu.cycles / 1e6).toFixed(1)}M 条指令，用时 ${wall.toFixed(1)} 秒（${(soc.cpu.cycles / 1e6 / wall).toFixed(0)} MIPS，实时的 ${(soc.time / wall).toFixed(2)} 倍）`);
console.log(`--- 中断：${soc.irqState()}`);
console.log(`--- 停在 pc=0x${soc.cpu.pc.toString(16)} ${sym(soc.cpu.pc)}，ra=0x${(soc.cpu.x[1] >>> 0).toString(16)} ${sym(soc.cpu.x[1] >>> 0)}，${soc.cpu.waiting ? '在 WFI 里睡着' : '在跑'}，mcause=0x${(soc.cpu.mcause >>> 0).toString(16)}`);
// --regs：打印通用寄存器；--dump 地址:长度:文件：把一段内存存成文件（配合 objdump -b binary -m riscv:rv32 -D --adjust-vma=地址 看停在哪段代码里）
if (has('--regs')) console.log('--- 寄存器：' + Array.from(soc.cpu.x, (v, i) => `x${i}=0x${(v >>> 0).toString(16)}`).join(' '));
if (arg('--dump')) { const [a, n, f] = arg('--dump')!.split(':'), buf = new Uint8Array(+n); for (let i = 0; i < +n; i++) buf[i] = soc.mem.read8(+a + i); (await import('node:fs')).writeFileSync(f, buf); }
