// 整机验证：真的芯片 ROM + 官方 MicroPython 固件，从复位向量跑到交互提示符，再通过串口让它做和硬件有关的事。
// 需要 tools/get-esp32c3.sh 取回的两个文件（不在仓库里）；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Esp32C3, type PinState } from '../src/soc.ts';
import { Repl } from '../src/repl.ts';

const dir = new URL('../../../out/esp32c3/', import.meta.url), have = existsSync(new URL('micropython.bin', dir)) && existsSync(new URL('esp32c3_rev3_rom.elf', dir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const rom = have ? readFileSync(new URL('esp32c3_rev3_rom.elf', dir)) : new Uint8Array(), fw = have ? readFileSync(new URL('micropython.bin', dir)) : new Uint8Array();
function board(flash: Uint8Array = fw) {
  const soc = new Esp32C3({ rom, flash }), pins: Array<PinState & { t: number }> = [];
  soc.onPin = (p) => pins.push({ ...p, t: soc.time });
  const repl = new Repl(soc);
  return { soc, repl, pins };
}
const near = (x: number, want: number, tol: number, what: string) => assert.ok(Math.abs(x - want) <= tol, `${what} = ${x}，应该是 ${want} ± ${tol}`);

test('上电：ROM 打印启动信息、校验并装载引导程序，MicroPython 启动到提示符', { skip }, () => {
  const b = board();
  assert.ok(b.repl.boot(3), '3 秒内没有出现提示符：' + JSON.stringify(b.repl.log.slice(-300)));
  assert.match(b.repl.log, /ESP-ROM:esp32c3-api1-20210207/); assert.match(b.repl.log, /rst:0x1 \(POWERON\),boot:0xc \(SPI_FAST_FLASH_BOOT\)/);
  assert.doesNotMatch(b.repl.log, /SHA-256 comparison failed/, 'ROM 用硬件 SHA 校验引导程序应该通过');
  assert.match(b.repl.log, /MicroPython v1\.29\.0 on 2026-08-24; ESP32C3 module with ESP32-C3/);
  assert.ok(b.soc.time < 1, `启动用了 ${b.soc.time.toFixed(2)} 秒仿真时间`);
  console.log(`   启动到提示符：仿真时间 ${b.soc.time.toFixed(3)} 秒`);
});

test('解释器：算术、大整数、浮点、字符串、异常', { skip }, () => {
  const b = board(); b.repl.boot();
  assert.equal(b.repl.exec('print(6 * 7, 2 ** 100, 10 // 3, -7 % 3)').out, '42 1267650600228229401496703205376 3 2\n');
  assert.equal(b.repl.exec('import math\nprint("%.6f %.4f" % (math.pi, math.sqrt(2)))').out, '3.141593 1.4142\n');
  assert.equal(b.repl.exec('print(sorted([5, 3, 9, 1]), "-".join(reversed("abc")), {i: i * i for i in range(4)})').out, "[1, 3, 5, 9] c-b-a {0: 0, 1: 1, 2: 4, 3: 9}\n");
  const r = b.repl.exec('1 / 0'); assert.equal(r.ok, false); assert.match(r.err, /ZeroDivisionError/);
});

test('芯片信息：主频 160MHz，MAC 地址来自 eFuse', { skip }, () => {
  const b = board(); b.repl.boot();
  assert.equal(b.repl.exec('import machine, sys\nprint(machine.freq(), sys.platform, machine.unique_id().hex())').out, '160000000 esp32 7cdfa1a2b3c4\n');
});

test('GPIO 输出：Pin.value() 改变引脚电平', { skip }, () => {
  const b = board(); b.repl.boot(); b.pins.length = 0;
  assert.ok(b.repl.exec('from machine import Pin\np = Pin(5, Pin.OUT)\np.value(1)\np.value(0)\np.on()').ok);
  const g5 = b.pins.filter((p) => p.gpio === 5 && p.output);
  assert.deepEqual(g5.map((p) => p.level).filter((l, i, a) => i === 0 || l !== a[i - 1]), [0, 1, 0, 1].slice(g5[0]?.level === 1 ? 1 : 0));
});

test('延时准确：每 100 毫秒翻转一次引脚，量到的间隔是 100 毫秒', { skip }, () => {
  const b = board(); b.repl.boot(); b.pins.length = 0;
  assert.ok(b.repl.exec('from machine import Pin\nimport time\np = Pin(6, Pin.OUT, value=0)\nfor i in range(8):\n    p.value(not p.value())\n    time.sleep_ms(100)').ok);
  const edges = b.pins.filter((p) => p.gpio === 6 && p.output).filter((p, i, a) => i > 0 && p.level !== a[i - 1].level).map((p) => p.t);
  assert.ok(edges.length >= 7, `只看到 ${edges.length} 次翻转`);
  const gaps = edges.slice(1).map((t, i) => (t - edges[i]) * 1000);
  for (const g of gaps) near(g, 100, 1.5, '翻转间隔（毫秒）');
  const t = b.repl.exec('import time\na = time.ticks_us()\ntime.sleep_us(2500)\nprint(time.ticks_diff(time.ticks_us(), a))').out;
  near(+t, 2500, 200, 'sleep_us(2500) 实际过了（微秒）');
  console.log(`   翻转间隔（毫秒）：${gaps.map((g) => g.toFixed(2)).join(' ')}；sleep_us(2500) 量到 ${t.trim()} 微秒`);
});

test('GPIO 输入：外面把引脚拉高 / 拉低，程序读得到；下降沿触发中断', { skip }, () => {
  const b = board(); b.repl.boot();
  b.repl.exec('from machine import Pin\nbtn = Pin(4, Pin.IN, Pin.PULL_UP)');
  b.soc.setInput(4, 1); assert.equal(b.repl.exec('print(btn.value())').out, '1\n');
  b.soc.setInput(4, 0); assert.equal(b.repl.exec('print(btn.value())').out, '0\n');
  b.soc.setInput(4, 1);
  b.repl.exec('n = 0\ndef hit(pin):\n    global n\n    n += 1\nbtn.irq(hit, Pin.IRQ_FALLING)');
  for (let i = 0; i < 3; i++) { b.soc.setInput(4, 0); b.soc.run(0.02); b.soc.setInput(4, 1); b.soc.run(0.02); }
  assert.equal(b.repl.exec('print(n)').out, '3\n');
});

test('ADC：引脚上的电压越高读数越大', { skip }, () => {
  const b = board(); b.repl.boot();
  b.repl.exec('from machine import ADC, Pin\nadc = ADC(Pin(2), atten=ADC.ATTN_11DB)');
  const read = (v: number) => { b.soc.adcVolts[2] = v; return +b.repl.exec('print(adc.read())').out; };
  const r = [0, 0.5, 1.0, 2.0].map(read);
  assert.ok(r[0] < 60, `0V 读到 ${r[0]}`); assert.ok(r[0] < r[1] && r[1] < r[2] && r[2] < r[3], `读数应该递增：${r}`);
  near(r[2] / r[1], 2, 0.15, '1.0V 和 0.5V 的读数之比');
  console.log(`   0 / 0.5 / 1.0 / 2.0V 的原始读数：${r.join(' ')}`);
});

test('文件系统：写进闪存的文件，断电重启后还在', { skip }, () => {
  const b = board(); b.repl.boot();
  assert.ok(b.repl.exec('f = open("note.txt", "w")\nf.write("hello from tabkit\\n" * 20)\nf.close()\nimport os\nprint(os.listdir())').out.includes('note.txt'));
  const again = board(b.soc.flash);                                    // 同一块闪存，重新上电
  assert.ok(again.repl.boot());
  assert.doesNotMatch(again.repl.log, /Performing initial setup/, '第二次上电不应该再格式化');
  assert.equal(again.repl.exec('print(len(open("note.txt").read()), open("note.txt").readline())').out, '360 hello from tabkit\n\n');
});

test('main.py：上电自动运行，输出从串口出来', { skip }, () => {
  const b = board(); b.repl.boot();
  assert.ok(b.repl.exec('with open("main.py", "w") as f:\n    f.write("from machine import Pin\\nPin(7, Pin.OUT, value=1)\\nprint(\\"main.py ran\\")\\n")').ok);
  const again = board(b.soc.flash); assert.ok(again.repl.boot());
  assert.match(again.repl.log, /main\.py ran/); assert.ok(again.pins.some((p) => p.gpio === 7 && p.output && p.level === 1));
});

test('PWM（LEDC）：machine.PWM 设的频率和占空比，从引脚上看得到', { skip }, () => {
  const b = board(); b.repl.boot(); b.pins.length = 0;
  const r = b.repl.exec('from machine import Pin, PWM\npwm = PWM(Pin(6), freq=1000, duty_u16=16384)\nprint(pwm.freq(), pwm.duty_u16())');
  assert.ok(r.ok, r.err); assert.equal(r.out, '1000 16384\n');
  const last = () => b.pins.filter((p) => p.gpio === 6 && p.pwm).at(-1)!;
  assert.ok(last(), '没有看到 GPIO6 上的 PWM'); near(last().pwm!.freq, 1000, 5, 'PWM 频率'); near(last().pwm!.duty, 0.25, 0.005, '占空比');
  assert.ok(b.repl.exec('pwm.duty_u16(49152)\npwm.freq(5000)').ok); near(last().pwm!.freq, 5000, 25, 'PWM 频率'); near(last().pwm!.duty, 0.75, 0.005, '占空比');
  assert.ok(b.repl.exec('pwm.deinit()').ok);
  console.log(`   GPIO6：${last().pwm ? `${last().pwm!.freq.toFixed(0)}Hz ${(last().pwm!.duty * 100).toFixed(1)}%` : '已关闭'}`);
});

test('I2C：扫描总线找到 0x3C 的屏幕，整屏 1024 字节写进去和板子上画的一模一样', { skip }, async () => {
  const { Ssd1306 } = await import('../../devices/src/ssd1306.ts');
  const b = board(), oled = new Ssd1306(), seen: string[] = []; let frames = 0;
  oled.onFrame = () => { frames++; };
  b.soc.i2cDevice = (addr) => (addr === 0x3c ? oled : null);
  b.soc.onI2c = (e) => { if (e.ack) seen.push(`${e.addr.toString(16)}${e.read ? 'r' : 'w'}`); };
  b.repl.boot();
  assert.equal(b.repl.exec('from machine import I2C, Pin\ni2c = I2C(0, scl=Pin(7), sda=Pin(6), freq=400000)\nprint(i2c.scan())').out, '[60]\n');
  assert.deepEqual(b.soc.i2cPins(), { scl: 7, sda: 6 });
  const r = b.repl.exec([
    'import framebuf',
    'for c in (0xAE, 0x20, 0x00, 0x8D, 0x14, 0xAF):',
    '    i2c.writeto(0x3c, bytes([0x00, c]))',
    'buf = bytearray(1024)',
    'fb = framebuf.FrameBuffer(buf, 128, 64, framebuf.MONO_VLSB)',
    'fb.text("Hello, C3!", 0, 0, 1)',
    'fb.rect(0, 16, 128, 48, 1)',
    'fb.pixel(127, 63, 1)',
    'i2c.writeto(0x3c, bytes([0x00, 0x21, 0, 127, 0x22, 0, 7]))',
    'i2c.writeto(0x3c, b"\x40" + buf)',
    'print(sum(bin(x).count("1") for x in buf), buf[0], buf[1], i2c.readfrom(0x3c, 1)[0])',
  ].join('\n'));
  assert.ok(r.ok, r.err);
  const [lit, b0, b1, status] = r.out.trim().split(' ').map(Number);
  assert.ok(lit > 300, `板子上画了 ${lit} 个点`);
  assert.equal(oled.lit(), lit, '屏幕显存里亮的点数应该和板子上的一样'); assert.equal(oled.ram[0], b0); assert.equal(oled.ram[1], b1);
  assert.ok(oled.on && oled.pixel(127, 63) && oled.pixel(0, 16) && !oled.pixel(64, 40)); assert.equal(status, 0);
  assert.ok(frames >= 1 && seen.includes('3cw') && seen.includes('3cr'));
  // 把屏幕的前 8 行打出来看一眼
  for (let y = 0; y < 8; y++) console.log('   ' + Array.from({ length: 80 }, (_, x) => (oled.pixel(x, y) ? '#' : '.')).join(''));
});

test('Wi-Fi：乐鑫的协议栈能启动（射频校准、MAC 初始化）；周围没有热点时扫描结果是空的', { skip }, () => {
  const soc = new Esp32C3({ rom, flash: fw }), repl = new Repl(soc);
  assert.ok(repl.boot());
  const up = repl.exec('import network, binascii\nw = network.WLAN(network.STA_IF)\nprint(w.active(True), w.active(), binascii.hexlify(w.config("mac")).decode())', 5);
  assert.ok(up.ok, up.err); assert.equal(up.out.trim(), 'True True 7cdfa1a2b3c4');
  const t0 = soc.time, scan = repl.exec('print(w.scan())', 10), took = soc.time - t0;
  assert.ok(scan.ok, scan.err); assert.equal(scan.out.trim(), '[]');
  assert.ok(took > 1 && took < 5, `扫描用了 ${took.toFixed(2)} 秒（13 个信道，每个信道等一会儿）`);
  console.log(`   Wi-Fi 启动后 MAC 7c:df:a1:a2:b3:c4，扫描 ${took.toFixed(2)} 秒，结果 ${scan.out.trim()}`);
});

test('AES 加速器：MicroPython 的 cryptolib 走芯片的 AES 硬件（经 DMA），ECB 和 CBC 的结果和标准测试向量一致', { skip }, () => {
  const soc = new Esp32C3({ rom, flash: fw }), repl = new Repl(soc);
  assert.ok(repl.boot());
  const r = repl.exec([
    'import cryptolib, binascii',
    'key = bytes(range(16)); pt = binascii.unhexlify("00112233445566778899aabbccddeeff")',
    'ct = cryptolib.aes(key, 1).encrypt(pt)',                                  // 1 = ECB
    'print(binascii.hexlify(ct).decode(), binascii.hexlify(cryptolib.aes(key, 1).decrypt(ct)).decode())',
    'k2 = binascii.unhexlify("2b7e151628aed2a6abf7158809cf4f3c"); iv = bytes(range(16))',
    'p2 = binascii.unhexlify("6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51")',
    'c2 = cryptolib.aes(k2, 2, iv).encrypt(p2)',                               // 2 = CBC
    'print(binascii.hexlify(c2).decode(), cryptolib.aes(k2, 2, iv).decrypt(c2) == p2)',
  ].join('\n'), 5);
  assert.ok(r.ok, r.err);
  const [l1, l2] = r.out.trim().split('\n');
  assert.equal(l1, '69c4e0d86a7b0430d8cdb78070b4c55a 00112233445566778899aabbccddeeff');      // FIPS 197 附录 C.1
  assert.equal(l2, '7649abac8119b246cee98e9b12e9197d5086cb9b507219ee95db113a917678b2 True');  // NIST SP 800-38A F.2.1
  assert.deepEqual(soc.notes.filter((n) => /AES/.test(n)), []);
});
