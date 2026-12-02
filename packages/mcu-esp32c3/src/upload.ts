// 把程序和驱动文件传进板子上 MicroPython 的文件系统（真板子经浏览器串口，测试里经仿真板子的串口）。
// 和 mpremote 用的是同一套「原始 REPL」：Ctrl-C 打断 → Ctrl-A 进原始模式 → 发一段代码 → Ctrl-D 执行 → 板子回 "OK" + 输出 + \x04 + 报错 + \x04 + ">"。
// 这个文件不碰浏览器，也不碰仿真器：对面是谁由 ReplLink 决定。

/** 一条串口线。真板子：浏览器的 Web Serial；测试：仿真里的 ESP32-C3 */
export interface ReplLink {
  write(data: Uint8Array): Promise<void>;
  /** 等到收到的字里出现 text，返回到目前为止收到的全部字并清空；ms 毫秒内没等到返回 null */
  until(text: string, ms: number): Promise<string | null>;
  /** 丢掉已经收到、还没取走的字 */
  flush(): void;
  wait(ms: number): Promise<void>;
}
/** 板子上的 MicroPython 自己报的：哪个实现、哪个版本、给哪种芯片编的、文件系统还空着多少字节 */
export interface PyBoard { impl: string; release: string; machine: string; free: number }
export interface UploadProgress { stage: 'enter' | 'board' | 'file' | 'check' | 'restart'; board?: PyBoard; text: string; name?: string; done?: number; total?: number }
export class UploadError extends Error { stage: string; constructor(stage: string, message: string) { super(message); this.stage = stage; } }

const enc = new TextEncoder();
/** 一段字节写成 Python 的 bytes 字面量。全部用 \xNN：不用操心引号、反斜杠、汉字和换行 */
export const pyBytes = (b: Uint8Array) => "b'" + Array.from(b, (x) => '\\x' + x.toString(16).padStart(2, '0')).join('') + "'";
/** 板子上的文件名只收简单的：字母、数字、点、横线、下划线（不带目录） */
export const okName = (name: string) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,40}$/.test(name);

/** 在原始 REPL 里执行一段代码，返回它打印的字。板子上报错就抛出来 */
async function exec(link: ReplLink, code: string, ms = 5000): Promise<string> {
  link.flush();
  const data = enc.encode(code);
  for (let i = 0; i < data.length; i += 64) { await link.write(data.subarray(i, i + 64)); await link.wait(4); }      // 115200 没有流控：一次塞太多，板子那头的缓冲会溢出
  await link.write(Uint8Array.of(4));
  const got = await link.until('\x04>', ms);
  if (got == null) throw new UploadError('exec', '板子没有回答（等了 ' + ms / 1000 + ' 秒）');
  const at = got.indexOf('OK'); if (at < 0) throw new UploadError('exec', '板子没有确认收到：' + JSON.stringify(got.slice(-80)));
  const [out, err = ''] = got.slice(at + 2).split('\x04');
  if (err.trim()) throw new UploadError('exec', '板子上出错：' + err.trim().split(/\r?\n/).pop());
  return out;
}

/** 打断正在跑的程序，进原始 REPL。板子刚上电还在启动、或者程序正卡在联网里，都可能第一次进不去：多试几次 */
export async function enterRaw(link: ReplLink, tries = 4): Promise<void> {
  for (let k = 0; k < tries; k++) {
    await link.write(enc.encode('\r\x03')); await link.wait(80); await link.write(enc.encode('\x03')); await link.wait(120);
    link.flush(); await link.write(enc.encode('\r\x01'));
    if (await link.until('raw REPL; CTRL-B to exit\r\n>', 1500) != null) return;
  }
  throw new UploadError('enter', '板子没有进入传文件的模式。板子上是不是还没有 MicroPython？先刷一次固件。');
}

/** 已经在原始 REPL 里：问板子它是谁、还有多少地方。问不出来（很老的版本、没有文件系统）返回 null，不拦着后面 */
export async function boardInfo(link: ReplLink): Promise<PyBoard | null> {
  try {
    const code = ['import sys,os', 'u=os.uname()', 'try:', " s=os.statvfs('/')", ' fr=s[0]*s[3]', 'except:', ' fr=-1', "print(sys.implementation.name,u.release,u.machine,fr,sep='|')"].join(String.fromCharCode(10));
    const out = (await exec(link, code)).trim().split('|');
    return out.length === 4 ? { impl: out[0], release: out[1], machine: out[2], free: +out[3] } : null;
  } catch { return null; }
}

/** 把几个文件写进板子，逐个核对大小，然后让板子重启去跑 main.py。files：文件名 → 内容 */
export async function uploadFiles(link: ReplLink, files: Record<string, string>, onProgress: (p: UploadProgress) => void = () => {}): Promise<{ files: number; bytes: number; board: PyBoard | null }> {
  for (const name of Object.keys(files)) if (!okName(name)) throw new UploadError('name', `文件名 ${JSON.stringify(name)} 不能用：只能是字母、数字、点、横线、下划线`);
  onProgress({ stage: 'enter', text: '打断板子上正在跑的程序，进入传文件的模式' });
  await enterRaw(link);
  const board = await boardInfo(link), need = Object.values(files).reduce((n, t) => n + enc.encode(t).length, 0);
  if (board) onProgress({ stage: 'board', board, text: `板子上是 ${board.impl === 'micropython' ? 'MicroPython' : board.impl} ${board.release}（${board.machine}）` });
  // 同名的旧文件会被盖掉、腾出地方，所以这里只拦明显放不下的
  if (board && board.free >= 0 && board.free + 4096 < need) throw new UploadError('room', `板子的文件系统只剩 ${board.free} 字节，这几个文件要 ${need} 字节，放不下。先删掉板子上不用的文件，或者重新刷一次固件。`);
  let bytes = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = enc.encode(text), CH = 96;
    await exec(link, `f=open(${JSON.stringify(name)},'wb')`);
    for (let i = 0; i < data.length; i += CH) { await exec(link, `f.write(${pyBytes(data.subarray(i, i + CH))})`); onProgress({ stage: 'file', name, done: Math.min(data.length, i + CH), total: data.length, text: `写 ${name}：${Math.min(data.length, i + CH)} / ${data.length} 字节` }); }
    await exec(link, 'f.close()');
    const size = +(await exec(link, `import os\nprint(os.stat(${JSON.stringify(name)})[6])`)).trim();
    if (size !== data.length) throw new UploadError('check', `${name} 写进去是 ${size} 字节，应该是 ${data.length} 字节`);
    onProgress({ stage: 'check', name, text: `${name} 写好了，板子上的大小核对一致（${data.length} 字节）` });
    bytes += data.length;
  }
  onProgress({ stage: 'restart', text: '让板子重启，去跑新的 main.py' });
  await link.write(Uint8Array.of(2)); await link.wait(60); link.flush(); await link.write(Uint8Array.of(4));      // Ctrl-B 回普通模式，Ctrl-D 软重启
  return { files: Object.keys(files).length, bytes, board };
}
