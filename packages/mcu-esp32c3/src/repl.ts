// 通过串口 0 跟板子上的 MicroPython 说话（和 mpremote 用的是同一套「原始 REPL」协议）：
// Ctrl-A 进原始模式 → 发代码 → Ctrl-D 执行 → 板子回 "OK" + 标准输出 + \x04 + 错误输出 + \x04。
import type { Esp32C3 } from './soc.ts';

export class Repl {
  soc: Esp32C3;
  /** 串口 0 收到的全部文字（调试用） */
  log = '';
  private buf = '';
  private pending: number[] = [];
  private raw = false;

  constructor(soc: Esp32C3) {
    this.soc = soc;
    const prev = soc.onUart;
    const utf8 = new TextDecoder('utf-8');
    soc.onUart = (b, port) => { prev(b, port); if (port === 'uart0') { const c = utf8.decode(Uint8Array.of(b), { stream: true }); this.buf += c; this.log += c; } };
  }
  /** 往前跑，直到串口输出里出现 text，或者仿真时间过了 timeout 秒。输入按真实串口的节奏一小段一小段喂。 */
  private until(text: string, timeout: number): boolean {
    const end = this.soc.time + timeout;
    while (!this.buf.includes(text)) {
      if (this.soc.time >= end) return false;
      // 115200 波特率大约每毫秒 11 个字节；发得比这快，板子那头的接收缓冲会溢出丢字符
      if (this.pending.length && this.soc.rxFree('uart0') >= 16) this.soc.send(Uint8Array.from(this.pending.splice(0, 5)));
      this.soc.run(0.0005);
    }
    return true;
  }
  private type(s: string) { this.pending.push(...new TextEncoder().encode(s)); }
  /** 等启动完成（出现提示符） */
  boot(timeout = 3): boolean { return this.until('>>> ', timeout); }
  /** 让板子开始跑一段代码，不等它结束（课程里的程序通常是死循环）。之后它打印的东西从 take() 取。 */
  start(code: string) {
    if (!this.raw) { this.buf = ''; this.type('\r\x03\x03\r\x01'); if (!this.until('raw REPL; CTRL-B to exit\r\n>', 3)) throw new Error('进不了原始 REPL：' + JSON.stringify(this.buf.slice(-200))); this.raw = true; }
    this.buf = ''; this.type(code + '\x04');
    if (!this.until('OK', 5)) throw new Error('板子没有确认收到代码：' + JSON.stringify(this.buf.slice(-200)));
    this.buf = this.buf.slice(this.buf.indexOf('OK') + 2);
  }
  /** 取走上次以来串口新出来的文字（\x04 是原始 REPL 的分隔符：第一个之后是报错信息） */
  take(): string { const s = this.buf; this.buf = ''; return s; }
  /** 执行一段代码，返回它打印的内容和报错。timeout 是仿真时间（秒）。 */
  exec(code: string, timeout = 10): { out: string; err: string; ok: boolean } {
    if (!this.raw) { this.buf = ''; this.type('\r\x03\x03\r\x01'); if (!this.until('raw REPL; CTRL-B to exit\r\n>', 3)) throw new Error('进不了原始 REPL：' + JSON.stringify(this.buf.slice(-200))); this.raw = true; }
    this.buf = ''; this.type(code + '\x04');
    if (!this.until('OK', 5)) throw new Error('板子没有确认收到代码：' + JSON.stringify(this.buf.slice(-200)));
    this.buf = this.buf.slice(this.buf.indexOf('OK') + 2);
    const done = () => (this.buf.match(/\x04/g) ?? []).length >= 2, end = this.soc.time + timeout;
    while (!done()) { if (this.soc.time >= end) return { out: this.buf, err: '超时', ok: false }; this.soc.run(0.0005); }
    const [out, err] = this.buf.split('\x04');
    this.until('>', 1); this.buf = '';
    return { out: out.replace(/\r\n/g, '\n'), err: err.replace(/\r\n/g, '\n'), ok: err.trim() === '' };
  }
}
