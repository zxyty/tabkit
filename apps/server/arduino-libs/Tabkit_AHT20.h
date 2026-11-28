// Tabkit_AHT20.h —— AHT20 温湿度传感器（I2C，地址 0x38）的小驱动，给 Arduino Uno 用。
// 接线：SDA 接 A4、SCL 接 A5、VIN 接 5V（或 3.3V）、GND 接 GND。
//
//   #include <Tabkit_AHT20.h>
//   TabkitAHT20 sensor;
//   void setup() { Serial.begin(9600); sensor.begin(); }
//   void loop() { float t, h; if (sensor.read(t, h)) { Serial.print(t); Serial.print(" C  "); Serial.println(h); } delay(2000); }
//
// 步骤照奥松 AHT20 产品手册 V1.1 第 5.4 节：上电等 40ms → 看状态里的校准位，没校准就发 0xBE 0x08 0x00
// → 发 0xAC 0x33 0x00 让它测一次 → 等 80ms → 读 7 个字节（状态、湿度和温度各 20 位、校验码）。
// 在真的 Uno 上也能用。Apache-2.0
#ifndef TABKIT_AHT20_H
#define TABKIT_AHT20_H
#include <Arduino.h>
#include <Wire.h>

class TabkitAHT20 {
 public:
  /** 找到传感器并做好准备。没应答（没接好、没供电）返回 false */
  bool begin() {
    Wire.begin(); delay(40);
    Wire.beginTransmission(0x38); if (Wire.endTransmission() != 0) return false;
    Wire.requestFrom((uint8_t)0x38, (uint8_t)1); uint8_t status = Wire.available() ? Wire.read() : 0;
    if (!(status & 0x08)) { Wire.beginTransmission(0x38); Wire.write((uint8_t)0xBE); Wire.write((uint8_t)0x08); Wire.write((uint8_t)0x00); Wire.endTransmission(); delay(10); }
    return true;
  }
  /** 测一次（要等 80 毫秒），温度（℃）和湿度（%）放进 t、h。传感器没应答、还在忙或者校验码不对返回 false */
  bool read(float &t, float &h) {
    Wire.beginTransmission(0x38); Wire.write((uint8_t)0xAC); Wire.write((uint8_t)0x33); Wire.write((uint8_t)0x00); if (Wire.endTransmission() != 0) return false;
    delay(80);
    uint8_t b[7]; if (Wire.requestFrom((uint8_t)0x38, (uint8_t)7) != 7) return false; for (uint8_t i = 0; i < 7; i++) b[i] = Wire.read();
    if (b[0] & 0x80) return false;                                   // 还在测
    uint8_t crc = 0xFF; for (uint8_t i = 0; i < 6; i++) { crc ^= b[i]; for (uint8_t k = 0; k < 8; k++) crc = (crc & 0x80) ? (uint8_t)((crc << 1) ^ 0x31) : (uint8_t)(crc << 1); }
    if (crc != b[6]) return false;
    uint32_t rh = ((uint32_t)b[1] << 12) | ((uint32_t)b[2] << 4) | (b[3] >> 4), rt = ((uint32_t)(b[3] & 0x0F) << 16) | ((uint32_t)b[4] << 8) | b[5];
    h = rh * 100.0 / 1048576.0; t = rt * 200.0 / 1048576.0 - 50.0;
    return true;
  }
};
#endif
