// 密码学工具对着公开的标准测试向量核一遍
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha1, hmacSha1, pmkFromPassword, prf, aesEncrypt, aesDecrypt, aesWrap, aesUnwrap } from '../src/wpa.ts';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex'), un = (s: string) => Uint8Array.from(Buffer.from(s.replace(/\s/g, ''), 'hex')), txt = (s: string) => new TextEncoder().encode(s);

test('SHA-1（FIPS 180 的例子）和 HMAC-SHA1（RFC 2202）', () => {
  assert.equal(hex(sha1(txt('abc'))), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(hex(sha1(txt('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))), '84983e441c3bd26ebaae4aa1f95129e5e54670f1');
  assert.equal(hex(hmacSha1(new Uint8Array(20).fill(0x0b), txt('Hi There'))), 'b617318655057264e28bc0b6fb378c8ef146be00');
  assert.equal(hex(hmacSha1(txt('Jefe'), txt('what do ya want for nothing?'))), 'effcdf6ae5eb2fa2d27416d5f184df9c259a7c79');
  assert.equal(hex(hmacSha1(new Uint8Array(80).fill(0xaa), txt('Test Using Larger Than Block-Size Key - Hash Key First'))), 'aa4ae5e15272d00e95705637ce8a3b55ed402112');
});

test('密码 → 主密钥（IEEE 802.11 附录里的例子）', () => {
  assert.equal(hex(pmkFromPassword('password', 'IEEE')), 'f42c6fc52df0ebef9ebb4b90b38a5f902e83fe1b135a70e23aed762e9710a12e');
  assert.equal(hex(pmkFromPassword('ThisIsAPassword', 'ThisIsASSID')), '0dc0d6eb90555ed6419756b9a15ec3e3209b63df707dd508d14581f8982721af');
});

test('PRF（IEEE 802.11 附录里的例子）', () => {
  assert.equal(hex(prf(new Uint8Array(20).fill(0x0b), 'prefix', txt('Hi There'), 64)), 'bcd4c650b30b9684951829e0d75f9d54b862175ed9f00606e17d8da35402ffee75df78c3d31e0f889f012120c0862beb67753e7439ae242edb8373698356cf5a');
});

test('AES-128（FIPS 197 的例子）和密钥封装（RFC 3394）', () => {
  const key = un('000102030405060708090a0b0c0d0e0f'), plain = un('00112233445566778899aabbccddeeff');
  assert.equal(hex(aesEncrypt(key, plain)), '69c4e0d86a7b0430d8cdb78070b4c55a');
  assert.equal(hex(aesDecrypt(key, un('69c4e0d86a7b0430d8cdb78070b4c55a'))), hex(plain));
  const wrapped = aesWrap(key, plain);
  assert.equal(hex(wrapped), '1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5');
  assert.equal(hex(aesUnwrap(key, wrapped)!), hex(plain)); wrapped[3] ^= 1; assert.equal(aesUnwrap(key, wrapped), null);
});
