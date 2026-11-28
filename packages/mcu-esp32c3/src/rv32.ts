// RV32IMC 处理器核心（ESP32-C3 的 CPU）：基础整数指令、乘除法（M）、压缩指令（C）、CSR、机器模式的异常和中断。
// 按 RISC-V 非特权规范 20191213 和特权规范 1.12 实现；C3 没有 A/F/D 扩展，没有 S 模式。
// 中断：C3 的 CPU 有 31 条中断线（1–31），mtvec 是向量模式，第 n 条线进 mtvec.base + 4n，mcause = 0x80000000 | n。
// 线的优先级和阈值在 SoC 的中断矩阵里（外设层），核心只看 mip & mie。

export interface Mmio { read(addr: number, size: 1 | 2 | 4): number; write(addr: number, size: 1 | 2 | 4, value: number): void }
type Region = { base: number; end: number; u8: Uint8Array; dv: DataView; writable: boolean; name: string };

/** 地址空间：若干段内存（RAM / ROM / 映射进来的闪存），其余地址交给外设 */
export class Memory {
  regions: Region[] = [];
  mmio: Mmio = { read: () => 0, write: () => {} };
  /** 按地址高 16 位直接查表（每 64KB 一格，一格里最多一段内存），取指令和读写内存都不用再逐段比较 */
  table: Array<Region | null> = new Array(65536).fill(null);
  add(name: string, base: number, size: number, writable = true, data?: Uint8Array): Uint8Array {
    const u8 = data && data.length === size ? data : new Uint8Array(size); if (data && data !== u8) u8.set(data.subarray(0, size));
    const r: Region = { base: base >>> 0, end: (base >>> 0) + size, u8, dv: new DataView(u8.buffer, u8.byteOffset, size), writable, name };
    this.regions.push(r);
    for (let p = r.base >>> 16; p <= (r.end - 1) >>> 16; p++) { if (this.table[p]) throw new Error(`内存段 ${name} 和 ${this.table[p]!.name} 落在同一个 64KB 格子里`); this.table[p] = r; }
    return u8;
  }
  find(addr: number): Region | null { const r = this.table[addr >>> 16]; return r !== null && addr >= r.base && addr < r.end ? r : null; }
  read8(a: number) { a >>>= 0; const r = this.find(a); return r ? r.u8[a - r.base] : this.mmio.read(a, 1) & 0xff; }
  read16(a: number) { a >>>= 0; const r = this.find(a); return r && a + 2 <= r.end ? r.dv.getUint16(a - r.base, true) : r ? this.read8(a) | (this.read8(a + 1) << 8) : this.mmio.read(a, 2) & 0xffff; }
  read32(a: number) { a >>>= 0; const r = this.find(a); return r && a + 4 <= r.end ? r.dv.getInt32(a - r.base, true) : r ? this.read16(a) | (this.read16(a + 2) << 16) : this.mmio.read(a, 4) | 0; }
  write8(a: number, v: number) { a >>>= 0; const r = this.find(a); if (!r) this.mmio.write(a, 1, v & 0xff); else if (r.writable) r.u8[a - r.base] = v; }
  write16(a: number, v: number) { a >>>= 0; const r = this.find(a); if (!r) this.mmio.write(a, 2, v & 0xffff); else if (r.writable) { if (a + 2 <= r.end) r.dv.setUint16(a - r.base, v, true); else { this.write8(a, v); this.write8(a + 1, v >> 8); } } }
  write32(a: number, v: number) { a >>>= 0; const r = this.find(a); if (!r) this.mmio.write(a, 4, v | 0); else if (r.writable) { if (a + 4 <= r.end) r.dv.setInt32(a - r.base, v, true); else { this.write16(a, v); this.write16(a + 2, v >>> 16); } } }
}

export const CAUSE = { ILLEGAL: 2, BREAKPOINT: 3, LOAD_FAULT: 5, STORE_FAULT: 7, ECALL_U: 8, ECALL_M: 11 } as const;
const MSTATUS_MIE = 1 << 3, MSTATUS_MPIE = 1 << 7, MSTATUS_MPP = 3 << 11;

/** 无符号 32×32 的高 32 位 */
function mulhu(a: number, b: number): number {
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
  const mid = (p00 >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);
  return (p11 + (p01 >>> 16) + (p10 >>> 16) + (mid >>> 16)) >>> 0;
}

