// 一次仿真：一块开发板（真固件）+ 电路求解器，按同一个仿真时钟一步步往前走。
// 每一步：芯片跑到 t+dt → 引脚输出写进电路 → 求解 → 电路里的电压回到引脚输入和 ADC → 累积损伤 → 记录事件。
// 记录下来的事件（引脚翻转、读数变化、按键、串口输出、损坏）就是时间轴、证据链和录像回放的数据。
import { Circuit, type Pin, type Resistor, type DamageEvent, type Solution } from '../../circuit/src/index.ts';
import { buildNetlist, ohmsNow, attrsOf, SWITCH_ON, SWITCH_OFF, type Diagram, type PartDef, type Netlist } from '../../board/src/index.ts';
import { Uno } from '../../mcu-avr/src/index.ts';
import { Esp32C3 } from '../../mcu-esp32c3/src/soc.ts';
import { Repl } from '../../mcu-esp32c3/src/repl.ts';
import { Ssd1306 } from '../../devices/src/ssd1306.ts';
import { Aht20 } from '../../devices/src/aht20.ts';
import { WifiAp } from '../../devices/src/wifi-ap.ts';
import { Garden, type GardenConfig } from '../../devices/src/garden.ts';
import { Car, type CarConfig } from '../../devices/src/car.ts';
import { Servo, HcSr04, Dht11 } from '../../devices/src/timed.ts';

export type SimEvent =
  | { t: number; kind: 'pin'; id: string; mode: 'out' | 'in'; level: 0 | 1; pull?: 'up' | 'down' | null; pwm?: { duty: number; freq: number } }
  | { t: number; kind: 'reading'; i: Record<string, number>; v: Record<string, number>; /** 电机这一刻的转速（弧度每秒） */ w?: Record<string, number> }
  | { t: number; kind: 'damage'; id: string; becomes: string; text: string; value: number; limit: number; over: string }
  | { t: number; kind: 'press'; id: string; pressed: boolean }
  /** 按了开发板的复位键 */
  | { t: number; kind: 'reset'; id: string }
  /** 开发板断电 / 重新上电（拔掉、插上 USB 线） */
  | { t: number; kind: 'power'; id: string; on: boolean }
  /** 按键触点弹跳：按下 / 松开后的几毫秒里又断开、接通了 flips 次 */
  | { t: number; kind: 'bounce'; id: string; pressed: boolean; flips: number; ms: number }
  /** 板子自己加上电源脚往外供的一共多少电流：over = 超过了 USB 能给的上限（实物上板子会重启或者 USB 口断电） */
  | { t: number; kind: 'supply'; id: string; over: boolean; amps: number; limit: number }
  | { t: number; kind: 'input'; id: string; level: 0 | 1; floating: boolean; volts: number }
  | { t: number; kind: 'floating'; id: string; floating: boolean }
  | { t: number; kind: 'serial'; text: string; error?: boolean }
  /** 三极管集电极对发射极出现过的新高（包括开关那几微秒里的反冲电压；只在电路里有电感时记） */
  | { t: number; kind: 'peak'; id: string; volts: number }
  /** 舵机的摇臂转到了多少度（us 是它收到的脉冲宽度，微秒） */
  | { t: number; kind: 'servo'; id: string; angle: number; us: number }
  /** 超声波模块测了一次：前面的东西有多远，回波脉冲多宽 */
  | { t: number; kind: 'ping'; id: string; cm: number; us: number }
  /** DHT11 被读了一次：它给出去的数 */
  | { t: number; kind: 'dht'; id: string; temp: number; humidity: number }
  /** 花盆现在的样子：探头那层的湿度、表面还没渗下去的水、水泵开着没、探头在不在土里 */
  /** 小车这一刻在场地的哪里、朝哪边、车头前面还有多远、是不是顶在墙上 */
  | { t: number; kind: 'car'; x: number; y: number; deg: number; front: number; hit: boolean; path: number }
  | { t: number; kind: 'garden'; moisture: number; surface: number; pumping: boolean; probe: boolean; pumped: number }
  /** 人往串口里打的字 */
  | { t: number; kind: 'serial-in'; text: string }
  /** 板子在 I2C 上寻址：ok = 有器件应答；没应答时 why 说明接线上的原因 */
  | { t: number; kind: 'i2c'; addr: number; ok: boolean; part?: string; why?: string }
  /** 一个元件的属性在通电中途变了（旋钮拧到哪、光照多强、有没有人经过……） */
  | { t: number; kind: 'attr'; id: string; attr: string; value: any }
  /** 一个负载「动没动」变了（蜂鸣器响 / 不响） */
  | { t: number; kind: 'state'; id: string; on: boolean }
  /** 传感器周围的环境变了（温度、湿度） */
  | { t: number; kind: 'env'; id: string; temp: number; humidity: number }
  /** 传感器做了一次测量：这一刻读走的值 */
  | { t: number; kind: 'measure'; id: string; temp: number; humidity: number }
  /** 空中的一次对话：板子和热点之间收发了什么（dir 是从热点这边看的：rx = 板子发来，tx = 热点发出） */
  | { t: number; kind: 'wifi'; id: string; dir: 'rx' | 'tx' | 'note'; what: string; code?: string; ssid?: string; body?: string }
  /** 屏幕画面变了：ram 是 SSD1306 的 1024 字节显存 */
  | { t: number; kind: 'screen'; id: string; on: boolean; invert: boolean; lit: number; ram: Uint8Array };

export type Firmware =
  | { hex: string; source?: string; file?: string }
  /** ESP32-C3：芯片 ROM、闪存镜像（官方 MicroPython），code 是要跑的 MicroPython 程序 */
  | { rom: Uint8Array; flash: Uint8Array; code: string; source?: string; file?: string;
      /** 除了主程序之外要先放到板子文件系统里的文件（驱动库） */
      files?: Record<string, string> };

const DRIVE_OHMS = [132, 66, 33, 16.5];       // IO_MUX 的驱动档 0–3（约 5 / 10 / 20 / 40mA）对应的输出内阻，按数据手册 40mA 档 VOH ≥ 2.64V 推算

