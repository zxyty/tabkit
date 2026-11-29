// 红灯每秒闪一次；按一下按键，绿灯变一次
const int BUTTON = 2;   // 按键另一头接地
const int RED = 8;
const int GREEN = 9;

bool green = false;     // 绿灯现在亮不亮

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(RED, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  digitalWrite(RED, HIGH);
  delay(500);
  digitalWrite(RED, LOW);
  delay(500);

  if (digitalRead(BUTTON) == LOW) {   // 按下了吗？
    green = !green;
    digitalWrite(GREEN, green);
  }
}
