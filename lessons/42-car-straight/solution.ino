// 避障小车 第 1 关：两个轮子一起往前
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

void setup() {
  pinMode(L_A, OUTPUT); pinMode(L_B, OUTPUT);
  pinMode(R_A, OUTPUT); pinMode(R_B, OUTPUT);
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  drive(150, 150);               // 两个轮子都往前，中等速度
}

void loop() {
}
