// 感应垃圾桶 第 1 步：先试舵机。关 1 秒、开 1 秒，来回摆
#include <Servo.h>

Servo lid;                 // 带动桶盖的舵机
const int SERVO = 9;       // 舵机的信号线接在 9 号脚
const int CLOSED = 0;      // 盖子关着时舵机的角度
const int OPEN = 90;       // 盖子打开时舵机的角度

void setup() {
  lid.attach(SERVO);
}

void loop() {
  lid.write(CLOSED);
  delay(1000);
  lid.write(OPEN);
  delay(1000);
}
