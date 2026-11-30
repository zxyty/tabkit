// 调色氛围灯 第 1 步：先点亮红色。亮 1 秒，灭 1 秒
const int RED = 9;         // RGB 灯红色那只脚（经过电阻）

void setup() {
  pinMode(RED, OUTPUT);
}

void loop() {
  digitalWrite(RED, HIGH);
  delay(1000);
  digitalWrite(RED, LOW);
  delay(1000);
}
