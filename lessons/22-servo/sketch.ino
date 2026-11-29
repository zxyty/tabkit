// 让舵机跟着旋钮转
#include <Servo.h>

Servo arm;
const int KNOB = A0;

void setup() {
  Serial.begin(9600);
  arm.attach(9);              // 信号从 9 号脚发出去
}

void loop() {
  int knob = analogRead(KNOB);   // 0–1023
  int angle = knob;
  arm.write(angle);              // 要的是 0–180 度
  Serial.print("knob ");
  Serial.println(knob);
  delay(100);
}
