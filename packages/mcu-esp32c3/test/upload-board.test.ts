// 传文件之前认板子、看空间：对面是一块照着原始 REPL 的规矩回答的「假板子」，好摆出真板子上不容易碰到的情况
// （给别的芯片编的 MicroPython、很老的版本、文件系统满了、只读）。真固件上的那一遍在 upload.test.ts。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadFiles, enterRaw, boardInfo, UploadError, type ReplLink } from '../src/upload.ts';

const C = (n: number) => String.fromCharCode(n), CRLF = C(13) + C(10);
/** answer(code) 给出这段代码打印的字；抛错就当成板子上报错 */
function fakeBoard(answer: (code: string) => string) {
  let out = '', inbox = '', raw = false; const dec = new TextDecoder();
  const link: ReplLink = {
    async write(d) {
      for (const ch of dec.decode(d)) {
        if (ch === C(1)) { raw = true; inbox = ''; out += 'raw REPL; CTRL-B to exit' + CRLF + '>'; }
        else if (ch === C(2)) raw = false;
        else if (ch === C(3)) inbox = '';
        else if (ch === C(4)) { if (raw) { let o = '', e = ''; try { o = answer(inbox); } catch (x: any) { e = 'Traceback (most recent call last):' + CRLF + x.message + CRLF; } out += 'OK' + o + C(4) + e + C(4) + '>'; } inbox = ''; }
        else if (raw) inbox += ch;
      }
    },
    async until(text) { if (!out.includes(text)) return null; const s = out; out = ''; return s; },
    flush() { out = ''; }, async wait() {},
  };
  return link;
}
const uname = (machine: string, free: number, release = '1.29.0') => `micropython|${release}|${machine}|${free}` + CRLF;

test('认板子：板上是给别的芯片编的 MicroPython，照实报出来；问不出来的老版本不拦', async () => {
  const s3 = fakeBoard((c) => (c.includes('os.uname') ? uname('ESP32S3 module (spiram) with ESP32S3', 6000000, '1.24.1') : ''));
  await enterRaw(s3);
  assert.deepEqual(await boardInfo(s3), { impl: 'micropython', release: '1.24.1', machine: 'ESP32S3 module (spiram) with ESP32S3', free: 6000000 });
  const old = fakeBoard((c) => { if (c.includes('os.uname')) throw new Error("AttributeError: 'module' object has no attribute 'uname'"); return c.includes('os.stat') ? '9' + CRLF : ''; });
  await enterRaw(old); assert.equal(await boardInfo(old), null);
  const r = await uploadFiles(old, { 'main.py': 'print(1)' + C(10) });
  assert.equal(r.board, null); assert.equal(r.bytes, 9, '认不出板子也照样把文件放进去');
});

test('空间不够：文件明显放不下的时候先说，不写到一半才失败；板子上报的错原样带出来', async () => {
  const full = fakeBoard((c) => (c.includes('os.uname') ? uname('ESP32C3 module with ESP32C3', 1000) : ''));
  await assert.rejects(uploadFiles(full, { 'main.py': ('x = 1' + C(10)).repeat(2000) }), (e: any) => e instanceof UploadError && e.stage === 'room' && /只剩 1000 字节/.test(e.message));
  const ro = fakeBoard((c) => { if (c.includes('os.uname')) return uname('ESP32C3 module with ESP32C3', 900000); if (c.startsWith('f=open')) throw new Error('OSError: [Errno 30] EROFS'); return ''; });
  await assert.rejects(uploadFiles(ro, { 'main.py': 'print(1)' + C(10) }), (e: any) => e instanceof UploadError && /EROFS/.test(e.message));
});

test('写进去的大小和要写的不一样：报出来，不当成成功', async () => {
  const short = fakeBoard((c) => (c.includes('os.uname') ? uname('ESP32C3 module with ESP32C3', 900000) : c.includes('os.stat') ? '3' + CRLF : ''));
  await assert.rejects(uploadFiles(short, { 'main.py': 'print(12345)' + C(10) }), (e: any) => e instanceof UploadError && e.stage === 'check' && /写进去是 3 字节/.test(e.message));
});
