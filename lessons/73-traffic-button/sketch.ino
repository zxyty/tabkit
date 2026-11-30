// 红绿灯 第 3 步：平时一直是绿灯。有人按了按钮，过 1 秒变黄灯，再变红灯让行人过，然后回到绿灯
const int RED = 10;      // 红灯接在 10 号脚
const int YELLOW = 9;    // 黄灯接在 9 号脚
const int GREEN = 8;     // 绿灯接在 8 号脚
const int BUTTON = 2;    // 按钮一头接 2 号脚，另一头接地
const int YELLOW_MS = 1000;   // 黄灯亮多久（毫秒）
const int RED_MS = 3000;      // 红灯亮多久，也就是行人过街的时间

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);   // 用开发板里面自带的上拉电阻：没按时读到 HIGH，按下读到 LOW
  digitalWrite(GREEN, HIGH);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {   // 有人按了
    delay(1000);
    digitalWrite(GREEN, LOW);   digitalWrite(YELLOW, HIGH);  delay(YELLOW_MS);
    digitalWrite(YELLOW, LOW);  digitalWrite(RED, HIGH);     delay(RED_MS);
    digitalWrite(RED, LOW);     digitalWrite(GREEN, HIGH);
  }
}
