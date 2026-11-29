// 按一下，灯变一次（已经带消抖）
const int BUTTON = 2;   // 按键另一头接地
const int LED = 7;

bool last = HIGH;
bool on = false;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
}

void loop() {
  bool now = digitalRead(BUTTON);
  if (now != last) {
    delay(20);
    now = digitalRead(BUTTON);
    if (last == HIGH && now == LOW) {
      on = !on;
      digitalWrite(LED, on);
    }
    last = now;
  }
}