export class RV32 {
  x = new Int32Array(32);
  pc = 0;
  /** 已执行的指令数（C3 上大致一条指令一个时钟周期，用它当时钟） */
  cycles = 0;
  priv = 3;                       // 3 = 机器模式，0 = 用户模式
  mstatus = MSTATUS_MPP; mie = 0; mip = 0; mtvec = 0; mepc = 0; mcause = 0; mtval = 0; mscratch = 0;
  /** 其余 CSR（PMP、调试、C3 自定义的 0x7E0…、0x800…）：读回写入的值 */
  csrs = new Map<number, number>();
  waiting = false;                // WFI：等中断
  /** ESP32-C3 的中断开关在芯片的中断矩阵里，mie 相当于全开：置 true 后忽略对 mie 的写入 */
  lockMie = false;
  /** 取到非法指令、访问没映射的地址时调用（调试用）；返回 true 表示已处理，不进异常 */
  onFault: ((cause: number, pc: number, info: number) => boolean) | null = null;
  mem: Memory;

  constructor(mem: Memory) { this.mem = mem; }
  reset(pc: number) { this.x.fill(0); this.pc = pc >>> 0; this.priv = 3; this.mstatus = MSTATUS_MPP; this.mip = 0; this.mie = this.lockMie ? -1 : 0; this.waiting = false; }

  /** 外设拉高 / 放下第 n 条中断线 */
  irq(n: number, level: boolean) { if (level) this.mip |= 1 << n; else this.mip &= ~(1 << n); }

  private readCsr(n: number): number {
    switch (n) {
      case 0x300: return this.mstatus; case 0x301: return 0x40001104 | 0;          // misa: RV32 IMC
      case 0x304: return this.mie; case 0x305: return this.mtvec; case 0x340: return this.mscratch;
      case 0x341: return this.mepc; case 0x342: return this.mcause; case 0x343: return this.mtval; case 0x344: return this.mip;
      case 0xb00: case 0xc00: case 0xb02: case 0xc02: case 0x7e2: case 0x802: return this.cycles | 0;   // mcycle / minstret / C3 的性能计数（ROM 的延时函数读 0x802 数 CPU 周期）
      case 0xb80: case 0xc80: case 0xb82: case 0xc82: return (this.cycles / 4294967296) | 0;
      case 0xf11: return 0x612; case 0xf12: return 0x80000001 | 0; case 0xf13: return 1; case 0xf14: return 0;   // mvendorid（乐鑫）、marchid、mimpid、mhartid
      default: return this.csrs.get(n) ?? 0;
    }
  }
  private writeCsr(n: number, v: number) {
    switch (n) {
      case 0x300: this.mstatus = (v & (MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP | (1 << 17) | (1 << 21))) | 0; break;
      case 0x304: if (!this.lockMie) this.mie = v; break; case 0x305: this.mtvec = v; break; case 0x340: this.mscratch = v; break;
      case 0x341: this.mepc = v & ~1; break; case 0x342: this.mcause = v; break; case 0x343: this.mtval = v; break;
      case 0x344: break;                                                            // mip 由外设驱动
      case 0x301: case 0xf11: case 0xf12: case 0xf13: case 0xf14: break;
      default: this.csrs.set(n, v);
    }
  }

  trap(cause: number, tval = 0, interrupt = false) {
    this.mepc = this.pc; this.mcause = interrupt ? (0x80000000 | cause) | 0 : cause; this.mtval = tval;
    // MPIE ← MIE，MIE ← 0，MPP ← 当前特权级
    const mie = (this.mstatus >> 3) & 1;
    this.mstatus = (this.mstatus & ~(MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP)) | (mie << 7) | (this.priv << 11);
    this.priv = 3;
    const base = this.mtvec & ~3;
    this.pc = (interrupt && (this.mtvec & 1) ? base + 4 * cause : base) >>> 0;
  }
  private fault(cause: number, info: number) { if (this.onFault?.(cause, this.pc, info)) return; this.trap(cause, info); }

