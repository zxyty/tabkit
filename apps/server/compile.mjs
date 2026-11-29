// 编译服务：页面把 Arduino 草图发过来，这里编成固件发回去。
//   node apps/server/compile.mjs      监听 127.0.0.1:5313（PORT 可改），页面开发服务器把 /compile 转发过来
// 只编译、不运行提交的代码；限制见 arduino.mjs。对外开放之前，建议再放进容器或单独的低权限账号里跑。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { compile, available, libraries, LIMITS } from './arduino.mjs';

const json = (res, code, o) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(o));
const PORT = +(process.env.PORT ?? 5313);
http.createServer(async (req, res) => {
  try {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/compile/info') return json(res, 200, { arduino: available(), limits: LIMITS, libraries: libraries() });
    // Uno 的引导程序（Optiboot）：Arduino AVR 核心自带的那份，给页面的「虚拟板子试烧」用。它不在本仓库里，从装好的核心里读
    if (p === '/compile/optiboot') { const f = path.join(process.env.ARDUINO_AVR ?? '/usr/share/arduino/hardware/arduino/avr', 'bootloaders/optiboot/optiboot_atmega328.hex'); if (!fs.existsSync(f)) return json(res, 404, { error: '没有装 Arduino AVR 核心' }); return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'max-age=3600' }).end(fs.readFileSync(f)); }
    if (p === '/compile/arduino' && req.method === 'POST') {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > LIMITS.sourceBytes * 2) return json(res, 413, { ok: false, errors: [], text: '草图太大了' }); chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(res, 400, { ok: false, errors: [], text: '请求不是 JSON' }); }
      return json(res, 200, await compile(body.source));
    }
    json(res, 404, { error: 'not found' });
  } catch (e) { try { json(res, 500, { ok: false, errors: [], text: String(e?.message ?? e).slice(0, 200) }); } catch {} }
}).listen(PORT, '127.0.0.1', () => console.log(`编译服务在 127.0.0.1:${PORT}，Arduino 工具链${available() ? '可用' : '没装'}`));
