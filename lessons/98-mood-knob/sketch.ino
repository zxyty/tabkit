// 调色氛围灯 第 3 步：拧旋钮换颜色
const int RED = 9;         // RGB 灯红色那只脚（经过电阻）
const int GREEN = 10;      // 绿色那只脚
const int BLUE = 11;       // 蓝色那只脚
const int KNOB = A0;       // 旋钮的中间脚

// 旋钮拧一圈，颜色从红慢慢变到绿，再从绿慢慢变到蓝。v 是旋钮的读数（0–1023）
void showColor(int v) {
  int r = 0, g = 0, b = 0;
  if (v < 512) {                 // 前半圈：红越来越少，绿越来越多
    r = map(v, 0, 511, 255, 0);
    g = 255 - r;
  } else {                       // 后半圈：绿越来越少，蓝越来越多
    g = map(v, 512, 1023, 255, 0);
    b = 255 - g;
  }
  analogWrite(RED, r);           // analogWrite：0 是不亮，255 是最亮，中间的数是半亮
  analogWrite(GREEN, g);
  analogWrite(BLUE, b);
}

void lightsOff() {
  analogWrite(RED, 0);
  analogWrite(GREEN, 0);
  analogWrite(BLUE, 0);
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(GREEN, OUTPUT);
  pinMode(BLUE, OUTPUT);
}

void loop() {
  showColor(analogRead(KNOB));
  delay(20);
}
