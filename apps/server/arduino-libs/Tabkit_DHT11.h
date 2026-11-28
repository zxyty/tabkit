// Tabkit_DHT11.h —— DHT11 温湿度传感器（一根数据线）的小驱动，给 Arduino Uno 用。
// 接线（3 脚的模块）：VCC 接 5V、GND 接 GND、DATA 接任意一只数字脚。
//
//   #include <Tabkit_DHT11.h>
//   TabkitDHT11 dht(2);              // 数据线接在 2 号脚
//   void setup() { Serial.begin(9600); }
//   void loop() { float t, h; if (dht.read(t, h)) { Serial.print(t); Serial.print(" C  "); Serial.println(h); } delay(2000); }
//
// 它怎么说话：板子先把线拉低 20 毫秒叫它，松开；它回 80 微秒低、80 微秒高，然后一位一位发 40 位：
// 每一位先低 50 微秒，接着高 26–28 微秒算 0、高 70 微秒算 1。最后一个字节是前四个字节的和，用来核对。
// 注意（产品手册）：读到的是它上一次测量的结果；隔了很久再读，要连读两次（隔 2 秒以上）才是现在的值。
// 在真的 Uno 上也能用。Apache-2.0
#ifndef TABKIT_DHT11_H
#define TABKIT_DHT11_H
#include <Arduino.h>

class TabkitDHT11 {
 public:
  explicit TabkitDHT11(uint8_t pin) : _pin(pin) {}
  /** 读一次：温度（℃）和湿度（%）放进 t、h。传感器没回应、时间对不上或者校验和不对返回 false */
  bool read(float &t, float &h) {
    uint8_t d[5] = { 0, 0, 0, 0, 0 };
    pinMode(_pin, OUTPUT); digitalWrite(_pin, LOW); delay(20);
    pinMode(_pin, INPUT_PULLUP);
    if (!waitFor(LOW, 200)) return false;                    // 它把线拉低：听到了
    if (!waitFor(HIGH, 200) || !waitFor(LOW, 200)) return false;
    for (uint8_t i = 0; i < 40; i++) {
      if (!waitFor(HIGH, 150)) return false;
      unsigned long t0 = micros();
      if (!waitFor(LOW, 200)) return false;
      if (micros() - t0 > 45) d[i / 8] |= 1 << (7 - i % 8);    // 高电平超过 45 微秒算 1
    }
    if ((uint8_t)(d[0] + d[1] + d[2] + d[3]) != d[4]) return false;
    h = d[0] + d[1] * 0.1; t = d[2] + (d[3] & 0x7F) * 0.1; if (d[3] & 0x80) t = -t;
    return true;
  }

 private:
  uint8_t _pin;
  bool waitFor(uint8_t level, unsigned int us) { unsigned long t0 = micros(); while (digitalRead(_pin) != level) if (micros() - t0 > us) return false; return true; }
};
#endif
