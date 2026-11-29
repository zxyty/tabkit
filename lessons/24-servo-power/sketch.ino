// 四个舵机一起摆
#include <Servo.h>

Servo arm[4];
const int PINS[4] = {3, 5, 6, 9};

void all(int angle) {
  for (int i = 0; i < 4; i++) arm[i].write(angle);
}

void setup() {
  for (int i = 0; i < 4; i++) arm[i].attach(PINS[i]);
}

void loop() {
  all(30);
  delay(700);
  all(150);
  delay(700);
}