export class Sim {
  t = 0;
  dt = 0.001;
  diagram: Diagram;
  defs: Record<string, PartDef>;
  net: Netlist;
  circuit: Circuit;
  board: Uno | null = null;
  esp: { soc: Esp32C3; repl: Repl; t0: number; pinOf: Map<number, Pin>; used: Set<number>; bus: Set<number>; inputs: Map<string, { level: 0 | 1; floating: boolean; until: number }>; thresholds: { vih: number; vil: number } } | null = null;
  boardId: string | null = null;
  /** Uno 上程序碰过的引脚（没碰过的保持高阻，不算「悬空的输入」） */
  private unoUsed = new Set<string>(); private unoDuty = new Map<string, { v: number | undefined; n: number }>(); private unoIn = new Map<string, { level: 0 | 1; floating: boolean; until: number }>();
  /** 能感受环境的器件（现在只有温湿度传感器） */
  sensors = new Map<string, Aht20>();
  /** 空中的热点（接线图里的路由器元件） */
  aps: Array<{ id: string; ap: WifiAp }> = [];
  events: SimEvent[] = [];
  /** 板子启动花了多少仿真时间（不算在情景时间里） */
  bootSeconds = 0;
  private lastReading = ''; private spinning: Record<string, boolean> = {}; private peakSeen: Record<string, number> = {};
  private floating: Set<string> | null = null;
  private serialLine = ''; private serialErr = false;
  private seed = 0x9e3779b9;
  /** 实物才有的脾气，默认都关着（老课程照旧）：bounce 按键触点弹跳；noise 模拟输入的读数在跳；supply 板子电源脚的总电流有上限 */
  real: { bounce?: boolean; noise?: boolean; supply?: boolean } = {};
  private later: Array<{ t: number; fn: () => void }> = [];
  private supplyOver = 0; private supplyPeak = 0; private supplyTold = false;

  constructor({ diagram, defs, firmware }: { diagram: Diagram; defs: Record<string, PartDef>; firmware?: Firmware }) {
    this.diagram = diagram; this.defs = defs;
    this.net = buildNetlist(diagram, defs);
    this.circuit = new Circuit(this.net.comps);
    const b = diagram.parts.find((p) => defs[p.type]?.mcu);
    if (!b || !firmware) return;
    this.boardId = b.id;
    const pinComp = (id: string) => this.circuit.comps.find((x) => x.id === id) as Pin | undefined;
    if ('hex' in firmware) {
      this.board = new Uno(firmware.hex);
      const uno = this.board;
      // 输出 PWM 的脚每毫秒翻转好几次：不逐次记，只在占空比变了的时候记一条（见 step 里的 unoPwm）
      const apply = (pin: string, mode: 'out' | 'in', level: 0 | 1, pullup = false) => { const c = pinComp(`${b.id}:${pin}`); if (!c) return; const pull = mode === 'in' && pullup ? 'up' : null; this.unoUsed.add(pin); c.mode = mode; c.level = level; c.pull = pull; if (mode === 'in') { c.duty = undefined; if (this.devicePins.has(pin)) { if (!this.timed.some((e) => e.dht?.talking)) uno.setInput(pin, this.devicePins.get(pin)!); } else if (!this.unoIn.has(pin)) uno.setInput(pin, pullup); } this.circuit.touch(); this.floating = null; const quiet = this.hurry(pin); if ((c.duty == null || mode === 'in') && !quiet) this.events.push({ t: this.t, kind: 'pin', id: c.id, mode, level, pull }); };
      for (const p of Object.values(uno.pins)) if (p.mode === 'out') apply(p.pin, p.mode, p.level);
      uno.onPin = (p) => apply(p.pin, p.mode, p.level, p.pullup);
      // 上电默认就是输入的脚（程序里写 pinMode(x, INPUT) 等于没改，不会触发 onPin）：程序第一次读这个端口时，把接了东西、还是输入的脚也纳入采样。D0、D1 是串口，不算
      uno.onRead = (pins) => { for (const pin of pins) { if (pin === 'D0' || pin === 'D1' || this.unoUsed.has(pin) || this.devicePins.has(pin)) continue; const c = pinComp(`${b.id}:${pin}`), st = uno.pins[pin]; if (!c || !st || st.mode !== 'in' || (this.net.nets[c.node] ?? []).length < 2) continue; apply(pin, 'in', 0, st.pullup);
        if (!c.pull && this.circuit.floatingNodes().has(c.node)) continue;                         // 悬空的：留给每毫秒的采样去随机跳
        const v = this.circuit.solve().v[c.node] ?? 0, level: 0 | 1 = c.pull ? (v <= 1.5 ? 0 : 1) : v >= 3 ? 1 : 0; uno.setInput(pin, !!level); this.unoIn.set(pin, { level, floating: false, until: 0 }); this.events.push({ t: this.t, kind: 'input', id: c.id, level, floating: false, volts: +v.toFixed(3) }); } };      // 这第一次读就要读到线上真实的电平
      this.setupTimed(b.id, uno);
      // Uno 的 I2C 固定在 A4（SDA）和 A5（SCL）上
      const node = (pin: string) => pinComp(`${b.id}:${pin}`)?.node ?? null;
      this.setupI2c({ now: () => uno.time, bus: () => ({ ns: node('A5'), nd: node('A4'), scl: 'A5', sda: 'A4' }), vih: 3, attach: (find) => { uno.i2cDevice = find; } });
    } else {
      // 上电，等 MicroPython 起来，再像 mpremote 那样把程序交给它跑；情景时间从程序开始跑的那一刻算起
      const soc = new Esp32C3({ rom: firmware.rom, flash: firmware.flash }), repl = new Repl(soc);
      if (!repl.boot(3)) throw new Error('开发板没有启动到 MicroPython 提示符：' + repl.log.slice(-200));
      const pinOf = new Map<number, Pin>();
      for (const c of this.circuit.comps) { const o = this.net.owner[c.id]; if (c.kind === 'pin' && o?.part === b.id && o.gpio != null) pinOf.set(o.gpio, c); }
      this.esp = { soc, repl, t0: 0, pinOf, used: new Set(), bus: new Set(), inputs: new Map(), thresholds: defs[b.type].gpio.thresholds ?? { vih: 2.475, vil: 0.825 } };
      soc.onPin = (p) => {
        const c = pinOf.get(p.gpio); if (!c) return;
        if (!p.output && p.pullup && c.pull !== 'up' && !this.esp!.inputs.has(c.id)) soc.setInput(p.gpio, 1);      // 刚设成带上拉的输入：电路求解之前先当它是高，免得程序头几毫秒读到一个假的低电平
        this.esp!.used.add(p.gpio);                      // 程序配置过的引脚才参与电路；没碰过的脚保持高阻，不算「悬空的输入」
        const mode = p.output ? 'out' : 'in', pull = p.output ? null : p.pullup ? 'up' : p.pulldown ? 'down' : null, rout = DRIVE_OHMS[p.drive] ?? 33;
        if (p.i2c) this.esp!.bus.add(p.gpio); else this.esp!.bus.delete(p.gpio);
        const duty = p.output && p.pwm && p.pwm.freq > 0 ? p.pwm.duty : undefined;      // PWM 的频率远高于仿真步长：电路按占空比算平均值
        if (c.mode === mode && c.level === p.level && (c.pull ?? null) === pull && c.rout === rout && c.duty === duty) return;
        c.mode = mode; c.level = p.level; c.pull = pull; c.rout = rout; c.duty = duty; c.freq = duty != null ? p.pwm!.freq : undefined; this.touch();
        this.events.push({ t: this.t, kind: 'pin', id: c.id, mode, level: p.level, pull, pwm: duty != null ? p.pwm : undefined });
      };
      // 驱动库这类文件：像 mpremote cp 那样经串口写进板子的文件系统
      for (const [name, content] of Object.entries(firmware.files ?? {})) {
        for (let k = 0; k < content.length || k === 0; k += 384) { const r = repl.exec(`f = open(${JSON.stringify(name)}, ${k ? '"a"' : '"w"'})\nf.write(${JSON.stringify(content.slice(k, k + 384))})\nf.close()`, 5); if (!r.ok) throw new Error(`往板子上写 ${name} 失败：${r.err}`); }
      }
      const gnet = (gpio: number | null) => (gpio == null ? null : pinOf.get(gpio)?.node ?? null), gname = (gpio: number | null) => (gpio == null ? '?' : `GPIO${gpio}`);
      this.setupI2c({ now: () => soc.time, bus: () => { const { scl, sda } = soc.i2cPins(); return { ns: gnet(scl), nd: gnet(sda), scl: gname(scl), sda: gname(sda) }; }, vih: this.esp.thresholds.vih, attach: (find) => { soc.i2cDevice = find; } });
      // Wi-Fi：板子发的每一帧交给各台热点，热点发的帧放进板子的接收缓冲区
      for (const p of diagram.parts) {
        const d = defs[p.type]; if (d?.model?.kind !== 'wifi-ap') continue;
        const ap = new WifiAp({ ssid: String(p.attrs?.ssid ?? d.attrs?.ssid?.default ?? 'Tabkit-Lab'), channel: +(p.attrs?.channel ?? d.attrs?.channel?.default ?? 6), password: String(p.attrs?.password ?? d.attrs?.password?.default ?? '') });
        ap.pages = { ...(d.attrs?.pages?.default ?? {}), ...(p.attrs?.pages ?? {}) };
        ap.inbox = [...(p.attrs?.inbox ?? d.attrs?.inbox?.default ?? [])];
        ap.send = (f) => { soc.wifiRx(f, { channel: ap.channel }); };
        ap.onEvent = (e) => { if (this.events.length < 60000) this.events.push({ t: this.t, kind: 'wifi', id: p.id, dir: e.dir, what: e.what, code: e.code, ssid: e.ssid, body: e.body }); };
        this.aps.push({ id: p.id, ap });
      }
      if (this.aps.length) soc.onWifiTx = (f) => { for (const a of this.aps) a.ap.receive(f); };
      repl.start(firmware.code);
      this.esp.t0 = soc.time; this.bootSeconds = soc.time;
    }
  }

