// 继电器每秒切换一次
void setup() {
  pinMode(7, OUTPUT);
}

void loop() {
  digitalWrite(7, HIGH);   // 开
  delay(1000);
  digitalWrite(7, LOW);    // 关
  delay(1000);
}
