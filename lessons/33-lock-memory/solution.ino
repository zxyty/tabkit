// 密码门锁 第 4 关：拔电重来也绕不过去（做完的样子，测试用）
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

int entered[4];                       // 这一组按了哪四个键
int n = 0;                            // 这一组已经按了几个

// 收满四个再一起比：四个全对才算对
bool codeRight() {
  for (int i = 0; i < 4; i++) {
    if (entered[i] != CODE[i]) return false;
  }
  return true;
}

bool isOpen = false;
unsigned long openedAt = 0;           // 门是什么时候开的

void openDoor() {
  latch.write(90);
  digitalWrite(GREEN, HIGH);
  isOpen = true;
  openedAt = millis();
}

void lockDoor() {
  latch.write(0);
  digitalWrite(GREEN, LOW);
  isOpen = false;
  n = 0;
}

int wrong = 0;                        // 连着输错了几组
bool locked = false;                  // 是不是锁死了
unsigned long lockedAt = 0;

void startLockout() {
  locked = true;
  lockedAt = millis();
  digitalWrite(RED, HIGH);
}

// 错的次数存在 EEPROM 的第 0 格：变了才写
void saveWrong() {
  EEPROM.update(0, wrong);
}

void setup() {
  for (int i = 0; i < 3; i++) pinMode(KEYS[i], INPUT_PULLUP);
  pinMode(GREEN, OUTPUT);
  pinMode(RED, OUTPUT);
  latch.attach(LATCH);
  latch.write(0);
  wrong = EEPROM.read(0);             // 上次错到第几次了
  if (wrong == 255) wrong = 0;        // 全新的芯片每一格都是 255
  if (wrong >= 3) startLockout();     // 上次就是锁死的：接着锁
}

void loop() {
  int key = readKey();

  if (isOpen) {
    if (key >= 0 || millis() - openedAt >= 2000) lockDoor();
    return;
  }
  if (locked) {                       // 锁死的 3 秒里按什么都不理
    if (millis() - lockedAt >= 3000) {
      locked = false;
      wrong = 0;
      saveWrong();
      n = 0;
      digitalWrite(RED, LOW);
    }
    return;
  }
  if (key < 0) return;

  entered[n] = key;
  n++;
  if (n == 4) {
    n = 0;
    if (codeRight()) {
      wrong = 0;                      // 开了门，之前错的不算了
      saveWrong();
      openDoor();
    } else {
      wrong++;
      saveWrong();
      if (wrong >= 3) startLockout();
    }
  }
}
