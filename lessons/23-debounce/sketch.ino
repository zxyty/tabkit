// 按一下，灯变一次
const int BUTTON = 2;   // 按键另一头接地
const int LED = 8;

bool last = HIGH;       // 上一次读到的：松开是 HIGH
bool on = false;        // 灯现在亮不亮

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
}

void loop() {
  bool now = digitalRead(BUTTON);
  if (now != last) {
    if (now == LOW) {             // 从高变低：刚按下
      on = !on;
      digitalWrite(LED, on);
    }
    last = now;
  }
}
