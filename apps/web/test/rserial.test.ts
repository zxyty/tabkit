// 真板串口监视里不碰页面的那一半：字节切成行（汉字、回车换行被切开也要接得上）、从程序里看出波特率、乱码判断
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LineSplitter, guessBaud, looksGarbled } from '../src/rserial.ts';

const enc = new TextEncoder(), CR = String.fromCharCode(13), LF = String.fromCharCode(10);

test('切行：一行被切在两块里、回车和换行被切开、一个汉字被切开，都接得上', () => {
  const s = new LineSplitter(), all: string[] = [];
  all.push(...s.feed(enc.encode('light 10'))); assert.deepEqual(all, []); assert.equal(s.pending, 'light 10');
  all.push(...s.feed(enc.encode('3' + CR))); assert.deepEqual(all, [], '只来了回车，换行可能在下一块'); assert.equal(s.pending, 'light 103');
  all.push(...s.feed(enc.encode(LF + 'light 104' + CR + LF + 'te'))); assert.deepEqual(all, ['light 103', 'light 104']); assert.equal(s.pending, 'te');
  const zh = enc.encode('mp ' + '温度 25' + LF); all.push(...s.feed(zh.slice(0, 4))); all.push(...s.feed(zh.slice(4)));
  assert.deepEqual(all, ['light 103', 'light 104', 'temp 温度 25']); assert.equal(s.pending, '');
});

test('切行：只用换行、只用回车换行、空行都对', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.feed(enc.encode('a' + LF + LF + 'b' + CR + LF)), ['a', '', 'b']);
});

test('波特率：从 Serial.begin 里读出来；没写就按 9600；MicroPython 的板子固定 115200', () => {
  assert.equal(guessBaud('void setup() { Serial.begin(115200); }', false), 115200);
  assert.equal(guessBaud('Serial . begin ( 57600 )', false), 57600);
  assert.equal(guessBaud('void setup() {}', false), 9600);
  assert.equal(guessBaud('print(1)', true), 115200);
});

test('乱码判断：正常的字（英文、数字、汉字）不算；速度不对时那种一串怪字符算；字太少不下结论', () => {
  assert.equal(looksGarbled(('light 103' + LF).repeat(6)), false);
  assert.equal(looksGarbled(('温度 25.3 度，湿度 60' + LF).repeat(4)), false);
  const junk = new TextDecoder().decode(Uint8Array.from({ length: 80 }, (_, i) => [0xf8, 0x00, 0x86, 0xe6, 0x18, 0x9e, 0xfe][i % 7]));
  assert.equal(looksGarbled(junk), true);
  assert.equal(looksGarbled('?' + String.fromCharCode(1, 2)), false);
});
