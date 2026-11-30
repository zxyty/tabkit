// 倒车雷达 第 2 步：远了绿灯，有点近黄灯，太近红灯
const int TRIG = 7;        // 超声波模块的 Trig：从这只脚发「开始测」的信号
const int ECHO = 6;        // 超声波模块的 Echo：从这只脚读回波
const int GREEN = 10;      // 绿灯：还远
const int YELLOW = 9;      // 黄灯：有点近了
const int RED = 8;         // 红灯：太近了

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
}

void loop() {
  long cm = readCm();
  const int nearCm = 20;     // 20 厘米以内：太近
  const int farCm = 60;      // 60 厘米以内：有点近
  Serial.print("dist ");
  Serial.println(cm);
  bool tooNear = cm > 0 && cm < nearCm;
  bool near = cm >= nearCm && cm < farCm;
  digitalWrite(RED, tooNear ? HIGH : LOW);
  digitalWrite(YELLOW, near ? HIGH : LOW);
  digitalWrite(GREEN, cm >= farCm ? HIGH : LOW);
  delay(100);
}
