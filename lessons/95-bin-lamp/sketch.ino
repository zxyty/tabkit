// 感应垃圾桶 第 5 步：程序和上一步一模一样，不用改。桶里的照明灯只靠接线接进来
#include <Servo.h>

Servo lid;                 // 带动桶盖的舵机
const int SERVO = 9;       // 舵机的信号线接在 9 号脚
const int TRIG = 7;        // 超声波模块的 Trig
const int ECHO = 6;        // 超声波模块的 Echo
const int LIGHT = 4;       // 绿灯：盖子开着的时候亮
const int BUTTON = 2;      // 手动按钮：一头接 2 号脚，另一头接地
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
  pinMode(BUTTON, INPUT_PULLUP);   // 用开发板里面自带的上拉电阻：没按时读到 HIGH，按下读到 LOW
}

void loop() {
  long cm = readCm();
  Serial.print("dist ");
  Serial.println(cm);
  if (cm > 0 && cm < 15) closeAt = millis() + 2000;        // 手在 15 厘米以内：从现在起再开 2 秒
  if (digitalRead(BUTTON) == LOW) closeAt = millis() + 3000;   // 按了按钮：从现在起开 3 秒
  bool open = millis() < closeAt;
  lid.write(open ? OPEN : CLOSED);
  digitalWrite(LIGHT, open ? HIGH : LOW);
  delay(100);
}
