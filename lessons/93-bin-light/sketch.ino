// 感应垃圾桶 第 3 步：盖子开着的时候，绿灯亮
#include <Servo.h>

Servo lid;                 // 带动桶盖的舵机
const int SERVO = 9;       // 舵机的信号线接在 9 号脚
const int TRIG = 7;        // 超声波模块的 Trig
const int ECHO = 6;        // 超声波模块的 Echo
const int LIGHT = 4;       // 绿灯：盖子开着的时候亮
const int CLOSED = 0;      // 盖子关着时舵机的角度
const int OPEN = 90;       // 盖子打开时舵机的角度
unsigned long closeAt = 0; // 到这个时刻就把盖子关上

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
  lid.attach(SERVO);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LIGHT, OUTPUT);
}

void loop() {
  long cm = readCm();
  Serial.print("dist ");
  Serial.println(cm);
  if (cm > 0 && cm < 15) closeAt = millis() + 2000;        // 手在 15 厘米以内：从现在起再开 2 秒
  bool open = millis() < closeAt;
  lid.write(open ? OPEN : CLOSED);
  digitalWrite(LIGHT, open ? HIGH : LOW);
  delay(100);
}
