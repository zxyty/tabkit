// 靠精确时间和板子说话的三个器件：舵机（量脉冲有多宽）、HC-SR04 超声波测距（回一个和距离成正比的脉冲）、DHT11 温湿度（用高电平的长短表示 0 和 1）。
// 它们不关心板子是什么，只要求宿主提供：现在的时间（秒，精确到一个时钟周期）、过一会儿做一件事、把某只输入脚拉高拉低。

export interface TimedHost {
  /** 现在的时间（秒） */
  now(): number;
  /** 过 seconds 秒以后做这件事 */
  after(seconds: number, fn: () => void): void;
}

/** 舵机（SG90 这一类）：每 20 毫秒来一个脉冲，脉冲宽 0.5–2.4 毫秒对应 0–180 度。摇臂朝目标角度转，转得有快慢 */
export class Servo {
  angle = 90; target: number | null = null;
  /** 最近一个有效脉冲的宽度（微秒）和时刻 */
  lastUs = 0; lastAt = -1;
  /** 脉冲宽度（微秒）对应 0° 和 180°；转速（度每秒） */
  minUs = 544; maxUs = 2400; speed = 600;
  /** 摇臂上带着多大的力矩（公斤·厘米），和它带得动的上限。带得越重转得越慢，到了上限就转不动 */
  load = 0; stall = 1.8; stuck = false;
  private riseAt = -1;
  private host: TimedHost;
  constructor(host: TimedHost) { this.host = host; }
  /** 信号线上的电平变了 */
  edge(level: 0 | 1, powered: boolean) {
    if (level) { this.riseAt = this.host.now(); return; }
    if (this.riseAt < 0) return; const us = (this.host.now() - this.riseAt) * 1e6; this.riseAt = -1;
    if (!powered || us < 300 || us > 2800) return;                                    // 不像舵机脉冲的不理
    this.lastUs = us; this.lastAt = this.host.now(); this.target = Math.max(0, Math.min(180, (us - this.minUs) / (this.maxUs - this.minUs) * 180));
  }
  /** 往前走 dt 秒。返回这一步里是不是在转 */
  tick(dt: number, powered: boolean): boolean {
    if (!powered || this.target == null || this.host.now() - this.lastAt > 0.06) return false;     // 没电，或者脉冲停了（detach）：不出力，停在原地
    const d = this.target - this.angle; if (Math.abs(d) < 0.01) { this.stuck = false; return false; }
    const k = Math.max(0, Math.min(1, this.load / this.stall)); this.stuck = k >= 1;
    this.angle += Math.sign(d) * Math.min(Math.abs(d), this.speed * (1 - k) * dt); return true;      // 转不动的时候它也在使劲（照样算「在转」，电流最大）
  }
}

/** HC-SR04：TRIG 上来一个 10 微秒以上的高脉冲，它发一串超声波，然后把 ECHO 拉高，高多久 = 声音来回一趟的时间（每厘米约 58 微秒） */
export class HcSr04 {
  /** 前面的障碍物有多远（厘米）。量程 2–400，超出就等到超时 */
  distance = 20;
  onPing: (cm: number, echoUs: number) => void = () => {};
  private riseAt = -1; private busy = false;
  private host: TimedHost; private echo: (high: boolean) => void;
  constructor(host: TimedHost, echo: (high: boolean) => void) { this.host = host; this.echo = echo; }
  trig(level: 0 | 1, powered: boolean) {
    if (level) { this.riseAt = this.host.now(); return; }
    if (this.riseAt < 0) return; const us = (this.host.now() - this.riseAt) * 1e6; this.riseAt = -1;
    if (!powered || this.busy || us < 10) return;
    const inRange = this.distance >= 2 && this.distance <= 400, echoUs = inRange ? this.distance * 2 / 0.0343 : 38000;     // 声速 343 米每秒；量不到时 ECHO 高 38 毫秒
    this.busy = true; this.onPing(this.distance, echoUs);
    this.host.after(460e-6, () => { this.echo(true); this.host.after(echoUs * 1e-6, () => { this.echo(false); this.busy = false; }); });   // 发完 8 个周期的 40kHz 超声波约 0.2 毫秒，再过一小会儿 ECHO 才上来
  }
}

/** DHT11（奥松产品手册）：板子把数据线拉低 18 毫秒以上再松开，它回 40 位数据（湿度整数、湿度小数、温度整数、温度小数、校验和）。每一位先低 50 微秒，再高 26–28 微秒是 0、高 70 微秒是 1 */
export class Dht11 {
  temp = 25; humidity = 50;
  onRead: (temp: number, humidity: number) => void = () => {};
  /** 正在往线上发数据（这段时间线归它管） */
  talking = false;
  private lowAt = -1; private measuredAt = -10; private stored: [number, number] | null = null;
  private host: TimedHost; private drive: (high: boolean) => void;
  constructor(host: TimedHost, drive: (high: boolean) => void) { this.host = host; this.drive = drive; }
  /** 数据线上的电平变了（板子拉低是 0，松开是 1） */
  line(level: 0 | 1, powered: boolean) {
    if (this.talking) return;
    if (!level) { this.lowAt = this.host.now(); return; }
    if (this.lowAt < 0) return; const ms = (this.host.now() - this.lowAt) * 1000; this.lowAt = -1;
    if (!powered || ms < 17) return;                                                   // 起始信号不够长：不理（真的 DHT11 也这样）
    // 产品手册：给出去的是上一次测量的结果，给完才开始下一次测量；两次测量至少隔 2 秒。上电时已经测过一次
    const now = this.host.now(); this.stored ??= [this.temp, this.humidity];
    const [t, h] = this.stored, hi = Math.max(0, Math.min(99, Math.floor(h))), ti = Math.max(0, Math.min(60, Math.floor(t)));
    if (now - this.measuredAt >= 2) { this.stored = [this.temp, this.humidity]; this.measuredAt = now; }
    const bytes = [hi, 0, ti, 0, 0];                                   // 小数部分恒为 0
    bytes[4] = (bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 0xff;
    this.onRead(t, h); this.talking = true;
    let at = 30e-6; const step = (level: boolean, us: number) => { const when = at; this.host.after(when, () => this.drive(level)); at += us * 1e-6; };
    step(false, 80); step(true, 80);
    for (const b of bytes) for (let k = 7; k >= 0; k--) { step(false, 50); step(true, (b >> k) & 1 ? 70 : 27); }
    step(false, 50); this.host.after(at, () => { this.drive(true); this.talking = false; });
  }
}