  /** I2C：板子寻址时，按现在的接线和供电决定哪个器件能应答。接错了的器件「不在总线上」，并记下原因。 */
  private setupI2c(host: { now: () => number; /** 程序现在把哪两个节点当时钟和数据，以及它们叫什么 */ bus: () => { ns: string | null; nd: string | null; scl: string; sda: string }; vih: number; attach: (find: (addr: number) => Ssd1306 | Aht20 | null) => void }) {
    const devices = this.diagram.parts.filter((p) => this.defs[p.type]?.model?.kind === 'i2c').map((p) => {
      const def = this.defs[p.type], m = def.model;
      let dev: Ssd1306 | Aht20;
      if (m.device === 'aht20') {
        const a = (dev = new Aht20());
        a.temp = +(p.attrs?.temp ?? def.attrs?.temp?.default ?? 24); a.humidity = +(p.attrs?.humidity ?? def.attrs?.humidity?.default ?? 55);
        a.now = host.now;
        a.onMeasure = (temp, humidity) => { this.events.push({ t: this.t, kind: 'measure', id: p.id, temp, humidity }); };
        this.sensors.set(p.id, a); this.events.push({ t: 0, kind: 'env', id: p.id, temp: a.temp, humidity: a.humidity });
      } else {
        const o = (dev = new Ssd1306());
        // 一屏画面可能分很多小段送过来（Uno 的 Wire 一次最多送 32 个字节）：20 毫秒内接着来的算同一次刷新，只留最后的样子
        let last: any = null, count = 0;
        o.onFrame = (d) => { const now = { t: this.t, kind: 'screen' as const, id: p.id, on: d.on, invert: d.invert, lit: d.lit(), ram: d.ram.slice() }; if (last && this.t - last.t <= 0.02) Object.assign(last, now); else if (count++ < 400) this.events.push((last = now)); };
      }
      return { part: p, m, dev, net: (k: string) => this.net.netOf(`${p.id}:${m.pins[k]}`) };
    });
    const short = (d: (typeof devices)[number]) => this.defs[d.part.type].short?.['zh-CN'] ?? '器件';
    const why = (d: (typeof devices)[number]): string | null => {
      const { ns, nd, scl, sda } = host.bus(), s = this.circuit.solve(), label = this.defs[d.part.type].name['zh-CN'];
      const vcc = (s.v[d.net('vcc')] ?? 0) - (s.v[d.net('gnd')] ?? 0);
      if (d.net('gnd') !== '0') return `${label}的 GND 没接到地`;
      if (vcc < d.m.supply.min) return `${label}没有电：VCC 上只有 ${vcc.toFixed(2)}V，至少要 ${d.m.supply.min}V`;
      if (d.net('scl') === nd && d.net('sda') === ns) return `两根线接反了：程序把 ${scl} 当时钟（SCL）、${sda} 当数据（SDA），可${short(d)}的 SCL 接在 ${sda} 上、SDA 接在 ${scl} 上`;
      if (d.net('scl') !== ns) return `${label}的 SCL 没接到程序用的时钟脚 ${scl}`;
      if (d.net('sda') !== nd) return `${label}的 SDA 没接到程序用的数据脚 ${sda}`;
      const th = host.vih; if ((s.v[ns!] ?? 0) < th || (s.v[nd!] ?? 0) < th) return `总线空闲时拉不到高电平（SCL ${(s.v[ns!] ?? 0).toFixed(2)}V，SDA ${(s.v[nd!] ?? 0).toFixed(2)}V）：缺上拉，或者被什么拉低了`;
      return null;
    };
    let lastWhy = '';

    host.attach((addr) => {
      const here = devices.filter((d) => d.m.addr === addr), ok = here.find((d) => why(d) === null);
      if (ok) { this.events.push({ t: this.t, kind: 'i2c', addr, ok: true, part: ok.part.id }); return ok.dev; }
      // 没人应答。扫描总线时会把每个地址都问一遍，只记和我们的器件有关的（或者程序直接找某个器件却找不到的）
      const reason = here.length ? why(here[0])! : devices.length ? why(devices[0]) ?? undefined : undefined;
      if (here.length && reason !== lastWhy) { lastWhy = reason ?? ''; this.events.push({ t: this.t, kind: 'i2c', addr, ok: false, part: (here[0] ?? devices[0])?.part.id, why: reason }); }
      return null;
    });
  }
  /** 靠精确时间工作的器件（现在只接在 Uno 上）：舵机、超声波、DHT11。信号线接在板子的哪只脚上，就听那只脚 */
  private timed: Array<{ id: string; m: any; servo?: Servo; sonar?: HcSr04; dht?: Dht11; moving?: boolean; shown?: number; ohms?: number }> = [];
  private devicePins = new Map<string, boolean>();   // 脚 → 没人说话时线上是高还是低           // 由器件直接驱动的输入脚（回波、数据线）：不再按电路里的电压去读
  private setupTimed(boardId: string, uno: Uno) {
    const host = { now: () => uno.time, after: (s: number, fn: () => void) => uno.after(s, fn) };
    const pinOf = (net: string) => { const c = this.circuit.comps.find((x) => x.kind === 'pin' && x.id.startsWith(boardId + ':') && (x as Pin).node === net); return c ? c.id.split(':')[1] : null; };
    const listen = new Map<string, Array<(level: 0 | 1) => void>>(), on = (pin: string | null, fn: (level: 0 | 1) => void) => { if (pin) (listen.get(pin) ?? listen.set(pin, []).get(pin)!).push(fn); };
    for (const p of this.diagram.parts) {
      const def = this.defs[p.type], m = def?.model; if (m?.kind !== 'timed') continue;
      const net = (k: string) => this.net.netOf(`${p.id}:${m.pins[k]}`), at = attrsOf(def, p);
      const powered = () => { const s = this.circuit.solve(); return net('gnd') === '0' && (s.v[net('vcc')] ?? 0) >= m.supply.min; };
      const entry: (typeof this.timed)[number] = { id: p.id, m };
      if (m.device === 'servo') { const d = (entry.servo = new Servo(host)); d.load = +(at.load ?? 0); if (m.supply.stall_kgcm) d.stall = m.supply.stall_kgcm; on(pinOf(net('sig')), (lv) => d.edge(lv, powered())); }
      else if (m.device === 'hcsr04') {
        const echoPin = pinOf(net('echo')); if (echoPin) { this.devicePins.set(echoPin, false); uno.setInput(echoPin, false); }
        const d = (entry.sonar = new HcSr04(host, (high) => { if (echoPin) uno.setInput(echoPin, high); })); d.distance = +at.distance;
        d.onPing = (cm, us) => this.events.push({ t: this.t, kind: 'ping', id: p.id, cm, us: Math.round(us) });
        on(pinOf(net('trig')), (lv) => d.trig(lv, powered()));
      } else if (m.device === 'dht11') {
        const pin = pinOf(net('data')); if (pin) { this.devicePins.set(pin, true); uno.setInput(pin, true); }
        const d = (entry.dht = new Dht11(host, (high) => { if (pin) uno.setInput(pin, high); })); d.temp = +at.temp; d.humidity = +at.humidity;
        d.onRead = (temp, humidity) => this.events.push({ t: this.t, kind: 'dht', id: p.id, temp, humidity });
        on(pin, (lv) => d.line(lv, powered()));
      }
      this.timed.push(entry);
    }
    uno.onLine = (pin, level) => { for (const fn of listen.get(pin) ?? []) fn(level); this.fastPush(pin); };
  }
  /** 每一步：舵机朝目标角度转一点；转的时候耗电大 */
  private tickTimed() {
    for (const e of this.timed) if (e.servo) {
      const s = this.circuit.solve(), net = (k: string) => this.net.netOf(`${e.id}:${e.m.pins[k]}`), powered = net('gnd') === '0' && (s.v[net('vcc')] ?? 0) >= e.m.supply.min;
      const moving = e.servo.tick(this.dt, powered);
      // 耗电：空着转约 150mA；带着东西转，按负载在 150mA 和堵转电流之间；停着但要顶住负载，也按负载的比例耗电
      const sv = (s.v[net('vcc')] ?? 0) - (s.v[net('gnd')] ?? 0), k = Math.max(0, Math.min(1, e.servo.load / e.servo.stall)), stallA = e.m.supply.stall_amps ?? 0.7, freeA = Math.max(0.01, sv) / e.m.supply.moving_ohms;
      const amps = !powered ? 0 : moving ? freeA + (stallA - freeA) * k : e.servo.target != null && k > 0.02 ? stallA * k : 0, ohms = amps > 1e-4 ? Math.max(1, sv / amps) : e.m.supply.load_ohms;
      if (moving !== !!e.moving || Math.abs(ohms - (e.ohms ?? 0)) > ohms * 0.03) { e.moving = moving; e.ohms = ohms; const c = this.circuit.comps.find((x) => x.id === e.id) as Resistor | undefined; if (c) { c.ohms = ohms; this.touch(); } }
      const a = Math.round(e.servo.angle); if (a !== e.shown && e.servo.target != null) { e.shown = a; this.events.push({ t: this.t, kind: 'servo', id: e.id, angle: a, us: Math.round(e.servo.lastUs) }); }
    }
  }
  /** 小车（情景里写了 car 才有）：两只马达的转速决定车怎么走；车头到墙的距离交给超声波 */
  car: Car | null = null; private carShown = ''; private carAt = -1;
  setCar(c: CarConfig) { this.car = new Car(c); this.tickCar(true); }
  private tickCar(first = false) {
    const car = this.car!, c = car.c, w = this.circuit.omega;
    if (!first) car.step(this.dt, w[c.left] ?? 0, w[c.right] ?? 0);
    const front = car.front(), e = c.sonar ? this.timed.find((x) => x.id === c.sonar) : null; if (e?.sonar) e.sonar.distance = Math.max(0, Math.min(500, front));
    const key = [Math.round(car.x * 2), Math.round(car.y * 2), Math.round(car.deg), car.hit].join();
    if (key !== this.carShown && (this.t - this.carAt >= 0.02 || first)) { this.carShown = key; this.carAt = this.t; this.events.push({ t: this.t, kind: 'car', x: +car.x.toFixed(2), y: +car.y.toFixed(2), deg: +car.deg.toFixed(1), front: +front.toFixed(1), hit: car.hit, path: +car.path.toFixed(1) }); }
  }
  /** 花盆（情景里写了 garden 才有）：水泵动没动决定浇没浇水，湿度反过来改土壤传感器的输出 */
  garden: Garden | null = null; private gardenRig: { sensor?: string; pump?: string; applied: number; last: string; at: number } | null = null;
  setGarden(c: Partial<GardenConfig> & { sensor?: string; pump?: string }) {
    this.garden = new Garden(c); this.gardenRig = { sensor: c.sensor, pump: c.pump, applied: -999, last: '', at: -1 }; this.applyGarden(true); this.noteGarden(false);
  }
  private applyGarden(force = false) {
    const g = this.garden!, rig = this.gardenRig!, p = this.diagram.parts.find((x) => x.id === rig.sensor), def = p && this.defs[p.type]; if (!p || !def) return;
    const v = g.reading; if (!force && Math.abs(v - rig.applied) < 0.4) return;               // 变化够大才改电路里的阻值
    rig.applied = v; (p.attrs ??= {}).moisture = +v.toFixed(1);
    for (const [cid, ohms] of Object.entries(ohmsNow(p.id, def, attrsOf(def, p)))) { const c = this.circuit.comps.find((x) => x.id === cid) as Resistor | undefined; if (c) c.ohms = ohms; }
    this.touch();
  }
  private noteGarden(pumping: boolean) {
    const g = this.garden!, rig = this.gardenRig!, key = [Math.round(g.moisture * 2), Math.round(g.surface), pumping, g.probeIn].join();
    if (key === rig.last) return; rig.last = key; this.events.push({ t: this.t, kind: 'garden', moisture: +g.moisture.toFixed(1), surface: +g.surface.toFixed(1), pumping, probe: g.probeIn, pumped: +g.pumped.toFixed(3) });
  }
  private tickGarden() {
    const pumping = !!this.loads?.some((l) => l.id === this.gardenRig!.pump && l.on);
    this.garden!.step(this.dt, pumping); this.applyGarden(); this.noteGarden(pumping);
  }
  /** 情景里对花盆动手脚：太阳变大（dry）、探头被拔出来或插回去（probe） */
  pokeGarden(change: { dry?: number; probe?: 'in' | 'out'; moisture?: number }) { if (!this.garden) return; if (change.moisture != null) { this.garden.moisture = change.moisture; this.garden.surface = 0; } if (change.dry != null) this.garden.dry = change.dry; if (change.probe) this.garden.probeIn = change.probe === 'in'; this.applyGarden(true); this.noteGarden(false); }
  private touch() { this.circuit.touch(); this.floating = null; this.fast = null; }
  /** 快通路。开发板的脚 → 和它之间只隔着导线、合上的开关（不到 100Ω）的其它脚；连到电源或地上的那一组不算（那种情况每毫秒解一次电路就够了） */
  private fast: Map<string, string[]> | null = null;
  private fastPins(): Map<string, string[]> {
    if (this.fast) return this.fast;
    const out = (this.fast = new Map<string, string[]>()), id = this.boardId; if (!id) return out;
    const up = new Map<string, string>(), find = (n: string): string => { let r = n; while (up.has(r) && up.get(r) !== r) r = up.get(r)!; up.set(n, r); return r; };
    const strong = new Set<string>(['0']);
    for (const c of this.circuit.comps) {
      if (c.kind === 'resistor' && c.ohms <= 100 && this.circuit.state[c.id] !== 'open') { const a = find(c.a), b = find(c.b); if (a !== b) up.set(a, b); }
      else if (c.kind === 'vsource') { strong.add(c.a); strong.add(c.b); }
    }
    const roots = new Set([...strong].map(find)), groups = new Map<string, string[]>();
    for (const c of this.circuit.comps) if (c.kind === 'pin' && c.id.startsWith(id + ':')) { const r = find(c.node); if (!roots.has(r)) (groups.get(r) ?? groups.set(r, []).get(r)!).push(c.id.slice(id.length + 1)); }
    for (const g of groups.values()) if (g.length > 1) for (const p of g) out.set(p, g.filter((q) => q !== p));
    return out;
  }
  /** 这只输入脚如果正被板子自己的输出脚直接带着，现在该读到什么：有一只输出低就是低，否则有输出高就是高；没有输出脚带着它就返回 null */
  private fastLevel(pin: string): 0 | 1 | null {
    const others = this.fastPins().get(pin); if (!others) return null;
    let lv: 0 | 1 | null = null; for (const q of others) { const p = this.board!.pins[q]; if (p?.mode === 'out') { if (!p.level) return 0; lv = 1; } }
    return lv;
  }
  /** 一只脚在同一毫秒里变了 6 次以上，就算它在「飞快地扫描」：从这时起到它安静下来 5 毫秒为止，不再把每一下记进时间线（一秒几万条，没法看） */
  private rush = new Map<string, { k: number; n: number; until: number }>();
  private hurry(pin: string) { const k = Math.round(this.t / this.dt), r = this.rush.get(pin) ?? { k, n: 0, until: -1 }; if (r.k !== k) { r.k = k; r.n = 0; } r.n++; if (r.n > 6) r.until = this.t + 0.005; this.rush.set(pin, r); return this.t < r.until; }
  private rushing(pin: string) { return this.t < (this.rush.get(pin)?.until ?? -1); }
  private fastPush(pin: string) {
    const uno = this.board!; for (const q of this.fastPins().get(pin) ?? []) {
      if (uno.pins[q]?.mode !== 'in' || this.devicePins.has(q)) continue;
      let lv = this.fastLevel(q); if (lv == null && [q, ...this.fastPins().get(q)!].some((x) => uno.pins[x]?.mode === 'in' && uno.pins[x].pullup)) lv = 1;      // 没有输出脚带着了，这一组里有上拉：回到高
      if (lv == null) continue;
      uno.setInput(q, !!lv); const st = this.unoIn.get(q); if (st) st.level = lv;
    }
  }
  private rand() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 8) / 16777216; }
  solution(): Solution { return this.circuit.solve(); }
  /** 发光元件现在的亮度 0–1（由电流算，坏了就是 0） */
  light(id: string): number {
    const part = this.diagram.parts.find((p) => p.id === id.split('#')[0]), full = part && this.defs[part.type]?.model?.light?.full;
    if (!full || this.circuit.state[id] === 'open' || this.circuit.state[id] === 'short') return 0;
    return Math.max(0, Math.min(1, this.solution().i[id] / full));
  }
  /** 通电中途改一个元件的属性：旋钮、拨杆、光照、有没有人……阻值跟着变 */
  setAttr(id: string, attr: string, value: any) {
    const p = this.diagram.parts.find((x) => x.id === id), def = p && this.defs[p.type]; if (!p || !def) throw new Error(`没有元件 ${id}`);
    if (def.model?.device === 'aht20') { this.setEnv(id, { [attr]: +value }); return; }
    { const e = this.timed.find((x) => x.id === id); if (e?.servo && attr === 'load') e.servo.load = +value; if (e?.sonar && attr === 'distance') e.sonar.distance = +value; if (e?.dht && (attr === 'temp' || attr === 'humidity')) (e.dht as any)[attr] = +value; }
    (p.attrs ??= {})[attr] = value;
    for (const [cid, ohms] of Object.entries(ohmsNow(id, def, attrsOf(def, p)))) { const c = this.circuit.comps.find((x) => x.id === cid) as Resistor | undefined; if (c) c.ohms = ohms; }
    this.touch(); this.events.push({ t: this.t, kind: 'attr', id, attr, value });
  }
  /** 负载现在动没动：两端电压（正接）够不够它的启动电压 */
  private loads: Array<{ id: string; a: string; b: string; volts: number; on: boolean }> | null = null;
  private watchLoads(s: Solution) {
    this.loads ??= this.diagram.parts.filter((p) => this.defs[p.type]?.model?.kind === 'load' && this.defs[p.type].model.active).map((p) => { const def = this.defs[p.type], m = def.model, at = attrsOf(def, p), v = m.active.volts, volts = typeof v === 'string' && v[0] === '$' ? +def.variants[v.slice(1).split('.')[0]][at[v.slice(1).split('.')[0]]][v.split('.')[1]] : +v; return { id: p.id, a: this.net.netOf(`${p.id}:${m.a}`), b: this.net.netOf(`${p.id}:${m.b}`), volts, on: false }; });
    for (const l of this.loads) { const on = this.circuit.state[l.id] !== 'open' && (s.v[l.a] ?? 0) - (s.v[l.b] ?? 0) >= l.volts; if (on !== l.on) { l.on = on; this.events.push({ t: this.t, kind: 'state', id: l.id, on }); } }
  }
  /** 继电器：供电够、输入脚到了触发电平就吸合（线圈开始耗电，公共端从常闭换到常开）。用的是上一毫秒的电压，相当于吸合要一点时间 */
  private relays: Array<{ id: string; m: any; low: boolean; on: boolean; net: (k: string) => string }> | null = null;
  private watchRelays(s: Solution) {
    this.relays ??= this.diagram.parts.filter((p) => this.defs[p.type]?.model?.kind === 'relay').map((p) => { const def = this.defs[p.type], m = def.model; return { id: p.id, m, low: String(attrsOf(def, p).trigger ?? 'high') === 'low', on: false, net: (k: string) => this.net.netOf(`${p.id}:${m[k]}`) }; });
    for (const r of this.relays) {
      const v = (k: string) => s.v[r.net(k)] ?? 0, supply = v('vcc') - v('gnd'), vin = v('in') - v('gnd'), p = r.m.params;
      // 吸合和释放的门限不一样（已经吸合的，电压掉到释放电压以下才松开）
      const powered = supply >= (r.on ? p.release_volts : p.pickup_volts), asked = r.low ? vin <= p.in_low_volts && supply - vin >= 1 : vin >= p.in_high_volts, on = powered && asked;
      if (on === r.on) continue; r.on = on;
      const set = (id: string, ohms: number) => { const c = this.circuit.comps.find((x) => x.id === id) as Resistor | undefined; if (c) c.ohms = ohms; };
      set(r.id, on ? p.coil_ohms : p.idle_ohms); set(r.id + '#nc', on ? SWITCH_OFF : SWITCH_ON); set(r.id + '#no', on ? SWITCH_ON : SWITCH_OFF);
      this.touch(); this.events.push({ t: this.t, kind: 'state', id: r.id, on });
    }
  }
  /** 电机驱动（H 桥）：电源够了才工作。输入 A 高、B 低，输出 A 接电源、B 接地；反过来就反过来；都低或者都高，两个输出都接地（刹车）。
   *  输入脚上是 PWM 的话，输出也按同样的占空比开关（关的那一段两头都接地，电流在马达里续着）。用的是上一毫秒的电压 */
  private bridges: Array<{ id: string; m: any; net: (k: string) => string; ia: boolean; ib: boolean; key: string; draw: number; on: boolean }> | null = null;
  private watchBridges(s: Solution) {
    this.bridges ??= this.diagram.parts.filter((p) => this.defs[p.type]?.model?.kind === 'hbridge').map((p) => { const m = this.defs[p.type].model; return { id: p.id, m, net: (k: string) => this.net.netOf(`${p.id}:${m[k]}`), ia: false, ib: false, key: '', draw: 0, on: false }; });
    for (const r of this.bridges) {
      const v = (k: string) => (s.v[r.net(k)] ?? 0) - (s.v[r.net('gnd')] ?? 0), P = r.m.params, level = (k: string, was: boolean) => (v(k) >= P.in_high_volts ? true : v(k) <= P.in_low_volts ? false : was);
      // 输入脚上要是接着一只正在输出 PWM 的引脚，就用它的占空比；不然按电压判高低
      const pwm = (k: string) => this.circuit.comps.find((c) => c.kind === 'pin' && c.mode === 'out' && (c as Pin).duty != null && (c as Pin).node === r.net(k) && !c.id.startsWith(r.id + '#')) as Pin | undefined;
      const pa = pwm('ia'), pb = pwm('ib'); if (!pa) r.ia = level('ia', r.ia); if (!pb) r.ib = level('ib', r.ib);
      const da = pa ? pa.duty! : r.ia ? 1 : 0, db = pb ? pb.duty! : r.ib ? 1 : 0, vcc = v('vcc'), on = vcc >= P.min_volts;
      const outA = on ? da * (1 - db) : 0, outB = on ? db * (1 - da) : 0, freq = pa?.freq ?? pb?.freq, vq = Math.round(vcc * 20) / 20;
      const key = [on, outA.toFixed(3), outB.toFixed(3), vq].join();
      if (key !== r.key) {
        r.key = key;
        for (const [k, d] of [['#oa', outA], ['#ob', outB]] as const) { const c = this.circuit.comps.find((x) => x.id === r.id + k) as Pin | undefined; if (!c) continue; c.mode = on ? 'out' : 'in'; c.vhigh = vq; if (d > 0.001 && d < 0.999) { c.duty = d; c.freq = freq; c.level = 1; } else { c.duty = undefined; c.freq = undefined; c.level = d >= 0.999 ? 1 : 0; } }
        this.touch(); const active = outA > 0 || outB > 0; if (active !== r.on) { r.on = active; this.events.push({ t: this.t, kind: 'state', id: r.id, on: active }); }
      }
      // 输出给了多少电流，就从模块电源那里取多少（按占空比算平均）：改 VCC–GND 之间那只电阻
      const iout = Math.abs(s.i[r.id + '#oa'] ?? 0) * outA + Math.abs(s.i[r.id + '#ob'] ?? 0) * outB, draw = on ? iout : 0;
      if (Math.abs(draw - r.draw) > Math.max(0.002, r.draw * 0.04)) { r.draw = draw; const c = this.circuit.comps.find((x) => x.id === r.id) as Resistor | undefined; if (c) { c.ohms = draw > 1e-5 ? Math.max(0.2, Math.min(P.idle_ohms, vcc / draw)) : P.idle_ohms; this.touch(); } }
    }
  }
  /** 改传感器周围的环境（情景里安排的，或者学生自己拨的） */
  setEnv(id: string, env: { temp?: number; humidity?: number }) {
    const s = this.sensors.get(id); if (!s) throw new Error(`没有传感器 ${id}`);
    if (env.temp != null) s.temp = env.temp; if (env.humidity != null) s.humidity = env.humidity;
    this.events.push({ t: this.t, kind: 'env', id, temp: s.temp, humidity: s.humidity });
  }
  /** 拔掉 / 插上开发板的电（现在只有 Uno）：断电时芯片不跑，所有引脚松开，板上的 5V、3.3V 也没了，接在上面的东西跟着断电；
   *  重新上电时程序从头跑，内存里的变量清零，EEPROM 里的还在 */
  private boardOff = false; private railVolts = new Map<string, number>();
  powerBoard(on: boolean) {
    if (!this.board || !this.boardId || on === !this.boardOff) return;
    this.flushSerial(); this.board.reset(); this.unoDuty.clear(); this.unoIn.clear();
    for (const c of this.circuit.comps) if (c.kind === 'vsource' && c.id.startsWith(this.boardId + ':')) { if (!on) { this.railVolts.set(c.id, (c as any).volts); (c as any).volts = 0; } else (c as any).volts = this.railVolts.get(c.id) ?? (c as any).volts; }
    if (on) this.board.skipTo(this.t);
    this.boardOff = !on; this.touch(); this.events.push({ t: this.t, kind: 'power', id: this.boardId, on });
  }
  /** 按一下开发板的复位键（现在只有 Uno）：程序从头跑，内存里的变量清零，EEPROM 里的还在 */
  resetBoard() { if (!this.board || !this.boardId) return; this.flushSerial(); this.board.reset(); this.unoDuty.clear(); this.unoIn.clear(); this.events.push({ t: this.t, kind: 'reset', id: this.boardId }); this.touch(); }
  /** 按下 / 松开一个按键 */
  /** 往板子的串口里送字（相当于在串口监视器里打字再回车） */
  sendSerial(text: string) { this.events.push({ t: this.t, kind: 'serial-in', text: text.trimEnd() }); if (this.board) this.board.sendSerial(text); else this.esp?.soc.send(text); }
  press(id: string, pressed: boolean) {
    const c = this.circuit.comps.find((x) => x.id === id) as Resistor | undefined; if (!c || c.kind !== 'resistor') throw new Error(`没有按键 ${id}`);
    c.ohms = pressed ? SWITCH_ON : SWITCH_OFF; this.touch(); this.events.push({ t: this.t, kind: 'press', id, pressed });
    if (!this.real.bounce) return;
    // 金属触点碰上 / 分开时会弹几下：1–2 次，每次断开约 1 毫秒，最多 4 毫秒稳定。欧姆龙 B3F 手册写弹跳时间最长 5 毫秒；便宜的按键会更久。这里的时间精度是 1 毫秒
    const flips = 1 + Math.floor(this.rand() * 2);
    for (let k = 0; k < flips; k++) { this.later.push({ t: this.t + (2 * k + 1) * this.dt, fn: () => { c.ohms = pressed ? SWITCH_OFF : SWITCH_ON; this.touch(); } }, { t: this.t + (2 * k + 2) * this.dt, fn: () => { c.ohms = pressed ? SWITCH_ON : SWITCH_OFF; this.touch(); } }); }
    this.later.sort((a, b) => a.t - b.t); this.events.push({ t: this.t, kind: 'bounce', id, pressed, flips, ms: 2 * flips });
  }
  /** 模拟输入上的噪声（伏）：两个均匀分布相加，大致是个小山包。Uno 约 ±2 个读数（±10mV）；ESP32 的 ADC 吵得多，约 ±30mV */
  private jitter(volts: number) { return this.real.noise ? (this.rand() + this.rand() - 1) * volts : 0; }
  /** 板子电源脚的总电流：USB 口按 500mA 算（USB 2.0 的规定，Uno 板上的自恢复保险丝也是 500mA）。连着超 20 毫秒才算，躲开开关瞬间 */
  private watchSupply(s: Solution) {
    if (!this.real.supply || !this.boardId) return;
    const limit = 0.5, self = this.board ? 0.05 : 0.08;            // 板子自己用掉的：Uno 约 50mA；ESP32-C3 开着 Wi-Fi 平均约 80mA（发射的瞬间更高，这里没算）
    const amps = self + this.circuit.comps.filter((c) => c.kind === 'vsource' && c.id.startsWith(this.boardId + ':')).reduce((a, c) => a + Math.abs(s.i[c.id] ?? 0), 0);
    if (amps > limit) { this.supplyOver++; this.supplyPeak = Math.max(this.supplyPeak, amps); if (this.supplyOver >= 20 && !this.supplyTold) { this.supplyTold = true; this.events.push({ t: this.t, kind: 'supply', id: this.boardId, over: true, amps: +this.supplyPeak.toFixed(3), limit }); } }
    else { if (this.supplyTold) this.events.push({ t: this.t, kind: 'supply', id: this.boardId, over: false, amps: +this.supplyPeak.toFixed(3), limit }); this.supplyOver = 0; this.supplyPeak = 0; this.supplyTold = false; }
  }

  /** 电路里的电压回到芯片：输入脚按阈值判高低（带回差），悬空的脚读到噪声；ADC 通道拿到节点电压 */
  private feedInputs(s: Solution) {
    const e = this.esp!; this.floating ??= this.circuit.floatingNodes();
    for (const [gpio, c] of e.pinOf) {
      const v = s.v[c.node] ?? 0;
      if (gpio <= 5) e.soc.adcVolts[gpio] = Math.max(0, v + this.jitter(0.03));
      if (c.mode !== 'in' || !e.used.has(gpio) || e.bus.has(gpio)) { e.inputs.delete(c.id); continue; }      // 总线上的脚由 I2C 控制器管，不当普通输入读
      const st = e.inputs.get(c.id) ?? { level: 0 as 0 | 1, floating: false, until: 0 }, floating = this.floating.has(c.node) && !c.pull;
      if (floating !== st.floating) { this.events.push({ t: this.t, kind: 'floating', id: c.id, floating }); st.until = 0; }
      let level = st.level;
      if (floating) { if (this.t >= st.until) { level = this.rand() < 0.5 ? 0 : 1; st.until = this.t + 0.004 + this.rand() * 0.05; } }      // 悬空：隔几毫秒到几十毫秒随机跳一次（真实情况取决于周围的干扰，这里只是让它「不可靠」）
      else if (v >= e.thresholds.vih) level = 1; else if (v <= e.thresholds.vil) level = 0;
      if (level !== st.level || !e.inputs.has(c.id)) { e.soc.setInput(gpio, level); this.events.push({ t: this.t, kind: 'input', id: c.id, level, floating, volts: +v.toFixed(3) }); }
      st.level = level; st.floating = floating; e.inputs.set(c.id, st);
    }
  }
  /** Uno：PWM 占空比进电路；电路里的电压回到输入脚（高于 3V 算高、低于 1.5V 算低，中间保持）和模拟输入；串口输出按行记下来 */
  private unoSync(s: Solution) {
    const uno = this.board!, id = this.boardId!; this.floating ??= this.circuit.floatingNodes();
    for (const pin of this.unoUsed) {
      const c = this.circuit.comps.find((x) => x.id === `${id}:${pin}`) as Pin | undefined; if (!c) continue;
      if (c.mode === 'out') {
        const pw = uno.pwm(pin), seen = pw ? Math.round(pw.duty * 100) / 100 : undefined, was = this.unoDuty.get(pin), count = was && was.v === seen ? was.n + 1 : 1, steady = count >= 3; this.unoDuty.set(pin, { v: seen, n: count });
        const duty = steady ? seen : c.duty;                                  // 连着三毫秒量到同一个占空比才算数（换占空比的那一下，新旧波形混在一起）
        if (duty !== c.duty) { c.duty = duty; c.freq = duty != null ? Math.round(pw?.freq ?? c.freq ?? 490) : undefined; if (duty != null) c.level = 1; else c.level = uno.pins[pin].level; this.touch(); this.events.push({ t: this.t, kind: 'pin', id: c.id, mode: 'out', level: c.level, pwm: pw ? { duty: duty!, freq: Math.round(pw.freq) } : undefined }); }
        this.unoIn.delete(pin); continue;
      }
      if (this.devicePins.has(pin)) continue;                                 // 这只脚由超声波 / DHT11 这类器件直接驱动（微秒级），不按电路里的电压读
      const v = s.v[c.node] ?? 0, st = this.unoIn.get(pin) ?? { level: 0 as 0 | 1, floating: false, until: 0 }, floating = (this.floating ??= this.circuit.floatingNodes()).has(c.node) && !c.pull, fresh = !this.unoIn.has(pin);
      const fl = this.fastLevel(pin);
      if (fl != null) {                                                       // 板子自己的输出脚直接带着它：按输出脚这一刻的电平算；对方在飞快地扫描时不往时间线上记（每毫秒抓到的只是碰巧的一下）
        const scanning = this.rushing(pin) || this.fastPins().get(pin)!.some((q) => this.rushing(q) || (this.circuit.comps.find((x) => x.id === `${id}:${q}`) as Pin | undefined)?.duty != null);
        if (fl !== st.level || fresh) { uno.setInput(pin, !!fl); if (!scanning) this.events.push({ t: this.t, kind: 'input', id: c.id, level: fl, floating: false, volts: fl ? 5 : 0 }); }
        if (st.floating) this.events.push({ t: this.t, kind: 'floating', id: c.id, floating: false });
        st.level = fl; st.floating = false; this.unoIn.set(pin, st); continue;
      }
      if (floating !== st.floating) { this.events.push({ t: this.t, kind: 'floating', id: c.id, floating }); st.until = 0; }
      let level = st.level;
      if (floating) { if (this.t >= st.until) { level = this.rand() < 0.5 ? 0 : 1; st.until = this.t + 0.004 + this.rand() * 0.05; } } else if (v >= 3) level = 1; else if (v <= 1.5) level = 0;
      if (level !== st.level || fresh) { uno.setInput(pin, !!level); if (!this.rushing(pin)) this.events.push({ t: this.t, kind: 'input', id: c.id, level, floating, volts: +v.toFixed(3) }); }
      st.level = level; st.floating = floating; this.unoIn.set(pin, st);
    }
    for (let ch = 0; ch < 6; ch++) { const c = this.circuit.comps.find((x) => x.id === `${id}:A${ch}`) as Pin | undefined; if (c) uno.setAnalog(ch, (s.v[c.node] ?? 0) + this.jitter(0.01)); }
    for (const ch of uno.takeSerial()) { if (ch === '\n') this.flushSerial(); else if (ch !== '\r') this.serialLine += ch; }
  }
  private drainSerial() {
    for (const ch of this.esp!.repl.take()) {
      if (ch === '\x04') { this.flushSerial(); this.serialErr = true; continue; }
      if (ch === '\n') this.flushSerial(); else if (ch !== '\r') this.serialLine += ch;
    }
  }
  private flushSerial() { if (this.serialLine && this.serialLine !== '>') this.events.push({ t: this.t, kind: 'serial', text: this.serialLine, error: this.serialErr || undefined }); this.serialLine = ''; }

  step(): DamageEvent[] {
    while (this.later.length && this.later[0].t <= this.t + 1e-9) this.later.shift()!.fn();
    if (this.esp) { this.esp.soc.run(this.esp.t0 + this.t + this.dt - this.esp.soc.time); for (const a of this.aps) a.ap.tick(this.t); this.drainSerial(); } else if (!this.boardOff) this.board?.runUntil(this.t + this.dt);
    let s = this.circuit.solve();
    if (this.esp) { this.feedInputs(s); s = this.circuit.solve(); }
    else if (this.board) { this.unoSync(s); s = this.circuit.solve(); }
    this.watchLoads(s); this.watchRelays(s); this.watchBridges(s); this.watchSupply(s); if (this.timed.length) this.tickTimed(); if (this.garden) this.tickGarden(); if (this.car) this.tickCar();
    for (const [id, v] of Object.entries(s.vpeak ?? {})) if (v > (this.peakSeen[id] ?? 0) + 0.3) { this.peakSeen[id] = v; this.events.push({ t: this.t, kind: 'peak', id, volts: +v.toFixed(2) }); }
    // 电机转没转（转速超过每秒 20 弧度，约每分钟 190 转，才算转起来）
    const w = this.circuit.omega; for (const [id, v] of Object.entries(w)) { const on = Math.abs(v) > 20; if (on !== !!this.spinning[id]) { this.spinning[id] = on; this.events.push({ t: this.t, kind: 'state', id, on }); } }
    // 电流或者节点电压变了都记一条：电位器、传感器分压这类，调节时总电流不变，只有电压在变。悬空节点的电压没有意义，不算
    this.floating ??= this.circuit.floatingNodes();
    const hasW = Object.keys(w).length > 0, key = Object.values(s.i).map((x) => x.toFixed(5)).join(',') + '|' + Object.entries(s.v).map(([n, x]) => (this.floating!.has(n) ? '' : x.toFixed(2))).join(',') + (hasW ? '|' + Object.values(w).map((x) => Math.round(x / 10)).join(',') : '');
    if (key !== this.lastReading) { this.lastReading = key; this.events.push({ t: this.t, kind: 'reading', i: { ...s.i }, v: { ...s.v }, ...(hasW ? { w: { ...w } } : {}) }); }
    const broke = this.circuit.step(this.dt);
    this.t += this.dt;
    for (const e of broke) { this.floating = null; this.events.push({ t: e.t, kind: 'damage', id: e.id, becomes: e.becomes, text: e.text, value: e.value, limit: e.limit, over: e.rule.over }); }
    return broke;
  }
  run(seconds: number) { const end = this.t + seconds; while (this.t < end - 1e-9) this.step(); }
}
