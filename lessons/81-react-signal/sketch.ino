// 反应力比赛 第 1 步：只有信号灯。等一会儿，亮 1 秒，再等一会儿……每次等的时间不一样
const int SIGNAL = 8;      // 黄色信号灯接在 8 号脚
const unsigned long WAITS[] = {2000, 3000, 1500, 2500};   // 每一轮等多久信号灯才亮（毫秒）。轮着用，让人猜不准
int turn = 0;              // 现在是第几轮

void setup() {
  pinMode(SIGNAL, OUTPUT);
}

void loop() {
  digitalWrite(SIGNAL, LOW);
  delay(WAITS[turn % 4]);
  turn++;
  digitalWrite(SIGNAL, HIGH);
  delay(1000);
}
