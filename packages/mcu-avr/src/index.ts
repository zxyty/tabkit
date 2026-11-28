// Arduino Uno（ATmega328P，16MHz），封装 avr8js：跑真的 .hex 固件，把引脚变化报出来。
import { CPU, avrInstruction, AVRIOPort, portBConfig, portCConfig, portDConfig, AVRTimer, timer0Config, timer1Config, timer2Config, AVRUSART, usart0Config, PinState } from 'avr8js';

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
  private ports: Array<[AVRIOPort, (bit: number) => string | null]>;

  constructor(hex: string) {
    this.cpu = new CPU(new Uint16Array(0x8000));
    loadHex(hex, new Uint8Array(this.cpu.progMem.buffer));
    const b = new AVRIOPort(this.cpu, portBConfig), c = new AVRIOPort(this.cpu, portCConfig), d = new AVRIOPort(this.cpu, portDConfig);
    new AVRTimer(this.cpu, timer0Config); new AVRTimer(this.cpu, timer1Config); new AVRTimer(this.cpu, timer2Config);
    const usart = new AVRUSART(this.cpu, usart0Config, F_CPU);
    usart.onByteTransmit = (v) => { this.serial += String.fromCharCode(v); };
    this.ports = [[d, (i) => `D${i}`], [b, (i) => (i <= 5 ? `D${i + 8}` : null)], [c, (i) => (i <= 5 ? `A${i}` : null)]];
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
    if (cur) this.onPin(next);
  }

  /** 已经跑过的仿真时间（秒） */
  get time() { return this.cpu.cycles / F_CPU; }

  /** 往前跑到仿真时间 t（秒） */
  runUntil(t: number) {
    const target = t * F_CPU, cpu = this.cpu;
    while (cpu.cycles < target) { avrInstruction(cpu); cpu.tick(); }
  }
}
