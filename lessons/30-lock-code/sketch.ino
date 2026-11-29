// 密码门锁 第 1 关：按对顺序才开门
#include <Servo.h>
#include <EEPROM.h>

const int KEYS[3] = {2, 3, 4};        // 按键 A、B、C，另一头接地
const int CODE[4] = {0, 2, 1, 0};     // 密码：A、C、B、A（0 是 A，1 是 B，2 是 C）
const int GREEN = 7;                  // 绿灯：门开着
const int RED = 8;                    // 红灯：锁死了
const int LATCH = 9;                  // 舵机当门闩：0 度锁着，90 度开着

Servo latch;
bool last[3] = {HIGH, HIGH, HIGH};

// 刚按下了哪个键：0、1、2；没有就是 -1。带消抖
int readKey() {
  for (int i = 0; i < 3; i++) {
    bool now = digitalRead(KEYS[i]);
    if (now != last[i]) {
      delay(20);
      now = digitalRead(KEYS[i]);
      bool pressed = (last[i] == HIGH && now == LOW);
      last[i] = now;
      if (pressed) return i;
    }
  }
  return -1;
}

int pos = 0;                          // 密码按对到第几位了

void openDoor() {
  latch.write(90);
  digitalWrite(GREEN, HIGH);
}

void setup() {
  for (int i = 0; i < 3; i++) pinMode(KEYS[i], INPUT_PULLUP);
  pinMode(GREEN, OUTPUT);
  pinMode(RED, OUTPUT);
  latch.attach(LATCH);
  latch.write(0);
}

void loop() {
  int key = readKey();
  if (key < 0) return;

  if (key == CODE[pos]) {             // 这一位按对了，往前走一位
    pos++;
    if (pos == 4) {
      openDoor();
      pos = 0;
    }
  }
}
