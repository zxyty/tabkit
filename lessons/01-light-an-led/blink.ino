// 让 13 号引脚上的 LED 每秒闪一次
void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);   // 亮
  delay(500);
  digitalWrite(13, LOW);    // 灭
  delay(500);
}
