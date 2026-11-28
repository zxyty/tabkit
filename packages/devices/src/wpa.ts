// WPA2-个人版（密码）握手要用到的几样密码学工具，照标准写的同步实现（仿真在后台线程里一步步跑，用不了浏览器的异步接口）：
// SHA-1、HMAC-SHA1、PBKDF2（密码 → 主密钥）、802.11 的 PRF（主密钥 + 两个随机数 → 会话密钥）、AES-128 和 AES 密钥封装（RFC 3394）。
// 只用于虚拟热点，没有做防侧信道之类的处理，不要拿去做真的安全用途。
type Bytes = Uint8Array | number[];

export function sha1(msg: Bytes): Uint8Array {
  const ml = msg.length, n = ((ml + 8) >> 6) + 1, w = new Uint32Array(n * 16);
  for (let i = 0; i < ml; i++) w[i >> 2] |= msg[i] << (24 - (i & 3) * 8);
  w[ml >> 2] |= 0x80 << (24 - (ml & 3) * 8); w[n * 16 - 1] = ml * 8; w[n * 16 - 2] = Math.floor(ml / 0x20000000);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0; const x = new Uint32Array(80);
  for (let b = 0; b < n; b++) {
    for (let i = 0; i < 16; i++) x[i] = w[b * 16 + i];
    for (let i = 16; i < 80; i++) { const v = x[i - 3] ^ x[i - 8] ^ x[i - 14] ^ x[i - 16]; x[i] = (v << 1) | (v >>> 31); }
    let a = h0, bb = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (bb & c) | (~bb & d) : i < 40 ? bb ^ c ^ d : i < 60 ? (bb & c) | (bb & d) | (c & d) : bb ^ c ^ d, k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (((a << 5) | (a >>> 27)) + f + e + k + x[i]) | 0; e = d; d = c; c = (bb << 30) | (bb >>> 2); bb = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + bb) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  const out = new Uint8Array(20); [h0, h1, h2, h3, h4].forEach((h, i) => { out[i * 4] = h >>> 24; out[i * 4 + 1] = (h >>> 16) & 255; out[i * 4 + 2] = (h >>> 8) & 255; out[i * 4 + 3] = h & 255; });
  return out;
}
export function hmacSha1(key: Bytes, msg: Bytes): Uint8Array {
  let k = Uint8Array.from(key); if (k.length > 64) k = sha1(k);
  const ipad = new Uint8Array(64 + msg.length), opad = new Uint8Array(84);
  for (let i = 0; i < 64; i++) { ipad[i] = (k[i] ?? 0) ^ 0x36; opad[i] = (k[i] ?? 0) ^ 0x5c; }
  ipad.set(msg, 64); opad.set(sha1(ipad), 64);
  return sha1(opad);
}
/** 密码 + 网络名 → 256 位主密钥（PMK）：PBKDF2-HMAC-SHA1，4096 轮 */
export function pmkFromPassword(password: string, ssid: string): Uint8Array {
  const pw = new TextEncoder().encode(password), salt = new TextEncoder().encode(ssid), out = new Uint8Array(40);
  for (let block = 1; block <= 2; block++) {
    let u = hmacSha1(pw, [...salt, 0, 0, 0, block]); const t = Uint8Array.from(u);
    for (let i = 1; i < 4096; i++) { u = hmacSha1(pw, u); for (let j = 0; j < 20; j++) t[j] ^= u[j]; }
    out.set(t, (block - 1) * 20);
  }
  return out.subarray(0, 32);
}
/** 802.11 的 PRF：HMAC-SHA1(key, 标签 ‖ 0 ‖ 数据 ‖ 计数) 一段段接起来 */
export function prf(key: Bytes, label: string, data: Bytes, bytes: number): Uint8Array {
  const out: number[] = [], a = [...new TextEncoder().encode(label), 0, ...data];
  for (let i = 0; out.length < bytes; i++) out.push(...hmacSha1(key, [...a, i]));
  return Uint8Array.from(out.slice(0, bytes));
}

