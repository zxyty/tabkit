// 红绿灯 第 2 步：绿灯 2 秒 → 黄灯 1 秒 → 红灯 2 秒，一直轮下去
const int RED = 10;      // 红灯接在 10 号脚
const int YELLOW = 9;    // 黄灯接在 9 号脚
const int GREEN = 8;     // 绿灯接在 8 号脚

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  digitalWrite(GREEN, HIGH);  delay(2000);  digitalWrite(GREEN, LOW);
  digitalWrite(YELLOW, HIGH); delay(1000);  digitalWrite(YELLOW, LOW);
  digitalWrite(RED, HIGH);    delay(2000);  digitalWrite(RED, LOW);
}
