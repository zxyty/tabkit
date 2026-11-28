// 把一份 Arduino 草图编成 Uno（ATmega328P，16MHz）的固件。只编译，不运行。
// 需要 gcc-avr、avr-libc 和 Arduino AVR 核心（Debian：apt install gcc-avr avr-libc arduino-core-avr）。
// 核心库第一次用的时候编成一个静态库存起来，之后每次只编草图本身（约 1 秒）。
//
// 这里编的是别人提交的代码，所以：
//   · 草图不能引用服务器上的文件：#include 只许 <名字> 形式、不带 .. 、不以 / 开头；不许用引号形式；汇编里的 .incbin / .include 一律拒绝
//   · 限制大小、编译时间和同时编译的个数；编译器不经过 shell 启动，在一个用完就删的临时目录里跑
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const ARD = process.env.ARDUINO_AVR ?? '/usr/share/arduino/hardware/arduino/avr';
const CORE = path.join(ARD, 'cores/arduino'), VARIANT = path.join(ARD, 'variants/standard');
const CACHE = process.env.TABKIT_CACHE ?? path.join(os.homedir(), '.cache', 'tabkit');
// Arduino AVR 核心自带的库（Wire = I2C，SPI，EEPROM，SoftwareSerial）和 Tabkit 自己的几个只有头文件的小驱动（apps/server/arduino-libs）
const LIBDIR = path.join(ARD, 'libraries'), OWN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'arduino-libs');
const LIBS = { Wire: ['Wire.cpp', 'utility/twi.c'], SPI: ['SPI.cpp'], EEPROM: [], SoftwareSerial: ['SoftwareSerial.cpp'] };
const libSrc = (name) => path.join(LIBDIR, name, 'src');
export const libraries = () => [...Object.keys(LIBS).filter((n) => fs.existsSync(libSrc(n))).map((n) => n + '.h'), ...(fs.existsSync(OWN) ? fs.readdirSync(OWN).filter((f) => f.endsWith('.h')).sort() : [])];
const FLAGS = ['-Os', '-mmcu=atmega328p', '-DF_CPU=16000000L', '-DARDUINO=10819', '-DARDUINO_AVR_UNO', '-DARDUINO_ARCH_AVR', '-ffunction-sections', '-fdata-sections', `-I${CORE}`, `-I${VARIANT}`, ...Object.keys(LIBS).flatMap((n) => [`-I${libSrc(n)}`, `-I${path.join(libSrc(n), 'utility')}`]), `-I${OWN}`];
const CXX = ['-std=gnu++11', '-fno-exceptions', '-fno-threadsafe-statics', '-fpermissive'];
export const LIMITS = { sourceBytes: 64 * 1024, seconds: 25, concurrent: 2, queued: 8, flash: 32256, ram: 2048 };

export const available = () => fs.existsSync(path.join(CORE, 'Arduino.h')) && ['/usr/bin/avr-gcc', '/usr/local/bin/avr-gcc'].some((p) => fs.existsSync(p));

function run(cmd, args, cwd, seconds = LIMITS.seconds) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: { PATH: '/usr/bin:/bin:/usr/local/bin', LANG: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; p.stdout.on('data', (d) => { if (out.length < 20000) out += d; }); p.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
    const t = setTimeout(() => { p.kill('SIGKILL'); err += '\n编译超时'; }, seconds * 1000);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e.message) }); });
  });
}

