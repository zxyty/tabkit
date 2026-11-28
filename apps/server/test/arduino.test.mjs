// 编译服务：真的把草图编出来，放到 Uno 的仿真里跑，看行为对不对；再看它拒不拒绝不该编的东西。没装工具链就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, refuse, available } from '../arduino.mjs';
import { Uno } from '../../../packages/mcu-avr/src/index.ts';

const skip = !available() && '没有 Arduino 工具链：apt install gcc-avr avr-libc arduino-core-avr';

test('编出来的固件能跑：闪灯的节奏、串口输出、先用后写的函数', { skip }, async () => {
  const r = await compile(`
    void setup() { pinMode(13, OUTPUT); Serial.begin(9600); Serial.println(twice(21)); }
    void loop() { digitalWrite(13, HIGH); delay(100); digitalWrite(13, LOW); delay(100); }
    int twice(int x) { return x * 2; }   // 写在后面也行：和 Arduino IDE 一样会自动补声明
  `);
  assert.equal(r.ok, true, r.text);
  assert.ok(r.flash > 500 && r.flash < 4000, `闪存占用 ${r.flash}`);
  const uno = new Uno(r.hex), ups = []; uno.onPin = (p) => { if (p.pin === 'D13' && p.level) ups.push(uno.time); };
  uno.runUntil(1.05);
  assert.equal(uno.serial.trim(), '42');
  assert.ok(ups.length >= 5 && ups.length <= 6, `1 秒里亮了 ${ups.length} 次`);
  assert.ok(Math.abs(ups[2] - ups[1] - 0.2) < 0.002, `周期 ${(ups[2] - ups[1]).toFixed(4)} 秒`);
  const again = await compile(`
    void setup() { pinMode(13, OUTPUT); Serial.begin(9600); Serial.println(twice(21)); }
    void loop() { digitalWrite(13, HIGH); delay(100); digitalWrite(13, LOW); delay(100); }
    int twice(int x) { return x * 2; }   // 写在后面也行：和 Arduino IDE 一样会自动补声明
  `);
  assert.equal(again, r, '同一份草图第二次直接用缓存');
  console.log(`   闪存 ${r.flash} 字节，内存 ${r.ram} 字节，编译 ${r.ms} 毫秒`);
});

test('写错了：报错带着草图里的行号，不带服务器上的路径', { skip }, async () => {
  const r = await compile('void setup() {\n  pinMode(13, OUTPUT)\n}\nvoid loop() { digitalWrit(13, HIGH); }\n');
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.line === 3 || e.line === 2), JSON.stringify(r.errors));
  assert.ok(r.errors.some((e) => e.line === 4 && /digitalWrit/.test(e.text)), JSON.stringify(r.errors));
  assert.ok(!/\/tmp\/|\/usr\/share|tabkit-ino/.test(r.text), r.text);
  console.log('   ' + r.errors.map((e) => `第 ${e.line} 行：${e.text}`).join('；'));
});

test('不该编的一律拒绝：读服务器上的文件、引号形式的 #include、太大的草图', async () => {
  for (const bad of [
    '#include "/etc/passwd"\nvoid setup(){} void loop(){}',
    '#include </etc/passwd>\nvoid setup(){} void loop(){}',
    '#include <../../../../etc/passwd>\nvoid setup(){} void loop(){}',
    '#include "secret.h"\nvoid setup(){} void loop(){}',
    'asm(".incbin \\"/etc/passwd\\"");\nvoid setup(){} void loop(){}',
    '__asm__(".include \\"/etc/hostname\\"");\nvoid setup(){} void loop(){}',
    '#if __has_include("/etc/passwd")\n#endif\nvoid setup(){} void loop(){}',
    '# include_next <stdio.h>\nvoid setup(){} void loop(){}',
    '',
    'void setup(){} void loop(){}\n' + '// x\n'.repeat(20000),
  ]) { assert.ok(refuse(bad), '应该被拒绝：' + bad.slice(0, 40)); assert.equal((await compile(bad)).ok, false); }
  for (const good of ['#include <Arduino.h>\n#include <avr/pgmspace.h>   // 常量表\nvoid setup(){} void loop(){}', '  #include <math.h>\nvoid setup(){} void loop(){}']) assert.equal(refuse(good), null, good);
});
