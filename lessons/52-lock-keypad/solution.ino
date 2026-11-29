// 密码门锁 第 5 关：换成 4×4 键盘
#include <Servo.h>
#include <EEPROM.h>

const int ROWS[4] = {A0, A1, A2, A3};  // 键盘的行线 R1–R4（模拟脚也能当普通的数字脚用）
const int COLS[4] = {5, 4, 3, 2};      // 键盘的列线 C1–C4（照实际接的线：C1 在 5 号脚）
const char KEYMAP[4][4] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};
const char CODE[4] = {'2', '5', '8', '0'};   // 密码：2580（键盘中间那一列，从上到下）
const int GREEN = 7;                  // 绿灯：门开着
const int RED = 8;                    // 红灯：锁死了
const int LATCH = 9;                  // 舵机当门闩：0 度锁着，90 度开着

Servo latch;

// 现在按着哪个键；没有就是 0。一次只把一根行线接低，别的都松开
char scan() {
  char found = 0;
  for (int r = 0; r < 4; r++) {
    pinMode(ROWS[r], OUTPUT);
    digitalWrite(ROWS[r], LOW);
    for (int c = 0; c < 4; c++) {
      if (digitalRead(COLS[c]) == LOW) found = KEYMAP[r][c];
    }
    pinMode(ROWS[r], INPUT_PULLUP);
    if (found) return found;
  }
  return 0;
}

char lastKey = 0;

// 刚按下了哪个键；没有就是 0。带消抖，按住不放只算一次。认到一个键就往串口报一声，方便查
char readKey() {
  char k = scan();
  if (k == lastKey) return 0;
  delay(20);
  k = scan();
  if (k == lastKey) return 0;
  lastKey = k;
  if (k) {
    Serial.print("key ");
    Serial.println(k);
  }
  return k;
}

char entered[4];                      // 这一组按了哪四个键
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
  for (int i = 0; i < 4; i++) pinMode(ROWS[i], INPUT_PULLUP);
  for (int i = 0; i < 4; i++) pinMode(COLS[i], INPUT_PULLUP);
  Serial.begin(9600);
  pinMode(GREEN, OUTPUT);
  pinMode(RED, OUTPUT);
  latch.attach(LATCH);
  latch.write(0);
  wrong = EEPROM.read(0);             // 上次错到第几次了
  if (wrong == 255) wrong = 0;        // 全新的芯片每一格都是 255
  if (wrong >= 3) startLockout();     // 上次就是锁死的：接着锁
}

void loop() {
  char key = readKey();

  if (isOpen) {
    if (key || millis() - openedAt >= 2000) lockDoor();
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
  if (!key) return;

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