// ── AES-128（只要加密方向和解封装用的解密方向）──
const SBOX = new Uint8Array(256), INV = new Uint8Array(256);
{ let p = 1, q = 1; do { p = p ^ ((p << 1) & 255) ^ (p & 0x80 ? 0x1b : 0); q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09; const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4)); SBOX[p] = (x ^ 0x63) & 255; } while (p !== 1); SBOX[0] = 0x63; for (let i = 0; i < 256; i++) INV[SBOX[i]] = i; }
const xt = (a: number) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 255;
const mul = (a: number, b: number) => { let r = 0; for (; b; b >>= 1, a = xt(a)) if (b & 1) r ^= a; return r; };
function expand(key: Bytes): Uint8Array {
  const w = new Uint8Array(176); w.set(key.slice(0, 16) as any);
  for (let i = 16, rc = 1; i < 176; i += 4) {
    let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
    if (i % 16 === 0) { t = [SBOX[t[1]] ^ rc, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]; rc = xt(rc); }
    for (let j = 0; j < 4; j++) w[i + j] = w[i - 16 + j] ^ t[j];
  }
  return w;
}
export function aesEncrypt(key: Bytes, block: Bytes): Uint8Array {
  const w = expand(key), s = Uint8Array.from(block);
  const add = (r: number) => { for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]; };
  add(0);
  for (let r = 1; r <= 10; r++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    const t = Uint8Array.from(s); for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) s[c * 4 + row] = t[((c + row) & 3) * 4 + row];
    if (r < 10) for (let c = 0; c < 4; c++) { const a = s.slice(c * 4, c * 4 + 4); for (let i = 0; i < 4; i++) s[c * 4 + i] = xt(a[i]) ^ (xt(a[(i + 1) & 3]) ^ a[(i + 1) & 3]) ^ a[(i + 2) & 3] ^ a[(i + 3) & 3]; }
    add(r);
  }
  return s;
}
export function aesDecrypt(key: Bytes, block: Bytes): Uint8Array {
  const w = expand(key), s = Uint8Array.from(block);
  const add = (r: number) => { for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]; };
  add(10);
  for (let r = 9; r >= 0; r--) {
    const t = Uint8Array.from(s); for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) s[((c + row) & 3) * 4 + row] = t[c * 4 + row];
    for (let i = 0; i < 16; i++) s[i] = INV[s[i]];
    add(r);
    if (r > 0) for (let c = 0; c < 4; c++) { const a = s.slice(c * 4, c * 4 + 4); for (let i = 0; i < 4; i++) s[c * 4 + i] = mul(a[i], 14) ^ mul(a[(i + 1) & 3], 11) ^ mul(a[(i + 2) & 3], 13) ^ mul(a[(i + 3) & 3], 9); }
  }
  return s;
}
/** AES 密钥封装（RFC 3394）：热点用它把组密钥加密后放进握手的第 3 条消息 */
export function aesWrap(kek: Bytes, plain: Bytes): Uint8Array {
  const n = plain.length / 8, r = Uint8Array.from(plain); let a = new Uint8Array(8).fill(0xa6);
  for (let j = 0; j < 6; j++) for (let i = 0; i < n; i++) {
    const b = aesEncrypt(kek, [...a, ...r.subarray(i * 8, i * 8 + 8)]), t = n * j + i + 1;
    a = b.slice(0, 8); a[7] ^= t & 255; a[6] ^= (t >> 8) & 255; r.set(b.subarray(8), i * 8);
  }
  return Uint8Array.from([...a, ...r]);
}
export function aesUnwrap(kek: Bytes, wrapped: Bytes): Uint8Array | null {
  const n = wrapped.length / 8 - 1, r = Uint8Array.from(wrapped.slice(8) as any); let a = Uint8Array.from(wrapped.slice(0, 8) as any);
  for (let j = 5; j >= 0; j--) for (let i = n - 1; i >= 0; i--) {
    const t = n * j + i + 1; a[7] ^= t & 255; a[6] ^= (t >> 8) & 255;
    const b = aesDecrypt(kek, [...a, ...r.subarray(i * 8, i * 8 + 8)]); a = b.slice(0, 8); r.set(b.subarray(8), i * 8);
  }
  return a.every((x) => x === 0xa6) ? r : null;
}
