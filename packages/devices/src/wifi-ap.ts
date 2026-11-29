// 一台虚拟的 Wi-Fi 热点（开放网络，不加密），自带一个很小的局域网：按 802.11 的帧格式跟板子上的协议栈说话。
// 会的：信标、探测响应（板子扫描得到它）、认证、关联（板子连得上）、ARP、DHCP（板子拿得到地址）、回应 ping。
// 网关上有一个很小的网页服务（80 端口，HTTP/1.0）：GET 取 pages 里的页面，POST 把数据交到 inbox 里列的路径上；别的路径回 404。
// TCP 只做了够用的部分：三次握手、按序收数据、发数据、挥手；空中不丢包，所以没有重传和窗口。
// 带密码时是 WPA2-个人版（CCMP）：四次握手是真算的（密码 → 主密钥 → 会话密钥，签名对不上就拒绝）。
// 握手之后的数据帧，真芯片由 MAC 硬件加密；仿真里那一层是直通的，帧里留着加密头和校验的位置，内容没有真的加密。
// 不会的：WPA3、省电缓存、速率和重传、漫游；局域网里除了网关没有别的机器，也不通外网。
import { pmkFromPassword, prf, hmacSha1, aesWrap } from './wpa.ts';

const mac = (s: string) => Uint8Array.from(s.split(':').map((x) => parseInt(x, 16)));
const BROADCAST = Uint8Array.of(255, 255, 255, 255, 255, 255);
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const macText = (m: Uint8Array) => Array.from(m, (x) => x.toString(16).padStart(2, '0')).join(':');
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
function checksum(b: ArrayLike<number>): number { let s = 0; for (let i = 0; i < b.length; i += 2) s += (b[i] << 8) | (b[i + 1] ?? 0); while (s >> 16) s = (s & 0xffff) + (s >> 16); return ~s & 0xffff; }

export interface ApEvent { t: number; dir: 'rx' | 'tx' | 'note'; what: string; code?: string; ssid?: string; body?: string }

export class WifiAp {
  ssid: string; bssid: Uint8Array; channel: number;
  /** 网关（就是热点自己）的地址，和发给板子的地址 */
  ip = [192, 168, 4, 1]; lease = [192, 168, 4, 2];
  /** 把一帧发到空中（由使用的人接到板子的 wifiRx 上） */
  send: (frame: Uint8Array) => void = () => {};
  /** 收发记录（调试、讲解用） */
  log: ApEvent[] = [];
  onEvent: ((e: ApEvent) => void) | null = null;
  /** 已经关联上的设备的 MAC */
  station: Uint8Array | null = null;
  /** 板子现在在哪个信道上听（从它发的探测请求里知道；不知道就当它听得到） */
  heardOn = 0;
  /** 收到的发给别的地址的 IP 包交给它（以后接 HTTP、MQTT 之类的服务） */
  onIp: ((packet: Uint8Array) => void) | null = null;
  /** 网关上的网页：路径 → 内容。板子用 GET 来取 */
  pages: Record<string, string> = {};
  /** 网关收数据的地址：设备用 POST 把内容发到这些路径上 */
  inbox: string[] = [];
  /** 收到过的数据 */
  received: Array<{ t: number; path: string; body: string }> = [];
  private conns = new Map<string, { iss: number; snd: number; rcv: number; buf: number[]; done: boolean }>();
  private seq = 0; private nextBeacon = 0; private time = 0; private noRoute = new Set<string>();

  /** 密码（WPA2-个人版）。空 = 开放网络 */
  password = '';
  /** 握手走到哪了：等第 2 条 → 等第 4 条 → 完成 */
  private hs: null | { step: 2 | 4 | 'done'; anonce: number[]; ptk?: Uint8Array; replay: number; tries: number } = null;
  private pmk: Uint8Array | null = null; private rnd = 0x2545f491; private pn = 0;
  private gtk = Array.from({ length: 16 }, (_, i) => (i * 37 + 11) & 255);

