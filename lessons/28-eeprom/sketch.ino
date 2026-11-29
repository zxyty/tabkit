// 数一数按了几下，从串口打印出来
#include <EEPROM.h>

const int BUTTON = 2;   // 按键另一头接地
byte count = 0;         // 按了几下
bool last = HIGH;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  Serial.begin(9600);
  Serial.println("ready");
}

void loop() {
  bool now = digitalRead(BUTTON);
  if (now != last) {
    delay(20);
    now = digitalRead(BUTTON);
    if (last == HIGH && now == LOW) {
      count++;
      Serial.print("count ");
      Serial.println(count);
    }
    last = now;
  }
}
