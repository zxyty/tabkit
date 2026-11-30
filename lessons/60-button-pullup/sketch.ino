// 按住按键，灯亮；松开，灯灭
const int BUTTON = 2;   // 按键一头接 2 号脚，另一头接地
const int LED = 9;

void setup() {
  pinMode(BUTTON, INPUT);
  pinMode(LED, OUTPUT);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {   // 按下时 2 号脚被按键接到地，读到 LOW
    digitalWrite(LED, HIGH);
  } else {
    digitalWrite(LED, LOW);
  }
}