  constructor(o: { ssid: string; bssid?: string; channel?: number; password?: string }) { this.ssid = o.ssid; this.bssid = mac(o.bssid ?? '02:54:4b:00:00:01'); this.channel = o.channel ?? 6; this.password = o.password ?? ''; }
  /** 握手用的随机数。这里是可复现的伪随机（每次仿真都一样），真的热点必须用真随机 */
  private random(n: number) { return Array.from({ length: n }, () => { this.rnd = (Math.imul(this.rnd, 1664525) + 1013904223) | 0; return (this.rnd >>> 16) & 255; }); }
  private rsn = [48, 20, 1, 0, 0, 0x0f, 0xac, 4, 1, 0, 0, 0x0f, 0xac, 4, 1, 0, 0, 0x0f, 0xac, 2, 0, 0];      // 只收 WPA2-PSK、CCMP
  /** 握手的一条消息（EAPOL-Key） */
  private eapolKey(info: number, replay: number, nonce: number[], keyData: number[], kck?: Uint8Array): number[] {
    const body = [2, ...u16(info), 0, 16, 0, 0, 0, 0, ...u16(replay >>> 16), ...u16(replay & 0xffff), ...nonce, ...new Array(16 + 8 + 8 + 16).fill(0), ...u16(keyData.length), ...keyData];
    const frame = [2, 3, ...u16(body.length), ...body];
    if (kck) { const mic = hmacSha1(kck, frame); for (let i = 0; i < 16; i++) frame[4 + 77 + i] = mic[i]; }
    return frame;
  }
  private startHandshake(to: Uint8Array) {
    this.pmk ??= pmkFromPassword(this.password, this.ssid);
    this.hs = { step: 2, anonce: this.random(32), replay: 1, tries: 0 }; this.pn = 0;
    this.data(to, this.bssid, 0x888e, this.eapolKey(0x008a, 1, this.hs.anonce, []), true);
    this.note('tx', '密码握手 1/4：热点给出一个随机数', 'hs-1');
  }
  private eapol(from: Uint8Array, p: Uint8Array) {
    const h = this.hs; if (!h || p[1] !== 3 || h.step === 'done') return;
    const info = (p[5] << 8) | p[6], nonce = Array.from(p.subarray(17, 49)), mic = p.subarray(81, 97), zeroed = Array.from(p.subarray(0, 4 + ((p[2] << 8) | p[3]))); for (let i = 0; i < 16; i++) zeroed[81 + i] = 0;
    const lo = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return true; };
    if (h.step === 2 && !(info & 0x2000) && (info & 0x100)) {
      // 第 2 条：板子给出它的随机数，并用「密码算出来的密钥」给这条消息签名。两边密码一样，签名才对得上
      const [m1, m2] = lo(this.bssid, from) ? [this.bssid, from] : [from, this.bssid], [n1, n2] = lo(h.anonce, nonce) ? [h.anonce, nonce] : [nonce, h.anonce];
      const ptk = prf(this.pmk!, 'Pairwise key expansion', [...m1, ...m2, ...n1, ...n2], 48), want = hmacSha1(ptk.subarray(0, 16), zeroed);
      if (!mic.every((x, i) => x === want[i])) {
        this.note('rx', '密码握手 2/4：板子用它的密码算出的签名和热点算的对不上——密码不对', 'hs-bad');
        this.send(this.mgmt(12, from, [15, 0])); this.note('tx', '握手失败，热点把板子踢下线', 'deauth'); this.station = null; this.hs = null;   // 真的路由器会先重发几次再踢，这里直接踢
        return;
      }
      h.ptk = ptk; h.step = 4; h.replay = 2;
      this.note('rx', '密码握手 2/4：板子的签名对上了——它知道密码（密码本身没有在空中传过）', 'hs-2');
      const kde = [...this.rsn, 0xdd, 22, 0, 0x0f, 0xac, 1, 1, 0, ...this.gtk], pad = kde.length % 8 ? [0xdd, ...new Array(7 - (kde.length % 8)).fill(0)] : [];
      this.data(from, this.bssid, 0x888e, this.eapolKey(0x13ca, 2, h.anonce, [...aesWrap(ptk.subarray(16, 32), [...kde, ...pad])], ptk.subarray(0, 16)), true);
      this.note('tx', '密码握手 3/4：热点也签了名，并把广播用的密钥加密后发过去', 'hs-3');
    } else if (h.step === 4 && (info & 0x100)) {
      const want = hmacSha1(h.ptk!.subarray(0, 16), zeroed); if (!mic.every((x, i) => x === want[i])) return;
      h.step = 'done';
      this.note('rx', '密码握手 4/4：确认。从现在起，两边用刚商量出来的会话密钥加密数据', 'hs-4');
    }
  }
  /** 握手完成了没有（开放网络一关联就算） */
  get secured() { return !this.password || this.hs?.step === 'done'; }

  private note(dir: ApEvent['dir'], what: string, code?: string, ssid?: string, body?: string) { const e = { t: this.time, dir, what, code, ssid, body }; this.log.push(e); this.onEvent?.(e); }
  private mgmt(subtype: number, to: Uint8Array, body: number[]): Uint8Array {
    const s = (this.seq++ & 0xfff) << 4;
    return Uint8Array.from([subtype << 4, 0, 0, 0, ...to, ...this.bssid, ...this.bssid, s & 0xff, s >> 8, ...body]);
  }
  private rates = [1, 8, 0x82, 0x84, 0x8b, 0x96, 0x0c, 0x12, 0x18, 0x24];
  private moreRates = [50, 4, 0x30, 0x48, 0x60, 0x6c];
  /** 信标和探测响应的内容：时间戳、信标间隔、能力、网络名、支持的速率、信道 */
  private describe(): number[] {
    const us = BigInt(Math.floor(this.time * 1e6)), ts = Array.from({ length: 8 }, (_, i) => Number((us >> BigInt(8 * i)) & 0xffn)), name = [...new TextEncoder().encode(this.ssid)];
    return [...ts, 100, 0, this.password ? 0x11 : 0x01, 0x04, 0, name.length, ...name, ...this.rates, 3, 1, this.channel, 42, 1, 0, ...(this.password ? this.rsn : []), ...this.moreRates];
  }
  /** 时间走到 t 秒：到点就发信标（每 102.4 毫秒一次；板子在别的信道上扫描时听不到） */
  /** 路由器断电了：不再发信标，收到什么都不回（板子那边只会发现对方没声音了） */
  off = false;
  tick(t: number) {
    if (this.off) return;
    this.time = t;
    { const c = this.phone; if (c) {                                     // 手机等不到回答：1 秒后重发一次连接请求，3 秒还没有就放弃
      if (c.state === 'syn' && c.tries === 1 && t - c.t0 > 1) { c.tries = 2; this.phoneSeg(c.iss, 0, 2); }
      else if (t - c.t0 > 3) { this.note('rx', c.state === 'syn' ? '板子一直没有回应手机的连接：它的程序这会儿没有在等连接' : '板子接了连接，却一直没把回答发完', 'phone-timeout', c.path); this.phone = null; }
    } }
    if (t >= this.nextBeacon) { this.nextBeacon = t + 0.1024; if (!this.heardOn || this.heardOn === this.channel) this.send(this.mgmt(8, BROADCAST, [...this.describe(), 5, 4, 0, 1, 0, 0])); }
  }

  /** 板子发来一帧 */
  receive(frame: Uint8Array) {
    if (this.off) return;
    const type = (frame[0] >> 2) & 3, subtype = frame[0] >> 4, from = frame.slice(10, 16);
    if (type === 0) {
      const body = frame.subarray(24);
      if (subtype === 4) {                                               // 探测请求：「有谁在？」
        let want = '', ch = 0;
        for (let i = 0; i + 1 < body.length; i += 2 + body[i + 1]) { if (body[i] === 0) want = new TextDecoder().decode(body.subarray(i + 2, i + 2 + body[i + 1])); if (body[i] === 3) ch = body[i + 2]; }
        if (ch) this.heardOn = ch;
        if (ch && ch !== this.channel) return;                           // 它在别的信道上喊，这台热点听不到
        this.note('rx', `探测请求${want ? `（找 ${want}）` : '（找所有网络）'}，信道 ${ch || '?'}`, 'probe', want);
        if (!want || want === this.ssid) { this.send(this.mgmt(5, from, this.describe())); this.note('tx', `探测响应：我是 ${this.ssid}`, 'probe-resp'); }
      } else if (subtype === 11) {                                       // 认证（开放网络只是走个过场）
        const algo = body[0] | (body[1] << 8), step = body[2] | (body[3] << 8);
        this.heardOn = this.channel;
        this.note('rx', `认证请求（${algo === 0 ? '开放' : '算法 ' + algo}，第 ${step} 步）`, 'auth');
        this.send(this.mgmt(11, from, [0, 0, 2, 0, algo === 0 ? 0 : 13, 0])); this.note('tx', algo === 0 ? '认证通过' : '认证拒绝：只支持开放网络', algo === 0 ? 'auth-ok' : 'auth-no');
      } else if (subtype === 0 || subtype === 2) {                       // 关联请求 / 重新关联
        this.note('rx', '关联请求', 'assoc');
        this.station = from;
        this.send(this.mgmt(subtype + 1, from, [this.password ? 0x11 : 0x01, 0x04, 0, 0, 0x01, 0xc0, ...this.rates, ...this.moreRates])); this.note('tx', `关联成功：${macText(from)} 连上了${this.password ? '（还要核对密码）' : ''}`, 'assoc-ok');
        if (this.password) this.startHandshake(from);
      } else if (subtype === 10 || subtype === 12) { if (this.station && same(this.station, from)) this.station = null; this.hs = null; this.note('rx', '板子断开了连接', 'leave'); }
      else this.note('rx', `管理帧（子类型 ${subtype}），没处理`);
      return;
    }
    if (type !== 2 || !(frame[1] & 1)) return;                           // 只管发往热点的数据帧
    if (subtype & 4) return;                                             // 空数据帧（省电通知），不用管
    const prot = !!(frame[1] & 0x40), hdr = 24 + (subtype & 8 ? 2 : 0) + (prot ? 8 : 0), end = frame.length - (prot ? this.micLen : 0), src = frame.slice(10, 16), dst = frame.slice(16, 22), llc = frame.subarray(hdr, hdr + 8), etherType = (llc[6] << 8) | llc[7];
    if (llc[0] !== 0xaa || llc[1] !== 0xaa) { if (!this.oddFrame) { this.oddFrame = true; this.note('rx', `看不懂的数据帧（${prot ? '加密位开着' : '没加密'}，${frame.length} 字节）`, 'odd'); } return; }
    if (etherType === 0x888e) return this.eapol(src, frame.subarray(hdr + 8, end));
    if (this.password && !this.secured) return;                          // 握手没完成，不收数据
    this.ether(src, dst, etherType, frame.subarray(hdr + 8, end));
  }
  /** 加密帧尾上的校验占几个字节（CCMP 是 8） */
  micLen = 8; private oddFrame = false;
  /** 发一个数据帧给板子（来自 src 这个 MAC）。握手完成后的帧带 CCMP 头和校验的位置，握手消息本身（plain）不加密 */
  private data(to: Uint8Array, src: Uint8Array, etherType: number, payload: ArrayLike<number>, plain = false) {
    const s = (this.seq++ & 0xfff) << 4, enc = !!this.password && !plain && this.hs?.step === 'done', pn = ++this.pn;
    const ccmp = enc ? [pn & 255, (pn >> 8) & 255, 0, 0x20, (pn >> 16) & 255, (pn >>> 24) & 255, 0, 0] : [];
    this.send(Uint8Array.from([0x08, enc ? 0x42 : 0x02, 0, 0, ...to, ...this.bssid, ...src, s & 0xff, s >> 8, ...ccmp, 0xaa, 0xaa, 3, 0, 0, 0, ...u16(etherType), ...Array.from(payload), ...(enc ? new Array(this.micLen).fill(0) : [])]));
  }

  // ── 局域网：只有网关一台机器 ──
  private ether(src: Uint8Array, dst: Uint8Array, etherType: number, p: Uint8Array) {
    if (etherType === 0x0806) {                                          // ARP：「谁是 192.168.4.1？」
      const op = (p[6] << 8) | p[7], target = Array.from(p.subarray(24, 28)), sender = Array.from(p.subarray(14, 18));
      if (op !== 1) return;
      this.note('rx', `ARP：谁是 ${target.join('.')}？`);
      if (target.every((x, i) => x === this.phoneIp[i])) { this.data(src, this.phoneMac, 0x0806, [0, 1, 8, 0, 6, 4, 0, 2, ...this.phoneMac, ...this.phoneIp, ...src, ...sender]); this.note('tx', `ARP：${this.phoneIp.join('.')} 是手机（${macText(this.phoneMac)}）`); return; }
      if (target.every((x, i) => x === this.ip[i])) { this.data(src, this.bssid, 0x0806, [0, 1, 8, 0, 6, 4, 0, 2, ...this.bssid, ...this.ip, ...src, ...sender]); this.note('tx', `ARP：${this.ip.join('.')} 是我（${macText(this.bssid)}）`); }
      return;
    }
    if (etherType !== 0x0800) return;
    const ihl = (p[0] & 15) * 4, proto = p[9], to = Array.from(p.subarray(16, 20)), l4 = p.subarray(ihl, (p[2] << 8) | p[3]);
    if (proto === 17 && ((l4[2] << 8) | l4[3]) === 67) return this.dhcp(src, l4.subarray(8));
    if (proto === 1 && l4[0] === 8 && to.every((x, i) => x === this.ip[i])) {    // ping 网关
      const reply = [0, 0, 0, 0, ...Array.from(l4.subarray(4))], c = checksum(reply); reply[2] = c >> 8; reply[3] = c & 255;
      this.note('rx', 'ping 请求'); this.data(src, this.bssid, 0x0800, this.ipv4(1, this.ip, Array.from(p.subarray(12, 16)), reply)); this.note('tx', 'ping 回应');
      return;
    }
    if (proto === 6 && to.every((x, i) => x === this.ip[i])) return this.tcp(src, p, ihl, l4);
    if (proto === 6 && to.every((x, i) => x === this.phoneIp[i])) return this.phoneTcp(l4);
    if (!to.every((x, i) => x === this.ip[i]) && to[0] < 224 && to[3] !== 255) {   // 发往别的机器：这个网络里没有，也不通外网
      const k = to.join('.'); if (!this.noRoute.has(k)) { this.noRoute.add(k); this.note('rx', `有数据要发给 ${k}：这个网络里没有这台机器，也不通外网，没人应答`, 'no-route', k); }
    }
    this.onIp?.(p);
  }
  private segment(to: Uint8Array, dst: number[], sport: number, dport: number, seq: number, ack: number, flags: number, data: number[] = []) {
    const t = [...u16(sport), ...u16(dport), (seq >>> 24) & 255, (seq >>> 16) & 255, (seq >>> 8) & 255, seq & 255, (ack >>> 24) & 255, (ack >>> 16) & 255, (ack >>> 8) & 255, ack & 255, 0x50, flags, 0x16, 0xd0, 0, 0, 0, 0, ...data];
    const c = checksum([...this.ip, ...dst, 0, 6, ...u16(t.length), ...t]); t[16] = c >> 8; t[17] = c & 255;
    this.data(to, this.bssid, 0x0800, this.ipv4(6, this.ip, dst, t));
  }
  private tcp(mac: Uint8Array, p: Uint8Array, ihl: number, t: Uint8Array) {
    const from = Array.from(p.subarray(12, 16)), sport = (t[0] << 8) | t[1], dport = (t[2] << 8) | t[3], seq = ((t[4] << 24) | (t[5] << 16) | (t[6] << 8) | t[7]) >>> 0, flags = t[13], off = (t[12] >> 4) * 4, body = t.subarray(off), key = `${from.join('.')}:${sport}`;
    const SYN = 2, ACK = 16, FIN = 1, RST = 4, PSH = 8;
    if (flags & RST) { this.conns.delete(key); return; }
    if (flags & SYN) {
      if (dport !== 80) { this.note('rx', `板子想连网关的 ${dport} 端口：那里没有服务，拒绝`, 'tcp-refused'); this.segment(mac, from, dport, sport, 0, (seq + 1) >>> 0, RST | ACK); return; }
      const iss = (0x1000 + this.conns.size * 0x10000 + sport) >>> 0;
      this.conns.set(key, { iss, snd: (iss + 1) >>> 0, rcv: (seq + 1) >>> 0, buf: [], done: false });
      this.note('rx', '板子向网关的 80 端口（网页服务）发起连接', 'tcp-syn'); this.segment(mac, from, 80, sport, iss, (seq + 1) >>> 0, SYN | ACK); return;
    }
    const c = this.conns.get(key); if (!c) return;
    if (body.length && seq === c.rcv) {
      c.buf.push(...body); c.rcv = (c.rcv + body.length) >>> 0;
      const text = new TextDecoder().decode(Uint8Array.from(c.buf)), end = text.indexOf('\r\n\r\n');
      if (end < 0 || c.done) { this.segment(mac, from, 80, sport, c.snd, c.rcv, ACK); return; }
      // POST 带着正文：按 Content-Length 等它收全（可能分几段到）
      const head = text.slice(0, end), want = +(/content-length:\s*(\d+)/i.exec(head)?.[1] ?? 0), headBytes = new TextEncoder().encode(text.slice(0, end + 4)).length;
      if (c.buf.length - headBytes < want) { this.segment(mac, from, 80, sport, c.snd, c.rcv, ACK); return; }
      c.done = true;
      const [method, path] = head.split('\r\n')[0].split(' '), route = path.split('?')[0], page = this.pages[route], sent = new TextDecoder().decode(Uint8Array.from(c.buf.slice(headBytes, headBytes + want)));
      const posted = method === 'POST' && this.inbox.includes(route), ok = posted || (method === 'GET' && page != null);
      this.note('rx', `HTTP 请求：${method} ${path}${method === 'POST' ? `，带着「${sent}」` : ''}`, 'http-req', path, method === 'POST' ? sent : undefined);
      if (posted) this.received.push({ t: this.time, path: route, body: sent });
      const wrongMethod = !ok && (page != null || this.inbox.includes(route));
      const status = ok ? '200 OK' : wrongMethod ? '405 Method Not Allowed' : '404 Not Found', content = posted ? 'saved' : ok ? page : wrongMethod ? `${route} does not take ${method}\n` : `no such page: ${path}\n`;
      const reply = [...new TextEncoder().encode(`HTTP/1.0 ${status}\r\nContent-Type: text/plain\r\nContent-Length: ${new TextEncoder().encode(content).length}\r\nConnection: close\r\n\r\n${content}`)];
      this.segment(mac, from, 80, sport, c.snd, c.rcv, ACK | PSH | FIN, reply); c.snd = (c.snd + reply.length + 1) >>> 0;
      this.note('tx', posted ? 'HTTP 响应：200 OK，网关收下了这条数据' : ok ? `HTTP 响应：200 OK，内容是「${content.trim()}」` : `HTTP 响应：${status}（${wrongMethod ? `${route} 不接受 ${method}` : '网关上没有 ' + path + ' 这个页面'}）`, ok ? 'http-200' : 'http-' + status.slice(0, 3), path, posted ? sent : undefined);
      return;
    }
    if (flags & FIN) { c.rcv = (c.rcv + 1) >>> 0; this.segment(mac, from, 80, sport, c.snd, c.rcv, ACK); this.conns.delete(key); }
  }
  // ── 连在同一个热点上的一部手机：会主动去连板子（板子自己当网页服务器的时候用）──
  phoneIp = [192, 168, 4, 3]; phoneMac = mac('02:54:4b:00:00:33');
  /** 手机收到过的回答 */
  phoneGot: Array<{ t: number; path: string; status: number; body: string }> = [];
  private phone: null | { sport: number; iss: number; snd: number; rcv: number; state: 'syn' | 'open'; req: number[]; buf: number[]; path: string; t0: number; tries: number } = null; private phonePort = 50000;
  /** 手机上的浏览器打开 http://板子的地址/path */
  browse(path: string) {
    if (this.off) return;
    if (!this.station || !this.secured) { this.note('tx', `手机想打开板子上的 ${path}，可板子还没连上这个热点`, 'phone-nolink', path); return; }
    const sport = this.phonePort++, iss = (0x7000 + sport * 16) >>> 0;
    this.phone = { sport, iss, snd: (iss + 1) >>> 0, rcv: 0, state: 'syn', req: [...new TextEncoder().encode(`GET ${path} HTTP/1.0\r\nHost: ${this.lease.join('.')}\r\nUser-Agent: Phone\r\nConnection: close\r\n\r\n`)], buf: [], path, t0: this.time, tries: 1 };
    this.note('tx', `手机打开 http://${this.lease.join('.')}${path}：向板子的 80 端口发起连接`, 'phone-req', path);
    this.phoneSeg(iss, 0, 2);
  }
  private phoneSeg(seq: number, ack: number, flags: number, data: number[] = []) {
    const c = this.phone; if (!c || !this.station) return;
    const t = [...u16(c.sport), ...u16(80), (seq >>> 24) & 255, (seq >>> 16) & 255, (seq >>> 8) & 255, seq & 255, (ack >>> 24) & 255, (ack >>> 16) & 255, (ack >>> 8) & 255, ack & 255, 0x50, flags, 0x16, 0xd0, 0, 0, 0, 0, ...data];
    const sum = checksum([...this.phoneIp, ...this.lease, 0, 6, ...u16(t.length), ...t]); t[16] = sum >> 8; t[17] = sum & 255;
    this.data(this.station, this.phoneMac, 0x0800, this.ipv4(6, this.phoneIp, this.lease, t));
  }
  private phoneTcp(t: Uint8Array) {
    const c = this.phone, dport = (t[2] << 8) | t[3], seq = ((t[4] << 24) | (t[5] << 16) | (t[6] << 8) | t[7]) >>> 0, flags = t[13], body = t.subarray((t[12] >> 4) * 4);
    if (!c || dport !== c.sport) return;
    if (flags & 4) { this.note('rx', '板子拒绝了手机的连接：它的 80 端口上没有程序在听', 'phone-refused', c.path); this.phone = null; return; }
    if (c.state === 'syn') {
      if ((flags & 0x12) !== 0x12) return;
      c.rcv = (seq + 1) >>> 0; c.state = 'open';
      this.phoneSeg(c.snd, c.rcv, 0x18, c.req); c.snd = (c.snd + c.req.length) >>> 0;
      this.note('tx', `板子接了连接，手机发出请求：GET ${c.path}`, 'phone-get', c.path);
      return;
    }
    if (body.length && seq === c.rcv) { c.buf.push(...body); c.rcv = (c.rcv + body.length) >>> 0; }
    if (flags & 1) {                                                     // 板子说完了、关了连接：手机也关，然后看收到了什么
      c.rcv = (c.rcv + 1) >>> 0; this.phoneSeg(c.snd, c.rcv, 0x11);
      const text = new TextDecoder().decode(Uint8Array.from(c.buf)), status = +(/^HTTP\/1\.\d (\d+)/.exec(text)?.[1] ?? 0), cut = text.indexOf('\r\n\r\n'), content = (cut < 0 ? '' : text.slice(cut + 4)).trim();
      this.phoneGot.push({ t: this.time, path: c.path, status, body: content });
      this.note('rx', status ? `手机收到板子的回答：${status}，内容是「${content.slice(0, 60)}」` : `手机收到的东西不像网页的回答（开头是「${text.slice(0, 30).replace(/\s+/g, ' ')}」）`, status ? 'phone-' + status : 'phone-bad', c.path, content);
      this.phone = null; return;
    }
    if (body.length) this.phoneSeg(c.snd, c.rcv, 0x10);
  }
  private ipv4(proto: number, from: number[], to: number[], payload: number[]): number[] {
    const h = [0x45, 0, ...u16(20 + payload.length), 0, 0, 0, 0, 64, proto, 0, 0, ...from, ...to], c = checksum(h); h[10] = c >> 8; h[11] = c & 255;
    return [...h, ...payload];
  }
  private dhcp(client: Uint8Array, m: Uint8Array) {
    let kind = 0; for (let i = 240; i < m.length && m[i] !== 255; i += 2 + m[i + 1]) { if (m[i] === 0) { i--; continue; } if (m[i] === 53) kind = m[i + 2]; }
    if (kind !== 1 && kind !== 3) return;
    this.note('rx', kind === 1 ? 'DHCP：有没有人能给我一个地址？' : `DHCP：我要用 ${this.lease.join('.')}`);
    const reply = new Array(240).fill(0);
    reply[0] = 2; reply[1] = 1; reply[2] = 6; for (let i = 4; i < 8; i++) reply[i] = m[i];        // 应答、以太网、事务号照抄
    reply[10] = m[10]; reply[11] = m[11];
    this.lease.forEach((x, i) => (reply[16 + i] = x)); this.ip.forEach((x, i) => (reply[20 + i] = x)); client.forEach((x, i) => (reply[28 + i] = x));
    reply[236] = 99; reply[237] = 130; reply[238] = 83; reply[239] = 99;
    reply.push(53, 1, kind === 1 ? 2 : 5, 54, 4, ...this.ip, 51, 4, 0, 1, 0x51, 0x80, 1, 4, 255, 255, 255, 0, 3, 4, ...this.ip, 6, 4, ...this.ip, 255);
    const udp = [...u16(67), ...u16(68), ...u16(8 + reply.length), 0, 0, ...reply];
    this.data(client, this.bssid, 0x0800, this.ipv4(17, this.ip, [255, 255, 255, 255], udp));
    this.note('tx', kind === 1 ? `DHCP：可以用 ${this.lease.join('.')}` : `DHCP：${this.lease.join('.')} 归你了，网关 ${this.ip.join('.')}`, kind === 1 ? 'dhcp-offer' : 'dhcp-ack');
  }
}
