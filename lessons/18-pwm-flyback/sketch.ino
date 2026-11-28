// 马达先全速转 2 秒，再慢速转 2 秒
const int MOTOR = 9;
const int SLOW = 128;   // analogWrite 的范围是 0–255

void setup() {
  pinMode(MOTOR, OUTPUT);
}

void loop() {
  analogWrite(MOTOR, 255);    // 全速
  delay(2000);
  analogWrite(MOTOR, SLOW);   // 慢速
  delay(2000);
}
