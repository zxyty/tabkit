// Arduino Uno（ATmega328P，16MHz），封装 avr8js：跑真的 .hex 固件，把引脚变化报出来。
import { CPU, avrInstruction, AVRIOPort, portBConfig, portCConfig, portDConfig, AVRTimer, timer0Config, timer1Config, timer2Config, AVRUSART, usart0Config, PinState, AVRADC, adcConfig, AVRTWI, twiConfig, AVREEPROM, EEPROMMemoryBackend, eepromConfig } from 'avr8js';

/** I2C 总线上的一个器件（和 ESP32 那边用的是同一套接口） */
export interface I2cDevice { start?(read: boolean): void; write(byte: number): boolean | void; read(): number; stop?(): void }

export type PinChange = { pin: string; mode: 'out' | 'in'; level: 0 | 1; pullup: boolean };
export const F_CPU = 16_000_000;

/** Intel HEX → 程序存储器的字节 */
export function loadHex(hex: string, into: Uint8Array) {
  for (const line of hex.split(/\r?\n/)) {
    if (line[0] !== ':') continue;
    const n = parseInt(line.slice(1, 3), 16), addr = parseInt(line.slice(3, 7), 16), type = parseInt(line.slice(7, 9), 16);
    if (type === 0) for (let i = 0; i < n; i++) into[addr + i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16);
  }
}

export class Uno {
  cpu: CPU;
  serial = '';
  /** 引脚名（D0–D13、A0–A5）→ 当前状态 */
  pins: Record<string, PinChange> = {};
  onPin: (p: PinChange) => void = () => {};
  /** 一只脚上的「线电平」变了（板子输出高 = 1，输出低 = 0，松开当输入 = 1，因为这类总线都靠上拉）。在变化的那个时钟周期立刻报，给靠精确时间工作的器件用 */
  onLine: (pin: string, level: 0 | 1) => void = () => {};
  /** 程序第一次读某个端口的输入寄存器（digitalRead）：报出这个端口上的引脚名。上电默认就是输入的脚不会触发 onPin，靠这个知道程序在读它 */
  onRead: (pins: string[]) => void = () => {};
  private readSeen = new Set<number>();
  private line: Record<string, 0 | 1> = {};
  private ports: Array<[AVRIOPort, (bit: number) => string | null]>;
  private adc: AVRADC;
  private usart: AVRUSART; private rx: number[] = [];
  /** 地址 → 总线上的器件（没有就返回 null，主机会收到 NACK）。由外面的电路层提供：器件得真的接对了线才找得到 */
  i2cDevice: (addr: number) => I2cDevice | null = () => null;
  /** 程序用过 I2C（Wire）没有：用过以后 A4、A5 归总线管 */
  i2cUsed = false;
  /** 每只输出脚最近几次翻转的时刻（周期数）和翻转后的电平：用来认出 analogWrite 的 PWM */
  private edges: Record<string, Array<[number, 0 | 1]>> = {};

  constructor(hex: string) {
    this.cpu = new CPU(new Uint16Array(0x8000));
    loadHex(hex, new Uint8Array(this.cpu.progMem.buffer));
    const b = new AVRIOPort(this.cpu, portBConfig), c = new AVRIOPort(this.cpu, portCConfig), d = new AVRIOPort(this.cpu, portDConfig);
    new AVRTimer(this.cpu, timer0Config); new AVRTimer(this.cpu, timer1Config); new AVRTimer(this.cpu, timer2Config);
    const usart = new AVRUSART(this.cpu, usart0Config, F_CPU);
    usart.onByteTransmit = (v) => { this.serial += String.fromCharCode(v); };
    this.usart = usart; usart.onRxComplete = () => this.feed();
    // I2C（Wire 库用的 TWI 硬件）：不模拟线上的波形，直接把每一步交给地址对应的器件
    const twi = new AVRTWI(this.cpu, twiConfig, F_CPU); let dev: I2cDevice | null = null;
    twi.eventHandler = {
      start: () => { this.i2cUsed = true; twi.completeStart(); },
      stop: () => { dev?.stop?.(); dev = null; twi.completeStop(); },
      connectToSlave: (addr, write) => { dev?.stop?.(); dev = this.i2cDevice(addr); dev?.start?.(!write); twi.completeConnect(!!dev); },
      writeByte: (v) => { twi.completeWrite(!!dev && dev.write(v) !== false); },
      readByte: () => { twi.completeRead(dev ? dev.read() : 0xff); },
    };
    this.adc = new AVRADC(this.cpu, adcConfig);
    // 板上 1024 个字节的 EEPROM：全新的每一格都是 255；复位以后内容还在（这个对象不换）
    new AVREEPROM(this.cpu, new EEPROMMemoryBackend(1024), eepromConfig);
    this.ports = [[d, (i) => `D${i}`], [b, (i) => (i <= 5 ? `D${i + 8}` : null)], [c, (i) => (i <= 5 ? `A${i}` : null)]];
    [0x29, 0x23, 0x26].forEach((addr, k) => { const name = this.ports[k][1]; this.cpu.readHooks[addr] = (a) => { if (!this.readSeen.has(a)) { this.readSeen.add(a); this.onRead([0, 1, 2, 3, 4, 5, 6, 7].map(name).filter((x): x is string => !!x)); } return this.cpu.data[a]; }; });      // PIND、PINB、PINC
    for (const [port, name] of this.ports) {
      const read = () => { for (let i = 0; i < 8; i++) { const pin = name(i); if (pin) this.update(pin, port.pinState(i)); } };
      port.addListener(read); read();
    }
  }