let corePromise = null;
/** 核心库 → 一个 .a（按核心目录里的文件名和修改时间算指纹，核心更新了会重编） */
function coreLib() {
  return (corePromise ??= (async () => {
    const files = [...fs.readdirSync(CORE).filter((f) => /\.(c|cpp|S)$/.test(f)).sort().map((f) => path.join(CORE, f)), ...Object.entries(LIBS).flatMap(([n, list]) => list.map((f) => path.join(libSrc(n), f))).filter((f) => fs.existsSync(f))];
    const tag = crypto.createHash('sha1').update(FLAGS.join(' ') + files.map((f) => f + fs.statSync(f).mtimeMs).join()).digest('hex').slice(0, 12);
    const lib = path.join(CACHE, `arduino-core-${tag}.a`);
    if (fs.existsSync(lib)) return lib;
    fs.mkdirSync(CACHE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabkit-core-')), objs = [];
    try {
      for (const f of files) {
        const src = f, o = path.join(dir, path.relative(ARD, f).replace(/[\\/]/g, '_') + '.o');
        const r = f.endsWith('.cpp') ? await run('avr-g++', [...FLAGS, ...CXX, '-w', '-c', src, '-o', o], dir, 60) : await run('avr-gcc', [...FLAGS, '-std=gnu11', '-w', ...(f.endsWith('.S') ? ['-x', 'assembler-with-cpp'] : []), '-c', src, '-o', o], dir, 60);
        if (r.code !== 0) throw new Error(`核心库 ${path.basename(f)} 编不过：${r.err.slice(0, 300)}`);
        objs.push(o);
      }
      const tmp = lib + '.' + process.pid; const r = await run('avr-ar', ['rcs', tmp, ...objs], dir, 60);
      if (r.code !== 0) throw new Error('打包核心库失败：' + r.err.slice(0, 300));
      fs.renameSync(tmp, lib); return lib;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  })().catch((e) => { corePromise = null; throw e; }));
}

/** 草图能不能编：返回拒绝的原因，没问题返回 null */
export function refuse(source) {
  if (typeof source !== 'string' || !source.trim()) return '草图是空的';
  if (Buffer.byteLength(source) > LIMITS.sourceBytes) return `草图太大了（上限 ${LIMITS.sourceBytes / 1024}KB）`;
  if (/\.inc(bin|lude)\b/.test(source)) return '草图里不能用汇编的 .incbin / .include';
  if (/^\s*#\s*(include_next|embed|import)\b/m.test(source) || /__has_include/.test(source)) return '草图里不能用这种预处理指令';
  for (const m of source.matchAll(/^[ \t]*#[ \t]*include\b(.*)$/gm)) {
    const inc = /^[ \t]*<([A-Za-z0-9_.\/-]+)>[ \t]*(\/\/.*|\/\*.*)?$/.exec(m[1]);
    if (!inc || inc[1].includes('..') || inc[1].startsWith('/')) return `这一行 #include 不能用：${m[0].trim().slice(0, 80)}（只能 #include <库名.h>）`;
  }
  return null;
}

/** Arduino IDE 会替你在前面补上函数声明（所以函数可以先用后写）；这里做同样的事 */
function prototypes(source) {
  const bare = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, ''), out = [];
  for (const m of bare.matchAll(/^[ 	]*([A-Za-z_][\w \t\*&:<>,]*?[\s\*&])([A-Za-z_]\w*)[ \t]*\(([^;{}()]*)\)[ \t\r\n]*\{/gm)) {
    if (/^\s*(if|else|for|while|switch|return|do|class|struct|namespace|typedef|new|delete)\b/.test(m[1]) || ['if', 'for', 'while', 'switch', 'setup', 'loop'].includes(m[2]) || /\b(static|inline)\b/.test(m[1]) && false) continue;
    out.push(`${m[1].trim()} ${m[2]}(${m[3].replace(/\s*=[^,)]*/g, '').trim()});`);
  }
  return out.join(' ');
}

let active = 0; const waiting = [];
const slot = () => new Promise((resolve, reject) => { if (active < LIMITS.concurrent) { active++; resolve(); } else if (waiting.length >= LIMITS.queued) reject(new Error('编译服务正忙，等一会儿再试')); else waiting.push(resolve); });
const release = () => { const next = waiting.shift(); if (next) next(); else active--; };

const cache = new Map();
/** 编译。成功：{ ok, hex, flash, ram, ms }；失败：{ ok: false, errors: [{ line, text }], text } */
export async function compile(source) {
  const no = refuse(source); if (no) return { ok: false, errors: [], text: no };
  const key = crypto.createHash('sha1').update(source).digest('hex'); if (cache.has(key)) return cache.get(key);
  if (!available()) return { ok: false, errors: [], text: '服务器上没有装 Arduino 的编译工具（gcc-avr、avr-libc、arduino-core-avr）' };
  await slot();
  const t0 = Date.now(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabkit-ino-'));
  try {
    const lib = await coreLib();
    fs.writeFileSync(path.join(dir, 'sketch.cpp'), `#include <Arduino.h>\nvoid setup(); void loop(); ${prototypes(source)}\n#line 1 "sketch.ino"\n${source}\n`);
    const clean = (s) => s.split(dir + path.sep).join('').split(dir).join('').replace(new RegExp(ARD.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '<arduino>').slice(0, 4000);
    const fail = (r) => { const text = clean(r.err || r.out), errors = [...text.matchAll(/sketch\.ino:(\d+):(?:\d+:)?\s*(?:fatal )?error:\s*(.*)/g)].map((m) => ({ line: +m[1], text: m[2] })); return { ok: false, errors, text }; };
    let r = await run('avr-g++', [...FLAGS, ...CXX, '-Wall', '-Wno-unused-variable', '-c', 'sketch.cpp', '-o', 'sketch.o'], dir); if (r.code !== 0) return fail(r);
    r = await run('avr-gcc', [...FLAGS, '-Wl,--gc-sections', 'sketch.o', lib, '-o', 'sketch.elf', '-lm'], dir); if (r.code !== 0) return fail(r);
    r = await run('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', 'sketch.elf', 'sketch.hex'], dir); if (r.code !== 0) return fail(r);
    const size = (await run('avr-size', ['sketch.elf'], dir)).out.split('\n')[1]?.trim().split(/\s+/).map(Number) ?? [0, 0, 0];
    const flash = size[0] + size[1], ram = size[1] + size[2];
    if (flash > LIMITS.flash) return { ok: false, errors: [], text: `程序太大：${flash} 字节，Uno 的闪存只有 ${LIMITS.flash} 字节可用` };
    const out = { ok: true, hex: fs.readFileSync(path.join(dir, 'sketch.hex'), 'utf8'), flash, ram, ms: Date.now() - t0, warning: ram > LIMITS.ram * 0.75 ? `全局变量占了 ${ram} 字节内存（一共 ${LIMITS.ram}），留给运行时的不多了` : undefined };
    if (cache.size > 200) cache.delete(cache.keys().next().value); cache.set(key, out);
    return out;
  } catch (e) { return { ok: false, errors: [], text: String(e.message ?? e).slice(0, 400) }; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); release(); }
}
