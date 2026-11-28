// 倒车雷达：近于 20 厘米亮红灯
const int TRIG = 7;
const int ECHO = 6;
const int LAMP = 9;

void setup() {
  Serial.begin(9600);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LAMP, OUTPUT);
}

void loop() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);                // 10 微秒的触发脉冲
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long us = pulseIn(ECHO, HIGH, 30000UL);   // 回波高了多少微秒
  long cm = us / 29;                       // 换算成厘米
  Serial.print("dist ");
  Serial.println(cm);
  digitalWrite(LAMP, (cm > 0 && cm < 20) ? HIGH : LOW);
  delay(100);
}
