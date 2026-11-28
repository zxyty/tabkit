// 处理器核心的自检程序。每一项把结果搅进一个 32 位哈希，写到 0x10000008；
// 测试脚本用 JavaScript（大整数）独立算同样的东西来对。
#include <stdint.h>
#define OUT(v) (*(volatile uint32_t *)0x10000008 = (v))
#define IRQ_REQ (*(volatile uint32_t *)0x1000000c)      /* 写 n：外设拉高第 n 条中断线；n | 0x100：过一会儿再拉 */
#define IRQ_ACK (*(volatile uint32_t *)0x10000010)      /* 写 n：放下第 n 条中断线 */
/* 没有 C 库：编译器可能把循环换成这两个函数的调用 */
void *memcpy(void *d, const void *s, unsigned n) { uint8_t *a = d; const uint8_t *b = s; while (n--) *a++ = *b++; return d; }
void *memset(void *d, int c, unsigned n) { uint8_t *a = d; while (n--) *a++ = (uint8_t)c; return d; }
static uint32_t h;
static void mix(uint32_t v) { h = (h ^ v) * 16777619u; h ^= h >> 13; }
static uint32_t s = 2463534242u;
static uint32_t rnd(void) { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return s; }

static uint32_t arith(void) {
  h = 2166136261u;
  for (int i = 0; i < 4000; i++) {
    uint32_t a = rnd(), b = rnd();
    if ((i & 15) == 0) b = 0;
    if ((i & 15) == 1) { a = 0x80000000u; b = 0xffffffffu; }
    if ((i & 15) == 2) b = a;
    if ((i & 15) == 3) a &= 0xff;
    if ((i & 15) == 4) b = 1u << (b & 31);
    int32_t sa = (int32_t)a, sb = (int32_t)b; unsigned sh = b & 31;
    mix(a + b); mix(a - b); mix(a * b); mix(a ^ b); mix(a | b); mix(a & b);
    mix(a << sh); mix(a >> sh); mix((uint32_t)(sa >> sh));
    mix(sa < sb); mix(a < b); mix(sa >= sb); mix(a == b);
    /* volatile + 内联汇编：让这几条指令真的被执行，包括除零和溢出 */
    volatile int32_t va = sa, vb = sb; volatile uint32_t ua = a, ub = b;
    int32_t q, r, mh, mhsu; uint32_t uq, ur, mhu;
    __asm__ volatile("mulh %0, %1, %2" : "=r"(mh) : "r"(va), "r"(vb));
    __asm__ volatile("mulhu %0, %1, %2" : "=r"(mhu) : "r"(ua), "r"(ub));
    __asm__ volatile("mulhsu %0, %1, %2" : "=r"(mhsu) : "r"(va), "r"(ub));
    __asm__ volatile("div %0, %1, %2" : "=r"(q) : "r"(va), "r"(vb));
    __asm__ volatile("rem %0, %1, %2" : "=r"(r) : "r"(va), "r"(vb));
    __asm__ volatile("divu %0, %1, %2" : "=r"(uq) : "r"(ua), "r"(ub));
    __asm__ volatile("remu %0, %1, %2" : "=r"(ur) : "r"(ua), "r"(ub));
    mix((uint32_t)mh); mix(mhu); mix((uint32_t)mhsu); mix((uint32_t)q); mix((uint32_t)r); mix(uq); mix(ur);
    mix((uint32_t)(int32_t)(int8_t)a); mix((uint32_t)(int32_t)(int16_t)a); mix((uint8_t)b); mix((uint16_t)b);
  }
  return h;
}

static uint32_t crc32(const uint8_t *p, int n) {
  uint32_t c = 0xffffffffu;
  while (n--) { c ^= *p++; for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xedb88320u & -(c & 1)); }
  return ~c;
}

