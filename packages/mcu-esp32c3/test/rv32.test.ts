// 处理器核心的验证：跑真编译器编出来的自检程序（test/prog/test.c，六种编译方式），
// 把它报的每个结果和这里用 JavaScript（大整数、node:crypto）独立算出来的对。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Memory, RV32 } from '../src/rv32.ts';

const u32 = (x: number | bigint) => Number(BigInt.asUintN(32, BigInt(x)));
function reference(): number[] {
  let h = 0; const mix = (v: number) => { h = Math.imul((h ^ v) >>> 0, 16777619) >>> 0; h = (h ^ (h >>> 13)) >>> 0; };
  let s = 2463534242; const rnd = () => { s = (s ^ (s << 13)) >>> 0; s = (s ^ (s >>> 17)) >>> 0; s = (s ^ (s << 5)) >>> 0; return s; };
  const out: number[] = [];
  // 算术
  h = 2166136261;
  for (let i = 0; i < 4000; i++) {
    let a = rnd(), b = rnd();
    if ((i & 15) === 0) b = 0; if ((i & 15) === 1) { a = 0x80000000; b = 0xffffffff; } if ((i & 15) === 2) b = a; if ((i & 15) === 3) a &= 0xff; if ((i & 15) === 4) b = (1 << (b & 31)) >>> 0;
    const sa = a | 0, sb = b | 0, sh = b & 31, A = BigInt(a), B = BigInt(b), SA = BigInt(sa), SB = BigInt(sb);
    mix(u32(A + B)); mix(u32(A - B)); mix(u32(A * B)); mix((a ^ b) >>> 0); mix((a | b) >>> 0); mix((a & b) >>> 0);
    mix(u32(A << BigInt(sh))); mix(u32(A >> BigInt(sh))); mix(u32(SA >> BigInt(sh)));
    mix(+(sa < sb)); mix(+(a < b)); mix(+(sa >= sb)); mix(+(a === b));
    mix(u32((SA * SB) >> 32n)); mix(u32((A * B) >> 32n)); mix(u32((SA * B) >> 32n));
    const overflow = sa === -2147483648 && sb === -1;
    mix(b === 0 ? 0xffffffff : overflow ? a : u32(SA / SB)); mix(b === 0 ? a : overflow ? 0 : u32(SA % SB));
    mix(b === 0 ? 0xffffffff : u32(A / B)); mix(b === 0 ? a : u32(A % B));
    mix(((a << 24) >> 24) >>> 0); mix(((a << 16) >> 16) >>> 0); mix(b & 0xff); mix(b & 0xffff);
  }
  out.push(h);
  // CRC32
  const data = new Uint8Array(1024); for (let i = 0; i < 1024; i++) data[i] = (i * 131 + (i >> 3)) & 0xff;
  let c = 0xffffffff; for (const byte of data) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } out.push(~c >>> 0);
  // SHA-256
  for (const msg of [Buffer.from('Tabkit runs real firmware in the browser: RV32IMC'), Buffer.from(data.subarray(0, 200))]) { const d = createHash('sha256').update(msg).digest(); for (let i = 0; i < 8; i++) out.push(d.readUInt32BE(i * 4)); }
  // 控制流
  h = 2166136261; const fib = (n: number): number => (n < 2 ? n : fib(n - 1) + fib(n - 2)); mix(fib(20));
  let acc = 7;
  for (let i = 0; i < 200; i++) {
    const y = i * 31 + 5, x = acc | 0;
    acc = ([x + y, x - y, Math.imul(x, y), x ^ y][i & 3]) >>> 0;
    switch (i % 7) { case 0: acc = (acc + 3) >>> 0; break; case 1: acc = (acc ^ 0x55) >>> 0; break; case 2: acc = (acc - i) >>> 0; break; case 3: acc = (acc << 1) >>> 0; break; case 4: acc = ((acc | 0) >> 1) >>> 0; break; case 5: acc = (0 - acc) >>> 0; break; default: acc = (acc + ((acc | 0) >> 3)) >>> 0; }
    mix(acc);
  }
  const tab = Array.from({ length: 64 }, (_, i) => ((i * 1021 - 30000) << 16) >> 16), bt = Array.from({ length: 64 }, (_, i) => ((i * 7 - 100) << 24) >> 24);
  let sum = 0; for (let i = 0; i < 64; i++) sum = (sum + tab[i] * bt[63 - i]) | 0; mix(sum >>> 0);
  out.push(h);
  // 异常和中断：ecall(11)、非法指令(2)、ebreak(3)；关着中断时请求不进；打开后进第 5 线；两条线同时来先进 17 再进 5；WFI 被第 5 线叫醒
  h = 2166136261;
  for (const v of [1, 11, 2, 2, 3, 3, 3, 0, 4, 5, 0x80000005, 6, (5 * 37 + 17) * 37 + 5, 7, ((5 * 37 + 17) * 37 + 5) * 37 + 5, 0x88, 0x40001104]) mix(v);
  out.push(h);
  return out;
}

function runProgram(file: string) {
  const mem = new Memory(), cpu = new RV32(mem), out: number[] = []; let exit: number | null = null, delayed = -1;
  mem.add('ram', 0x80000000, 1 << 20, true).set(readFileSync(new URL(file, import.meta.url)));
  mem.mmio = { read: () => 0, write: (a, _s, v) => {
    if (a === 0x10000000) exit = v >>> 0; else if (a === 0x10000008) out.push(v >>> 0);
    else if (a === 0x1000000c) { if (v & 0x100) delayed = v & 31; else cpu.irq(v & 31, true); }
    else if (a === 0x10000010) cpu.irq(v & 31, false);
  } };
  cpu.reset(0x80000000);
  const t0 = performance.now();
  while (exit === null && cpu.cycles < 80_000_000) { cpu.run(100_000); if (cpu.waiting && delayed >= 0) { cpu.irq(delayed, true); delayed = -1; } else if (cpu.waiting) break; }
  return { out, exit, cycles: cpu.cycles, mips: cpu.cycles / 1e6 / ((performance.now() - t0) / 1000) };
}

const expected = reference(), NAMES = ['算术（加减乘除、移位、比较、符号扩展，含除零和溢出）', 'CRC32', ...Array.from({ length: 8 }, (_, i) => `SHA-256(短) 第 ${i} 字`), ...Array.from({ length: 8 }, (_, i) => `SHA-256(200 字节) 第 ${i} 字`), '控制流（递归、函数指针、跳转表、带符号的字节和半字）', '异常和中断（ecall、非法指令、ebreak、优先级、WFI、mret）'];
for (const march of ['rv32imc', 'rv32im']) for (const opt of ['O0', 'O2', 'Os']) {
  const file = `./prog/bin/test-${march}-${opt}.bin`;
  test(`自检程序 ${march} -${opt}`, { skip: !existsSync(new URL(file, import.meta.url)) && '没有编好的程序：先跑 tools/build-rv-tests.sh' }, () => {
    const r = runProgram(file);
    assert.equal(r.exit, 0x600d, `程序没有正常结束（跑了 ${r.cycles} 条指令，报了 ${r.out.length} 个结果）`);
    r.out.forEach((v, i) => assert.equal(v.toString(16), expected[i].toString(16), NAMES[i]));
    assert.equal(r.out.length, expected.length);
    console.log(`   ${march} -${opt}：${r.cycles} 条指令，${r.mips.toFixed(0)} MIPS`);
  });
}
