// 门铃：按住按键，蜂鸣器嘀嘀地响
const int BUTTON = 2;   // 按键另一头接地
const int BUZZ = 9;     // 经过三极管控制蜂鸣器

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(BUZZ, OUTPUT);
}

void loop() {
  if (digitalRead(BUTTON) == HIGH) {   // 按下了吗？
    digitalWrite(BUZZ, HIGH);
    delay(200);
    digitalWrite(BUZZ, LOW);
    delay(200);
  } else {
    digitalWrite(BUZZ, LOW);
  }
}