static const uint32_t K[64] = { 0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2 };
#define ROR(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
static void sha256(const uint8_t *msg, uint32_t len, uint32_t out[8]) {
  static uint8_t buf[256];
  uint32_t H[8] = { 0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19 };
  uint32_t n = 0;
  for (; n < len; n++) buf[n] = msg[n];
  buf[n++] = 0x80;
  while (n % 64 != 56) buf[n++] = 0;
  uint64_t bits = (uint64_t)len * 8;
  for (int i = 7; i >= 0; i--) buf[n++] = (uint8_t)(bits >> (i * 8));
  for (uint32_t o = 0; o < n; o += 64) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++) w[i] = (uint32_t)buf[o + i * 4] << 24 | (uint32_t)buf[o + i * 4 + 1] << 16 | (uint32_t)buf[o + i * 4 + 2] << 8 | buf[o + i * 4 + 3];
    for (int i = 16; i < 64; i++) {
      uint32_t s0 = ROR(w[i - 15], 7) ^ ROR(w[i - 15], 18) ^ (w[i - 15] >> 3), s1 = ROR(w[i - 2], 17) ^ ROR(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
    for (int i = 0; i < 64; i++) {
      uint32_t t1 = hh + (ROR(e, 6) ^ ROR(e, 11) ^ ROR(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
      uint32_t t2 = (ROR(a, 2) ^ ROR(a, 13) ^ ROR(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += hh;
  }
  for (int i = 0; i < 8; i++) out[i] = H[i];
}

static int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
static int op_add(int a, int b) { return a + b; }
static int op_sub(int a, int b) { return a - b; }
static int op_mul(int a, int b) { return a * b; }
static int op_xor(int a, int b) { return a ^ b; }
static int (*const OPS[4])(int, int) = { op_add, op_sub, op_mul, op_xor };
static uint32_t control(void) {
  h = 2166136261u; mix((uint32_t)fib(20));
  uint32_t acc = 7;
  for (int i = 0; i < 200; i++) {
    acc = (uint32_t)OPS[i & 3]((int)acc, i * 31 + 5);
    switch (i % 7) {
      case 0: acc += 3; break;
      case 1: acc ^= 0x55; break;
      case 2: acc -= (uint32_t)i; break;
      case 3: acc <<= 1; break;
      case 4: acc = (uint32_t)((int32_t)acc >> 1); break;
      case 5: acc = 0u - acc; break;
      default: acc += (uint32_t)((int32_t)acc >> 3);
    }
    mix(acc);
  }
  static int16_t tab[64]; static int8_t bt[64];
  for (int i = 0; i < 64; i++) { tab[i] = (int16_t)(i * 1021 - 30000); bt[i] = (int8_t)(i * 7 - 100); }
  int32_t sum = 0;
  for (int i = 0; i < 64; i++) sum += (int32_t)tab[i] * bt[63 - i];
  mix((uint32_t)sum);
  return h;
}

/* 异常和中断 */
static volatile uint32_t traps, last_cause, irq_seen;
uint32_t trap_handler(uint32_t cause, uint32_t epc) {
  traps++; last_cause = cause;
  if (cause & 0x80000000u) { irq_seen = irq_seen * 37 + (cause & 31); IRQ_ACK = cause & 31; return epc; }   /* 中断：回到被打断的指令 */
  uint16_t ins = *(uint16_t *)epc;
  return epc + ((ins & 3) == 3 ? 4 : 2);                                                                    /* 异常：跳过出事的那条指令 */
}
static uint32_t traps_test(void) {
  h = 2166136261u;
  __asm__ volatile("ecall"); mix(traps); mix(last_cause);
  __asm__ volatile(".word 0xffffffff"); mix(traps); mix(last_cause);            /* 非法指令 */
  __asm__ volatile("ebreak"); mix(traps); mix(last_cause);
  /* 全局中断关着时请求：不该进；打开以后立刻进 */
  IRQ_REQ = 5; __asm__ volatile("csrw mie, %0" : : "r"(1u << 5)); mix(traps); mix(irq_seen);
  __asm__ volatile("csrsi mstatus, 8"); __asm__ volatile("nop"); mix(traps); mix(irq_seen); mix(last_cause);
  /* 两条线同时来：号大的先进 */
  __asm__ volatile("csrci mstatus, 8"); __asm__ volatile("csrw mie, %0" : : "r"((1u << 5) | (1u << 17)));
  IRQ_REQ = 5; IRQ_REQ = 17;
  __asm__ volatile("csrsi mstatus, 8"); __asm__ volatile("nop"); __asm__ volatile("nop");
  mix(traps); mix(irq_seen);
  /* WFI：没有中断时停住，外设过一会儿拉线把它叫醒 */
  IRQ_REQ = 0x100 | 5; __asm__ volatile("wfi"); __asm__ volatile("nop"); mix(traps); mix(irq_seen);
  uint32_t ms; __asm__ volatile("csrr %0, mstatus" : "=r"(ms)); mix(ms & 0x1888);
  uint32_t isa; __asm__ volatile("csrr %0, misa" : "=r"(isa)); mix(isa);
  return h;
}

int main(void) {
  OUT(arith());
  static uint8_t data[1024];
  for (int i = 0; i < 1024; i++) data[i] = (uint8_t)(i * 131 + (i >> 3));
  OUT(crc32(data, 1024));
  uint32_t d[8];
  sha256((const uint8_t *)"Tabkit runs real firmware in the browser: RV32IMC", 49, d);
  for (int i = 0; i < 8; i++) OUT(d[i]);
  sha256(data, 200, d);
  for (int i = 0; i < 8; i++) OUT(d[i]);
  OUT(control()); OUT(traps_test());
  return 0x600d;
}
