// 把固件烧进 Arduino Uno：和板子上的引导程序（Optiboot）说 STK500 协议。
// 这里只管协议，不管字节怎么送：真板子走浏览器的 Web Serial，测试和「虚拟板子」走仿真里的串口（bootloader.ts）。
// 协议的出处：Atmel AVR061（STK500 Communication Protocol）；Optiboot 只实现了其中烧程序要用的那几条。

/** 一条能收发字节的串口线 */
export interface SerialLink {
  write(data: Uint8Array): Promise<void>;
  /** 读满 n 个字节；ms 毫秒内读不满就返回已经读到的（可能是空的） */
  read(n: number, ms: number): Promise<Uint8Array>;
  /** 让板子复位（真板子：拉一下 DTR）。复位以后引导程序会等大约一秒，等不到人说话就去跑原来的程序 */
  reset(): Promise<void>;
}

export const UNO = { name: 'Arduino Uno（ATmega328P）', signature: [0x1e, 0x95, 0x0f], page: 128, flash: 32256, baud: 115200 };
const SYNC = 0x30, EOP = 0x20, INSYNC = 0x14, OK = 0x10, ENTER = 0x50, LEAVE = 0x51, LOAD_ADDRESS = 0x55, PROG_PAGE = 0x64, READ_PAGE = 0x74, READ_SIGN = 0x75;

/** 和 Uno 的 ATmega328P 同一族、能跑同一份固件的芯片：签名第三个字节 → 名字 */
export const SAME_FAMILY: Record<number, string> = { 0x0f: 'ATmega328P（Uno 用的就是它）', 0x14: 'ATmega328', 0x16: 'ATmega328PB' };
export class FlashError extends Error { stage: string; constructor(stage: string, message: string) { super(message); this.stage = stage; } }

/** Intel HEX → 从地址 0 开始的一整块字节（没写到的地方是 0xFF）。校验每一行的校验和 */
export function parseHex(hex: string): Uint8Array {
  const out: number[] = []; let end = 0, base = 0;
  for (const raw of hex.split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue; if (line[0] !== ':') throw new FlashError('hex', '固件文件格式不对：有一行不是以冒号开头');
    const b: number[] = []; for (let i = 1; i < line.length; i += 2) b.push(parseInt(line.slice(i, i + 2), 16));
    if (b.some(Number.isNaN) || b.length !== b[0] + 5 || (b.reduce((s, x) => s + x, 0) & 0xff) !== 0) throw new FlashError('hex', '固件文件坏了：有一行的校验和对不上');
    const type = b[3], addr = base + ((b[1] << 8) | b[2]);
    if (type === 0) { for (let i = 0; i < b[0]; i++) out[addr + i] = b[4 + i]; end = Math.max(end, addr + b[0]); }
    else if (type === 2) base = ((b[4] << 8) | b[5]) << 4; else if (type === 4) base = ((b[4] << 8) | b[5]) << 16; else if (type === 1) break;
  }
  const image = new Uint8Array(end).fill(0xff); for (let i = 0; i < end; i++) if (out[i] != null) image[i] = out[i]; return image;
}

export type FlashProgress = { stage: 'reset' | 'sync' | 'check' | 'write' | 'verify' | 'run'; done: number; total: number; text: string };

