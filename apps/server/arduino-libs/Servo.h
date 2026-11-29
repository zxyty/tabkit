// Servo.h —— 舵机库。用法和 Arduino 官方的 Servo 库一样（attach / write / writeMicroseconds / read / detach），
// 这里是随 Tabkit 带的一份精简实现：最多 4 个舵机，只支持 Uno（ATmega328P，16MHz）。
//
//   #include <Servo.h>
//   Servo arm;
//   void setup() { arm.attach(9); }
//   void loop() { arm.write(0); delay(1000); arm.write(180); delay(1000); }
//
// 和官方库一样占用定时器 1：用了它以后，9 和 10 两只脚的 analogWrite（PWM）不能用。
// 原理：定时器 1 每 0.5 微秒数一下；每 20 毫秒一轮，轮到哪个舵机就把它的脚拉高，过了它要的脉冲宽度再拉低。Apache-2.0
#ifndef Servo_h
#define Servo_h
#include <Arduino.h>
#include <avr/interrupt.h>

#define TABKIT_MAX_SERVOS 4
#define MIN_PULSE_WIDTH 544      // 0 度对应的脉冲宽度（微秒）
#define MAX_PULSE_WIDTH 2400     // 180 度
#define DEFAULT_PULSE_WIDTH 1500

struct TabkitServoSlot { volatile uint8_t pin; volatile uint16_t ticks; volatile bool on; };
static TabkitServoSlot tabkitServoSlots[TABKIT_MAX_SERVOS];
static volatile int8_t tabkitServoNow = -1;
static uint8_t tabkitServoCount = 0;

ISR(TIMER1_COMPA_vect) {
  if (tabkitServoNow < 0) TCNT1 = 0;                                                                   // 新的一轮从 0 开始数
  else if (tabkitServoNow < (int8_t)tabkitServoCount && tabkitServoSlots[tabkitServoNow].on) digitalWrite(tabkitServoSlots[tabkitServoNow].pin, LOW);
  tabkitServoNow++;
  if (tabkitServoNow < (int8_t)tabkitServoCount) {
    OCR1A = TCNT1 + tabkitServoSlots[tabkitServoNow].ticks;
    if (tabkitServoSlots[tabkitServoNow].on) digitalWrite(tabkitServoSlots[tabkitServoNow].pin, HIGH);
  } else {
    OCR1A = ((unsigned)TCNT1 + 8 < 40000u) ? 40000u : TCNT1 + 8;                                       // 等到满 20 毫秒
    tabkitServoNow = -1;
  }
}

class Servo {
 public:
  Servo() : _index(255), _min(MIN_PULSE_WIDTH), _max(MAX_PULSE_WIDTH) {}
  /** 把这个舵机接到一只脚上。可以给出 0 度和 180 度对应的脉冲宽度（微秒）。返回它是第几个；满了返回 255 */
  uint8_t attach(int pin, int min = MIN_PULSE_WIDTH, int max = MAX_PULSE_WIDTH) {
    if (_index == 255) { if (tabkitServoCount >= TABKIT_MAX_SERVOS) return 255; _index = tabkitServoCount++; tabkitServoSlots[_index].ticks = DEFAULT_PULSE_WIDTH * 2; }
    _min = min; _max = max; pinMode(pin, OUTPUT);
    uint8_t s = SREG; cli(); tabkitServoSlots[_index].pin = pin; tabkitServoSlots[_index].on = true; SREG = s;
    if (!(TIMSK1 & _BV(OCIE1A))) { TCCR1A = 0; TCCR1B = _BV(CS11); TCNT1 = 0; TIFR1 |= _BV(OCF1A); TIMSK1 |= _BV(OCIE1A); }   // 8 分频：每 0.5 微秒数一下
    return _index;
  }
  /** 不再给它发脉冲（舵机不再出力） */
  void detach() { if (_index != 255) tabkitServoSlots[_index].on = false; }
  bool attached() { return _index != 255 && tabkitServoSlots[_index].on; }
  /** 转到多少度（0–180）。和官方库一样：小于 544 的数当角度（超过 180 按 180 算），544 起当成脉冲宽度（微秒） */
  void write(int value) { if (value < MIN_PULSE_WIDTH) { value = constrain(value, 0, 180); value = map(value, 0, 180, _min, _max); } writeMicroseconds(value); }
  void writeMicroseconds(int us) { if (_index == 255) return; us = constrain(us, _min, _max); uint8_t s = SREG; cli(); tabkitServoSlots[_index].ticks = (uint16_t)us * 2; SREG = s; }
  /** 上一次让它转到的角度 */
  int read() { return map(readMicroseconds(), _min, _max, 0, 180); }
  int readMicroseconds() { if (_index == 255) return 0; uint8_t s = SREG; cli(); uint16_t t = tabkitServoSlots[_index].ticks; SREG = s; return t / 2; }

 private:
  uint8_t _index; int _min, _max;
};
#endif
