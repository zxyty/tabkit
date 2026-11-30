// 调色氛围灯 第 5 步：天黑了才亮。按钮和旋钮照常管用
const int RED = 9;         // RGB 灯红色那只脚（经过电阻）
const int GREEN = 10;      // 绿色那只脚
const int BLUE = 11;       // 蓝色那只脚
const int KNOB = A0;       // 旋钮的中间脚
const int BUTTON = 2;      // 按钮：一头接 2 号脚，另一头接地
const int SENSOR = A1;     // 光敏电阻和 10kΩ 电阻中间那一点：越亮读数越大
bool lampOn = true;         // 灯现在是开着还是关着
bool wasDown = false;       // 上一次看按钮时，它是不是按着的
bool dark = false;          // 现在天黑了没有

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
  pinMode(BUTTON, INPUT_PULLUP);   // 用开发板里面自带的上拉电阻：没按时读到 HIGH，按下读到 LOW
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  if (down && !wasDown) lampOn = !lampOn;   // 刚按下去的那一下：开变关，关变开
  wasDown = down;
  int light = analogRead(SENSOR);
  if (light < 350) dark = true;             // 暗到这个程度才算天黑
  if (light > 450) dark = false;            // 亮到这个程度才算天亮；中间留一段，免得在临界点上一闪一闪
  if (lampOn && dark) showColor(analogRead(KNOB));
  else lightsOff();
  delay(20);
}
