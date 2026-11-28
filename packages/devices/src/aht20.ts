// AHT20 温湿度传感器（Aosong，I2C，地址 0x38）。按数据手册实现驱动程序会用到的部分：
// 读状态字节（bit7 = 忙，bit3 = 已校准）、0xBE 初始化、0xAC 触发测量、0xBA 软复位；
// 测量要 80 毫秒，没到时间读回来的状态是「忙」；结果是 20 位湿度 + 20 位温度，后面跟一个 CRC-8（多项式 0x31，初值 0xFF）。
// temp、humidity 是传感器周围的实际温湿度（由情景或学生来改）。没有模拟的：热惯性（真传感器要几秒到几十秒才跟上环境）、自发热、精度误差。
import type { I2cDevice } from '../../mcu-esp32c3/src/soc.ts';

export function crc8(bytes: ArrayLike<number>): number { let c = 0xff; for (let i = 0; i < bytes.length; i++) { c ^= bytes[i]; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x31) & 0xff : (c << 1) & 0xff; } return c; }

export class Aht20 implements I2cDevice {
  temp = 24; humidity = 55;
  calibrated = false;
  /** 现在的仿真时间（秒），用来判断测量做完没有 */
  now: () => number = () => 0;
  /** 触发了一次测量（这一刻的温湿度就是这次的结果） */
  onMeasure: (temp: number, humidity: number) => void = () => {};
  private cmd: number[] = [];
  private result = [0, 0, 0, 0, 0];             // 测量结果的 5 个字节
  private readyAt = 0;
  private out: number[] = [];

  start(read: boolean) {
    if (!read) { this.cmd = []; return; }
    const busy = this.now() < this.readyAt, status = (busy ? 0x80 : 0) | (this.calibrated ? 0x08 : 0) | 0x10;
    const frame = [status, ...(busy ? [0, 0, 0, 0, 0] : this.result)];
    this.out = [...frame, crc8(frame)];
  }
  write(b: number) { this.cmd.push(b); return true; }
  read() { return this.out.length ? this.out.shift()! : 0xff; }
  stop() {
    const [c] = this.cmd; this.cmd = [];
    if (c === 0xbe) this.calibrated = true;
    else if (c === 0xba) { this.calibrated = false; this.readyAt = 0; this.result = [0, 0, 0, 0, 0]; }
    else if (c === 0xac) {
      const clamp = (v: number) => Math.max(0, Math.min(0xfffff, Math.round(v * 0x100000)));
      const h = clamp(this.humidity / 100), t = clamp((this.temp + 50) / 200);
      this.result = [(h >> 12) & 0xff, (h >> 4) & 0xff, ((h & 0x0f) << 4) | ((t >> 16) & 0x0f), (t >> 8) & 0xff, t & 0xff];
      this.readyAt = this.now() + 0.075;
      this.onMeasure(this.temp, this.humidity);
    }
  }
}
