// 避障小车 第 4 关：太近了要先倒车
const int L_A = 5, L_B = 6;      // 左轮驱动板的两个输入
const int R_A = 9, R_B = 10;     // 右轮驱动板的两个输入
const int TRIG = 7, ECHO = 8;    // 车头的超声波

// 一个轮子：speed 是 -255 到 255，正的往前，负的往后，0 是停
void wheel(int a, int b, int speed) {
  if (speed >= 0) {
    analogWrite(a, speed);
    digitalWrite(b, LOW);
  } else {
    digitalWrite(a, LOW);
    analogWrite(b, -speed);
  }
}

void drive(int left, int right) {
  wheel(L_A, L_B, left);
  wheel(R_A, R_B, -right);       // 右轮的马达是对着装的：要它往前滚，得反着转
}

// 车头前面有多远（厘米）；量不到返回 0
long distance() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long us = pulseIn(ECHO, HIGH, 30000UL);
  return us / 58;                // 声音走了来回
}

void setup() {
  pinMode(L_A, OUTPUT); pinMode(L_B, OUTPUT);
  pinMode(R_A, OUTPUT); pinMode(R_B, OUTPUT);
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
}

bool turning = false;            // 是不是正在躲

void loop() {
  long cm = distance();
  if (cm > 0 && cm < 8) {                    // 太近了，转不开：先倒车
    drive(-150, -150);
    delay(400);
    return;
  }
  if (cm > 0 && cm < 20) turning = true;     // 前面不到 20 厘米：开始躲
  if (cm == 0 || cm > 35) turning = false;   // 前面空出 35 厘米以上：躲完了
  if (turning) {
    drive(150, -150);            // 左轮往前、右轮往后：原地往右转
  } else {
    drive(150, 150);
  }
  delay(60);
}