/** 把 hex 烧进 Uno。每一步做什么都从 onProgress 报出来；哪一步不对就抛 FlashError，里面是给人看的原因 */
export async function flashUno(link: SerialLink, hex: string, onProgress: (p: FlashProgress) => void = () => {}): Promise<{ bytes: number; pages: number }> {
  const image = parseHex(hex);
  if (!image.length) throw new FlashError('hex', '固件是空的');
  if (image.length > UNO.flash) throw new FlashError('hex', `程序有 ${image.length} 字节，Uno 最多装 ${UNO.flash} 字节`);
  const say = (stage: FlashProgress['stage'], text: string, done = 0, total = 0) => onProgress({ stage, text, done, total });
  /** 发一条命令，等「收到（0x14）… 好了（0x10）」，中间夹着 n 个字节的回答 */
  const cmd = async (bytes: number[], n = 0, ms = 800, stage = 'sync'): Promise<Uint8Array> => {
    await link.write(Uint8Array.from([...bytes, EOP]));
    const r = await link.read(n + 2, ms);
    if (r.length < n + 2) throw new FlashError(stage, r.length ? '板子的回答只来了一半就断了' : '板子没有回答');
    if (r[0] !== INSYNC || r[n + 1] !== OK) throw new FlashError(stage, '板子回答的不是引导程序该说的话（可能选错了串口，或者波特率不对）');
    return r.slice(1, n + 1);
  };
  // 1. 复位，趁引导程序还在等的那一秒里和它对上话
  say('reset', '让板子复位，进入引导程序');
  let synced = false;
  for (let round = 0; round < 3 && !synced; round++) {
    await link.reset(); await link.read(64, 60);                                     // 复位那一下线上可能有杂字节，读掉
    for (let k = 0; k < 6 && !synced; k++) {
      say('sync', `和引导程序打招呼（第 ${round * 6 + k + 1} 次）`);
      await link.write(Uint8Array.from([SYNC, EOP])); const r = await link.read(2, 120);
      synced = r.length === 2 && r[0] === INSYNC && r[1] === OK;
    }
  }
  await link.read(64, 150);                                                          // 引导程序开头要闪几下灯（约 0.4 秒），这期间打的招呼可能攒着一起回：把多出来的回答读掉
  if (!synced) throw new FlashError('sync', '板子没有回应。常见原因：选的不是这块板子的串口；数据线只能充电不能传数据；别的程序（比如串口监视器）正占着这个串口；板子上没有引导程序。');
  // 2. 认一下芯片
  say('check', '读芯片的签名');
  const sig = await cmd([READ_SIGN], 3, 800, 'check');
  // Uno 用的是 ATmega328P（1e 95 0f）。兼容板上常见的还有 ATmega328（1e 95 14）和 ATmega328PB（1e 95 16）：同一族，同一份固件能跑
  const chip = sig[0] === 0x1e && sig[1] === 0x95 ? SAME_FAMILY[sig[2]] : undefined;
  if (!chip) throw new FlashError('check', `这块板子的芯片签名是 ${[...sig].map((x) => x.toString(16).padStart(2, '0')).join(' ')}，不是 Uno 用的 ATmega328 这一族（1e 95 0f）。这份固件是给 Uno 编的，烧进别的板子跑不了。`);
  say('check', `芯片是 ${chip}`);
  await cmd([ENTER], 0, 800, 'check');
  // 3. 一页一页写（每页 128 字节）
  const pages = Math.ceil(image.length / UNO.page), pageOf = (k: number) => { const p = new Uint8Array(UNO.page).fill(0xff); p.set(image.subarray(k * UNO.page, (k + 1) * UNO.page)); return p; };
  for (let k = 0; k < pages; k++) {
    say('write', `写入第 ${k + 1} / ${pages} 页`, k, pages);
    const word = (k * UNO.page) >> 1;                                                // 地址按「字」算（2 字节一个字）
    await cmd([LOAD_ADDRESS, word & 0xff, word >> 8], 0, 800, 'write');
    await cmd([PROG_PAGE, 0, UNO.page, 0x46, ...pageOf(k)], 0, 1500, 'write');
  }
  // 4. 读回来逐字节比
  for (let k = 0; k < pages; k++) {
    say('verify', `读回第 ${k + 1} / ${pages} 页，逐字节核对`, k, pages);
    const word = (k * UNO.page) >> 1;
    await cmd([LOAD_ADDRESS, word & 0xff, word >> 8], 0, 800, 'verify');
    const got = await cmd([READ_PAGE, 0, UNO.page, 0x46], UNO.page, 1500, 'verify'), want = pageOf(k);
    for (let i = 0; i < UNO.page; i++) if (got[i] !== want[i]) throw new FlashError('verify', `核对不上：地址 0x${(k * UNO.page + i).toString(16)} 写进去的是 ${want[i].toString(16)}，读回来是 ${got[i].toString(16)}。重新烧一次；还不行多半是芯片的存储器坏了。`);
  }
  // 5. 告诉引导程序完事了：它会让板子重启，去跑新程序
  say('run', '写完了，让板子重启去跑新程序', pages, pages);
  await cmd([LEAVE], 0, 800, 'run');
  return { bytes: image.length, pages };
}
