// SSD1306 屏幕控制器（128×64 单色 OLED，I2C 接口）。按数据手册（Solomon Systech SSD1306 Rev 1.1）实现驱动程序实际会用到的部分：
// 控制字节（0x00 后面是命令，0x40 后面是显示数据）、寻址模式、列 / 页范围、开关显示、反色、对比度。
// 显存 1024 字节：每页 8 行，一个字节是一列里竖着的 8 个点，最低位在上。
import type { I2cDevice } from '../../mcu-esp32c3/src/soc.ts';

/** 命令后面跟几个参数字节 */
const ARGS: Record<number, number> = { 0x20: 1, 0x21: 2, 0x22: 2, 0x81: 1, 0x8d: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0xa3: 2 };

export class Ssd1306 implements I2cDevice {
  width = 128; height = 64;
  ram = new Uint8Array(1024);
  on = false; invert = false; contrast = 0x7f; allOn = false;
  /** 画面变了就调用（同一批数据写完才通知一次） */
  onFrame: (s: Ssd1306) => void = () => {};
  private control: number | null = null;        // 这次传输的控制字节
  private pending: number[] = [];               // 正在收的命令和它的参数
  private need = 0;
  private mode = 2;                             // 0 水平寻址，1 垂直，2 页寻址（上电默认）
  private col = 0; private page = 0; private colStart = 0; private colEnd = 127; private pageStart = 0; private pageEnd = 7;
  private dirty = false;

  start() { this.control = null; }
  write(b: number) {
    if (this.control === null) { this.control = b; return true; }
    if (this.control & 0x40) this.data(b); else this.command(b);
    if (this.control & 0x80) this.control = null;                 // Co = 1：下一个字节又是控制字节
    return true;
  }
  read() { return this.on ? 0x00 : 0x40; }                         // 状态：bit6 = 显示关着
  stop() { if (this.dirty) { this.dirty = false; this.onFrame(this); } }

  private command(b: number) {
    if (this.need) { this.pending.push(b); if (--this.need === 0) this.apply(this.pending); return; }
    if (ARGS[b]) { this.pending = [b]; this.need = ARGS[b]; return; }
    this.apply([b]);
  }
  private apply([c, a = 0, b = 0]: number[]) {
    if (c === 0xae || c === 0xaf) { this.on = c === 0xaf; this.dirty = true; }
    else if (c === 0xa6 || c === 0xa7) { this.invert = c === 0xa7; this.dirty = true; }
    else if (c === 0xa4 || c === 0xa5) { this.allOn = c === 0xa5; this.dirty = true; }
    else if (c === 0x81) { this.contrast = a; this.dirty = true; }
    else if (c === 0x20) this.mode = a & 3;
    else if (c === 0x21) { this.colStart = a & 127; this.colEnd = b & 127; this.col = this.colStart; }
    else if (c === 0x22) { this.pageStart = a & 7; this.pageEnd = b & 7; this.page = this.pageStart; }
    else if (c >= 0xb0 && c <= 0xb7) this.page = c & 7;
    else if (c <= 0x0f) this.col = (this.col & 0xf0) | c;
    else if (c >= 0x10 && c <= 0x1f) this.col = (this.col & 0x0f) | ((c & 0x0f) << 4);
    // 其余（时钟分频、复用率、偏移、充电泵、扫描方向、滚动……）只影响真屏的电气和排列，这里不需要
  }
  private data(b: number) {
    this.ram[this.page * 128 + this.col] = b; this.dirty = true;
    if (this.mode === 2) { this.col = this.col >= 127 ? 0 : this.col + 1; return; }                // 页寻址：只在这一页里往右走
    if (this.mode === 0) { if (this.col < this.colEnd) this.col++; else { this.col = this.colStart; this.page = this.page < this.pageEnd ? this.page + 1 : this.pageStart; } }
    else { if (this.page < this.pageEnd) this.page++; else { this.page = this.pageStart; this.col = this.col < this.colEnd ? this.col + 1 : this.colStart; } }
  }
  /** 第 (x, y) 个点亮不亮（已经算上开关和反色） */
  pixel(x: number, y: number): boolean { if (!this.on) return false; if (this.allOn) return true; return (((this.ram[(y >> 3) * 128 + x] >> (y & 7)) & 1) === 1) !== this.invert; }
  /** 亮着的点数 */
  lit(): number { if (!this.on) return 0; let n = 0; for (const b of this.ram) { let v = b; while (v) { n += v & 1; v >>= 1; } } return this.invert ? 8192 - n : n; }
}
