// 倒车雷达 第 5 步：程序和上一步一模一样，不用改。静音开关只靠接线接进来
const int TRIG = 7;        // 超声波模块的 Trig：从这只脚发「开始测」的信号
const int ECHO = 6;        // 超声波模块的 Echo：从这只脚读回波
const int GREEN = 10;      // 绿灯：还远
const int YELLOW = 9;      // 黄灯：有点近了
const int RED = 8;         // 红灯：太近了
const int BUZZER = 5;      // 蜂鸣器（经过三极管）
const int KNOB = A0;       // 旋钮：调「多近算太近」
int tick = 0;                // 数着第几次测量，用来让蜂鸣器一下一下地响

// 测一次距离，返回厘米数。0 表示没测到
long readCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);                // 10 微秒的触发脉冲
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long us = pulseIn(ECHO, HIGH, 30000UL);   // 回波高了多少微秒
  return (us + 29) / 58;                   // 声音来回两趟：每厘米约 58 微秒
}

void setup() {
  Serial.begin(9600);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(GREEN, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(RED, OUTPUT);
  pinMode(BUZZER, OUTPUT);
}

void loop() {
  long cm = readCm();
  int nearCm = map(analogRead(KNOB), 0, 1023, 10, 50);   // 旋钮定「太近」是多少厘米：10 到 50
  int farCm = nearCm + 40;                                // 再远 40 厘米以内算「有点近」
  Serial.print("dist ");
  Serial.print(cm);
  Serial.print(" near ");
  Serial.println(nearCm);
  bool tooNear = cm > 0 && cm < nearCm;
  bool near = cm >= nearCm && cm < farCm;
  digitalWrite(RED, tooNear ? HIGH : LOW);
  digitalWrite(YELLOW, near ? HIGH : LOW);
  digitalWrite(GREEN, cm >= farCm ? HIGH : LOW);
  tick++;
  bool beep = tooNear || (near && tick % 4 == 0);   // 太近：一直响；有点近：每 4 次响 1 次
  digitalWrite(BUZZER, beep ? HIGH : LOW);
  delay(100);
}
