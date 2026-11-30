// 红绿灯 第 1 步：先让红灯亮 2 秒、灭 1 秒，一直重复
const int RED = 10;      // 红灯接在 10 号脚

void setup() {
  pinMode(RED, OUTPUT);
}

void loop() {
  digitalWrite(RED, HIGH);   // 亮
  delay(2000);
  digitalWrite(RED, LOW);    // 灭
  delay(1000);
}
