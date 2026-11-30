// 倒车雷达 第 1 步：每 0.1 秒测一次距离，打印出来
const int TRIG = 7;        // 超声波模块的 Trig：从这只脚发「开始测」的信号
const int ECHO = 6;        // 超声波模块的 Echo：从这只脚读回波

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
}

void loop() {
  long cm = readCm();
  Serial.print("dist ");
  Serial.println(cm);
  delay(100);
}