  private update(pin: string, s: PinState) {
    const next: PinChange = { pin, mode: s === PinState.High || s === PinState.Low ? 'out' : 'in', level: s === PinState.High ? 1 : 0, pullup: s === PinState.InputPullUp };
    const cur = this.pins[pin];
    if (cur && cur.mode === next.mode && cur.level === next.level && cur.pullup === next.pullup) return;
    this.pins[pin] = next;
    const line: 0 | 1 = next.mode === 'out' ? next.level : 1; if (cur && line !== (this.line[pin] ?? 1)) { this.line[pin] = line; this.onLine(pin, line); } else this.line[pin] = line;
    if (cur && cur.mode === 'out' && next.mode === 'out') { const e = (this.edges[pin] ??= []); e.push([this.cpu.cycles, next.level]); if (e.length > 9) e.shift(); } else delete this.edges[pin];
    if (cur) this.onPin(next);
  }

  /** 按一下复位键：寄存器和内存清零，程序从头跑；EEPROM 里的东西还在。
   *  （真的断电再上电，对程序来说也是这样：内存里的变量都没了，EEPROM 还在。） */
  reset() {
    const cpu = this.cpu;
    for (let a = 0x20; a < 0x100; a++) { if (a === 0xc6) continue; try { cpu.writeData(a, 0); } catch { /* 有的寄存器不让这么写，不要紧 */ } }      // 0xC6 是串口的数据寄存器，写它会真的发一个字节
    cpu.data.fill(0); cpu.reset(); this.rx.length = 0; this.i2cUsed = false; this.edges = {}; this.readSeen.clear();
  }
  /** 断电的那段时间板子没有在跑：重新上电时把芯片的钟直接拨到现在 */
  skipTo(seconds: number) { this.cpu.cycles = Math.max(this.cpu.cycles, Math.round(seconds * F_CPU)); }
  /** 外面的电路把一只输入脚拉高 / 拉低（digitalRead 读到的就是它） */
  setInput(pin: string, high: boolean) { for (const [port, name] of this.ports) for (let i = 0; i < 8; i++) if (name(i) === pin) port.setPin(i, high); }
  /** 模拟输入脚 A0–A5 上的电压（伏），analogRead 按 5V 参考换算成 0–1023 */
  setAnalog(channel: number, volts: number) { this.adc.channelValues[channel] = Math.max(0, Math.min(5, volts)); }
  /** 这只脚是不是正在输出 PWM（analogWrite）：最近 12 毫秒里翻转了 4 次以上就算。返回占空比 0–1 和频率 */
  pwm(pin: string): { duty: number; freq: number } | null {
    const e = this.edges[pin]; if (!e || e.length < 5 || this.cpu.cycles - e[e.length - 5][0] > 0.012 * F_CPU) return null;
    const n = 3, first = e.length - n; let high = 0;                                              // 只看最近一个完整周期：换占空比时不会把新旧波形平均到一起
    for (let i = first; i < e.length - 1; i++) if (e[i][1]) high += e[i + 1][0] - e[i][0];
    const span = e[e.length - 1][0] - e[first][0];
    return span > 0 ? { duty: high / span, freq: F_CPU / (span / ((n - 1) / 2)) } : null;
  }
  /** 往板子的串口里送字（串口监视器里打的字）。一个字节一个字节按波特率送进去 */
  sendSerial(text: string) { for (const b of new TextEncoder().encode(text)) this.rx.push(b); this.feed(); }
  private feed() { if (this.rx.length && !this.usart.rxBusy) this.usart.writeByte(this.rx.shift()!); }
  /** 取走串口上新出来的字 */
  takeSerial(): string { const s = this.serial; this.serial = ''; return s; }

  /** 过 seconds 秒（精确到一个时钟周期）以后做一件事 */
  after(seconds: number, fn: () => void) { this.cpu.addClockEvent(fn, Math.max(1, Math.round(seconds * F_CPU))); }
  /** 已经跑过的仿真时间（秒） */
  get time() { return this.cpu.cycles / F_CPU; }

  /** 往前跑到仿真时间 t（秒） */
  runUntil(t: number) {
    const target = t * F_CPU, cpu = this.cpu;
    while (cpu.cycles < target) { avrInstruction(cpu); cpu.tick(); }
  }
}
