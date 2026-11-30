// 调色氛围灯 第 2 步：红 1 秒 → 绿 1 秒 → 蓝 1 秒 → 三种一起亮 1 秒（看上去是白色）
const int RED = 9;         // RGB 灯红色那只脚（经过电阻）
const int GREEN = 10;      // 绿色那只脚
const int BLUE = 11;       // 蓝色那只脚

void show(bool r, bool g, bool b) {
  digitalWrite(RED, r ? HIGH : LOW);
  digitalWrite(GREEN, g ? HIGH : LOW);
  digitalWrite(BLUE, b ? HIGH : LOW);
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(GREEN, OUTPUT);
  pinMode(BLUE, OUTPUT);
}

void loop() {
  show(true, false, false);  delay(1000);
  show(false, true, false);  delay(1000);
  show(false, false, true);  delay(1000);
  show(true, true, true);    delay(1000);
}
