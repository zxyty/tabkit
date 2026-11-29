// 一块「带着引导程序的虚拟 Uno」：芯片里跑的是真的 Optiboot 固件（Arduino AVR 核心自带的那份 hex，不随本仓库分发），
// 它的串口接在一条 SerialLink 上。用来验证烧录的协议：握手、写入、读回、重启去跑新程序，都是引导程序自己的代码在做。
// avr8js 没有实现「程序改写自己的程序存储器」这条指令（SPM），这里补上：页缓冲、擦一页、写一页。
// 串口：上一个字节程序还没取走时，下一个先在线上等着（真芯片有两级缓冲，再多的会丢；这里一个都不丢）。
// 和真板子不一样的地方：没有 USB 转串口芯片，复位是直接复位（没有 DTR 上那只电容），擦写一页不花时间。
import { CPU, avrInstruction, AVRIOPort, portBConfig, portCConfig, portDConfig, AVRTimer, timer0Config, timer1Config, timer2Config, AVRUSART, usart0Config, AVRWatchdog, watchdogConfig, AVRClock, clockConfig } from 'avr8js';
import { F_CPU, loadHex } from './index.ts';
import type { SerialLink } from './stk500.ts';

const BOOT = 0x7e00, PAGE = 128, SPMCSR = 0x57, MCUSR = 0x54, EXTRF = 0x02, UCSR0B = 0xc1, RXEN = 0x10;

export class VirtualUno implements SerialLink {
  cpu: CPU; private usart: AVRUSART; private rx: number[] = []; private tx: number[] = []; private buf = new Uint8Array(PAGE).fill(0xff);
  /** 引导程序交出控制权以后，板子串口上打印出来的字 */
  serial = '';
  /** 传输中把读回来的第几个字节弄错（测试「核对不上」用） */
  corrupt = -1; sent = 0;
  /** 擦了几页、写了几页（证明真的是引导程序在动存储器） */
  erased = 0; written = 0;
  /** D13（板上的灯）翻了几次 */
  blinks = 0;

  constructor(optibootHex: string) {
    const cpu = (this.cpu = new CPU(new Uint16Array(0x8000))); new Uint8Array(cpu.progMem.buffer).fill(0xff);
    loadHex(optibootHex, new Uint8Array(cpu.progMem.buffer));
    const b = new AVRIOPort(cpu, portBConfig); new AVRIOPort(cpu, portCConfig); new AVRIOPort(cpu, portDConfig);
    let led = false; b.addListener(() => { const on = b.pinState(5) === 1; if (on !== led) { led = on; this.blinks++; } });      // PinState.High = 1
    new AVRTimer(cpu, timer0Config); new AVRTimer(cpu, timer1Config); new AVRTimer(cpu, timer2Config);
    this.usart = new AVRUSART(cpu, usart0Config, F_CPU);
    this.usart.onByteTransmit = (v) => { this.tx.push(v); this.serial += String.fromCharCode(v); };
    new AVRWatchdog(cpu, watchdogConfig, new AVRClock(cpu, F_CPU, clockConfig));
    // 熔丝位 BOOTRST：任何复位都先进引导程序。看门狗复位也走这里（avr8js 随后会把 MCUSR 的 WDRF 置上，引导程序看到不是外部复位就直接去跑程序）
    // 真芯片复位时所有外设寄存器归零（定时器停、中断关、串口关）：一个一个写回 0，让外设自己也知道
    const reset = cpu.reset.bind(cpu); cpu.reset = () => { for (let a = 0x20; a < 0x100; a++) { if (a === 0xc6) continue; try { cpu.writeData(a, 0); } catch { /* 有的寄存器不让这么写 */ } } reset(); cpu.pc = BOOT >> 1; };
    this.power();
  }
  /** 外部复位（按复位键、DTR 拉一下） */
  private power() { this.cpu.reset(); this.cpu.data[MCUSR] = EXTRF; this.rx.length = 0; this.tx.length = 0; this.serial = ''; this.buf.fill(0xff); }
  get flash(): Uint8Array { return new Uint8Array(this.cpu.progMem.buffer); }

  /** SPM：按 SPMCSR 里的位做事。Z = r31:r30，要写的一个字在 r1:r0 */
  private spm() {
    const cpu = this.cpu, ctl = cpu.data[SPMCSR], z = cpu.data[30] | (cpu.data[31] << 8), page = z & ~(PAGE - 1), flash = this.flash;
    if (ctl & 0x01) {
      if (ctl & 0x02) { if (page < BOOT) { flash.fill(0xff, page, page + PAGE); this.erased++; } }
      else if (ctl & 0x04) { if (page < BOOT) { for (let i = 0; i < PAGE; i++) flash[page + i] &= this.buf[i]; this.written++; } this.buf.fill(0xff); }      // 写只能把 1 变成 0，所以要先擦
      else if (ctl & 0x10) this.buf.fill(0xff);
      else if (!(ctl & 0x08)) { const i = z & (PAGE - 2); this.buf[i] = cpu.data[0]; this.buf[i + 1] = cpu.data[1]; }
    }
    cpu.data[SPMCSR] = 0; cpu.pc++; cpu.cycles += 4;
  }
  /** 往前跑 seconds 秒，或者跑到 until() 为真 */
  run(seconds: number, until: () => boolean = () => false) {
    const cpu = this.cpu, stop = cpu.cycles + seconds * F_CPU; let n = 0;
    while (cpu.cycles < stop) {
      if (this.rx.length && !this.usart.rxBusy && cpu.data[UCSR0B] & RXEN && !(cpu.data[0xc0] & 0x80)) this.usart.writeByte(this.rx.shift()!);
      if (cpu.progMem[cpu.pc] === 0x95e8) this.spm(); else avrInstruction(cpu);
      cpu.tick();
      if (!(++n & 63) && until()) break;
    }
  }
  async write(data: Uint8Array) { this.rx.push(...data); }
  async read(n: number, ms: number) {
    this.run(ms / 1000, () => this.tx.length >= n);
    const out = Uint8Array.from(this.tx.splice(0, n)); for (let i = 0; i < out.length; i++) if (this.sent++ === this.corrupt) out[i] ^= 0x01; return out;
  }
  async reset() { this.power(); }
}