  /** 执行 n 条指令（中途 WFI 且没有中断时提前返回）。返回实际执行的条数。 */
  run(n: number): number {
    const x = this.x, mem = this.mem, table = mem.table; let done = 0;
    // 取指令的快速路径：记住当前这段代码所在的内存，只要 pc 还在里面就直接读
    let cdv: DataView | null = null, cbase = 0, climit = 0;
    while (done < n) {
      // 中断：机器模式下看 mstatus.MIE，用户模式下总是可以进
      const pend = this.mip & this.mie;
      if (pend !== 0 || this.waiting) {
        if (pend !== 0 && (this.priv < 3 || (this.mstatus & MSTATUS_MIE) !== 0)) { this.waiting = false; this.trap(31 - Math.clz32(pend), 0, true); }
        else if (this.waiting) { if (pend !== 0) this.waiting = false; else break; }
      }
      const pc = this.pc;
      let inst: number, len = 2;
      if (pc >= cbase && pc < climit) { const o = pc - cbase; inst = cdv!.getUint16(o, true); if ((inst & 3) === 3) { inst = (inst | (cdv!.getUint16(o + 2, true) << 16)) | 0; len = 4; } }
      else {
        const r = table[pc >>> 16];
        if (r !== null && pc >= r.base && pc + 4 <= r.end) { cdv = r.dv; cbase = r.base; climit = r.end - 3; }
        inst = mem.read16(pc); if ((inst & 3) === 3) { inst = (inst | (mem.read16(pc + 2) << 16)) | 0; len = 4; }
      }
      let next = (pc + len) >>> 0;
      done++; this.cycles++;

      if (len === 4) {
        const op = inst & 0x7f, rd = (inst >> 7) & 31, f3 = (inst >> 12) & 7, rs1 = (inst >> 15) & 31, rs2 = (inst >> 20) & 31;
        switch (op) {
          case 0x37: if (rd) x[rd] = inst & 0xfffff000; break;                                             // LUI
          case 0x17: if (rd) x[rd] = (pc + (inst & 0xfffff000)) | 0; break;                                 // AUIPC
          case 0x6f: { const imm = ((inst >> 31) << 20) | (inst & 0xff000) | ((inst >> 9) & 0x800) | ((inst >> 20) & 0x7fe); if (rd) x[rd] = next; next = (pc + imm) >>> 0; break; }   // JAL
          case 0x67: { const t = (x[rs1] + (inst >> 20)) & ~1; if (rd) x[rd] = next; next = t >>> 0; break; }  // JALR
          case 0x63: {                                                                                       // 条件分支
            const a = x[rs1], b = x[rs2]; let take: boolean;
            switch (f3) { case 0: take = a === b; break; case 1: take = a !== b; break; case 4: take = a < b; break; case 5: take = a >= b; break; case 6: take = (a >>> 0) < (b >>> 0); break; case 7: take = (a >>> 0) >= (b >>> 0); break; default: this.fault(CAUSE.ILLEGAL, inst); continue; }
            if (take) next = (pc + (((inst >> 31) << 12) | ((inst << 4) & 0x800) | ((inst >> 20) & 0x7e0) | ((inst >> 7) & 0x1e))) >>> 0;
            break;
          }
          case 0x03: {                                                                                       // 读内存
            const a = (x[rs1] + (inst >> 20)) >>> 0; let v: number;
            switch (f3) { case 0: v = (mem.read8(a) << 24) >> 24; break; case 1: v = (mem.read16(a) << 16) >> 16; break; case 2: v = mem.read32(a); break; case 4: v = mem.read8(a); break; case 5: v = mem.read16(a); break; default: this.fault(CAUSE.ILLEGAL, inst); continue; }
            if (rd) x[rd] = v; break;
          }
          case 0x23: {                                                                                       // 写内存
            const a = (x[rs1] + (((inst >> 25) << 5) | rd)) >>> 0;
            switch (f3) { case 0: mem.write8(a, x[rs2]); break; case 1: mem.write16(a, x[rs2]); break; case 2: mem.write32(a, x[rs2]); break; default: this.fault(CAUSE.ILLEGAL, inst); continue; }
            break;
          }
          case 0x13: {                                                                                       // 立即数运算
            const a = x[rs1], imm = inst >> 20; let v: number;
            switch (f3) {
              case 0: v = a + imm; break; case 2: v = a < imm ? 1 : 0; break; case 3: v = (a >>> 0) < (imm >>> 0) ? 1 : 0; break;
              case 4: v = a ^ imm; break; case 6: v = a | imm; break; case 7: v = a & imm; break;
              case 1: v = a << (imm & 31); break; default: v = (inst >>> 30) & 1 ? a >> (imm & 31) : a >>> (imm & 31);
            }
            if (rd) x[rd] = v; break;
          }
          case 0x33: {                                                                                       // 寄存器运算、乘除
            const a = x[rs1], b = x[rs2], f7 = inst >>> 25; let v: number;
            if (f7 === 1) {
              switch (f3) {
                case 0: v = Math.imul(a, b); break;
                case 1: { const h = mulhu(a >>> 0, b >>> 0); v = h - (a < 0 ? b : 0) - (b < 0 ? a : 0); break; }                       // MULH
                case 2: v = mulhu(a >>> 0, b >>> 0) - (a < 0 ? b : 0); break;                                                         // MULHSU
                case 3: v = mulhu(a >>> 0, b >>> 0); break;
                case 4: v = b === 0 ? -1 : a === -2147483648 && b === -1 ? a : (a / b) | 0; break;                                      // DIV
                case 5: v = b === 0 ? -1 : ((a >>> 0) / (b >>> 0)) | 0; break;                                                          // DIVU
                case 6: v = b === 0 ? a : a === -2147483648 && b === -1 ? 0 : a % b; break;                                             // REM
                default: v = b === 0 ? a : ((a >>> 0) % (b >>> 0)) | 0;                                                                 // REMU
              }
            } else {
              switch (f3) {
                case 0: v = f7 === 0x20 ? a - b : a + b; break; case 1: v = a << (b & 31); break; case 2: v = a < b ? 1 : 0; break; case 3: v = (a >>> 0) < (b >>> 0) ? 1 : 0; break;
                case 4: v = a ^ b; break; case 5: v = f7 === 0x20 ? a >> (b & 31) : a >>> (b & 31); break; case 6: v = a | b; break; default: v = a & b;
              }
            }
            if (rd) x[rd] = v; break;
          }
          case 0x0f: break;                                                                                  // FENCE：没有缓存要刷
          case 0x73: {                                                                                       // 系统指令
            if (f3 === 0) {
              const f12 = inst >>> 20;
              if (f12 === 0) { this.fault(this.priv === 3 ? CAUSE.ECALL_M : CAUSE.ECALL_U, 0); continue; }
              if (f12 === 1) { this.fault(CAUSE.BREAKPOINT, pc); continue; }
              if (f12 === 0x302) {                                                                           // MRET
                const mpie = (this.mstatus >> 7) & 1; this.priv = (this.mstatus >> 11) & 3;
                this.mstatus = (this.mstatus & ~(MSTATUS_MIE | MSTATUS_MPP)) | (mpie << 3) | MSTATUS_MPIE;
                next = this.mepc >>> 0; break;
              }
              if (f12 === 0x105) { this.waiting = true; break; }                                             // WFI
              this.fault(CAUSE.ILLEGAL, inst); continue;
            }
            const n = inst >>> 20, old = this.readCsr(n), src = f3 & 4 ? rs1 : x[rs1];
            switch (f3 & 3) { case 1: this.writeCsr(n, src); break; case 2: if (rs1) this.writeCsr(n, old | src); break; case 3: if (rs1) this.writeCsr(n, old & ~src); break; default: this.fault(CAUSE.ILLEGAL, inst); continue; }
            if (rd) x[rd] = old; break;
          }
          default: this.fault(CAUSE.ILLEGAL, inst); continue;
        }
      } else {
        // 压缩指令（16 位）。寄存器 rd'/rs1'/rs2' 是 x8–x15。
        const f3 = (inst >> 13) & 7, q = inst & 3, r1 = 8 + ((inst >> 7) & 7), r2 = 8 + ((inst >> 2) & 7), rd = (inst >> 7) & 31, rs2 = (inst >> 2) & 31;
        const imm6 = (((inst >> 12) & 1) ? -32 : 0) | ((inst >> 2) & 31);
        if (q === 0) {
          switch (f3) {
            case 0: { const imm = ((inst >> 7) & 0x30) | ((inst >> 1) & 0x3c0) | ((inst >> 4) & 4) | ((inst >> 2) & 8); if (imm === 0) { this.fault(CAUSE.ILLEGAL, inst); continue; } x[r2] = x[2] + imm; break; }   // C.ADDI4SPN
            case 2: x[r2] = mem.read32((x[r1] + (((inst >> 7) & 0x38) | ((inst >> 4) & 4) | ((inst << 1) & 0x40))) >>> 0); break;      // C.LW
            case 6: mem.write32((x[r1] + (((inst >> 7) & 0x38) | ((inst >> 4) & 4) | ((inst << 1) & 0x40))) >>> 0, x[r2]); break;      // C.SW
            default: this.fault(CAUSE.ILLEGAL, inst); continue;
          }
        } else if (q === 1) {
          switch (f3) {
            case 0: if (rd) x[rd] = x[rd] + imm6; break;                                                     // C.ADDI / C.NOP
            case 1: case 5: {                                                                                // C.JAL / C.J
              const imm = (((inst >> 12) & 1) ? -2048 : 0) | ((inst >> 1) & 0x800) | ((inst >> 7) & 0x10) | ((inst >> 1) & 0x300) | ((inst << 2) & 0x400) | ((inst >> 1) & 0x40) | ((inst << 1) & 0x80) | ((inst >> 2) & 0xe) | ((inst << 3) & 0x20);
              if (f3 === 1) x[1] = next; next = (pc + imm) >>> 0; break;
            }
            case 2: if (rd) x[rd] = imm6; break;                                                             // C.LI
            case 3:
              if (rd === 2) { const imm = (((inst >> 12) & 1) ? -512 : 0) | ((inst >> 3) & 0x200) | ((inst >> 2) & 0x10) | ((inst << 1) & 0x40) | ((inst << 4) & 0x180) | ((inst << 3) & 0x20); if (imm === 0) { this.fault(CAUSE.ILLEGAL, inst); continue; } x[2] = x[2] + imm; }   // C.ADDI16SP
              else { if (imm6 === 0) { this.fault(CAUSE.ILLEGAL, inst); continue; } if (rd) x[rd] = imm6 << 12; }                        // C.LUI
              break;
            case 4: {
              const sub = (inst >> 10) & 3, sh = ((inst >> 7) & 0x20) | ((inst >> 2) & 31);
              if (sub === 0) x[r1] = x[r1] >>> (sh & 31);                                                    // C.SRLI
              else if (sub === 1) x[r1] = x[r1] >> (sh & 31);                                                // C.SRAI
              else if (sub === 2) x[r1] = x[r1] & imm6;                                                      // C.ANDI
              else { if ((inst >> 12) & 1) { this.fault(CAUSE.ILLEGAL, inst); continue; }
                switch ((inst >> 5) & 3) { case 0: x[r1] = x[r1] - x[r2]; break; case 1: x[r1] = x[r1] ^ x[r2]; break; case 2: x[r1] = x[r1] | x[r2]; break; default: x[r1] = x[r1] & x[r2]; } }
              break;
            }
            default: {                                                                                       // C.BEQZ / C.BNEZ
              const imm = (((inst >> 12) & 1) ? -256 : 0) | ((inst >> 4) & 0x100) | ((inst << 1) & 0xc0) | ((inst << 3) & 0x20) | ((inst >> 7) & 0x18) | ((inst >> 2) & 6);
              if ((x[r1] === 0) === (f3 === 6)) next = (pc + imm) >>> 0;
            }
          }
        } else if (q === 2) {
          switch (f3) {
            case 0: if (rd) x[rd] = x[rd] << (((inst >> 7) & 0x20 | rs2) & 31); break;                       // C.SLLI
            case 2: { if (!rd) { this.fault(CAUSE.ILLEGAL, inst); continue; } x[rd] = mem.read32((x[2] + (((inst >> 7) & 0x20) | ((inst >> 2) & 0x1c) | ((inst << 4) & 0xc0))) >>> 0); break; }   // C.LWSP
            case 4:
              if (((inst >> 12) & 1) === 0) { if (rs2 === 0) { if (!rd) { this.fault(CAUSE.ILLEGAL, inst); continue; } next = (x[rd] & ~1) >>> 0; } else if (rd) x[rd] = x[rs2]; }   // C.JR / C.MV
              else if (rs2 === 0) { if (rd === 0) { this.fault(CAUSE.BREAKPOINT, pc); continue; } const t = (x[rd] & ~1) >>> 0; x[1] = next; next = t; }                    // C.EBREAK / C.JALR
              else if (rd) x[rd] = x[rd] + x[rs2];                                                           // C.ADD
              break;
            case 6: mem.write32((x[2] + (((inst >> 7) & 0x3c) | ((inst >> 1) & 0xc0))) >>> 0, x[rs2]); break;   // C.SWSP
            default: this.fault(CAUSE.ILLEGAL, inst); continue;
          }
        } else { this.fault(CAUSE.ILLEGAL, inst); continue; }
      }
      this.pc = next;
    }
    return done;
  }
}
