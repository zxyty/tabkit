// 反应力比赛 第 2 步：一个人玩。信号灯亮了以后按下按钮，红灯亮；信号灯还没亮就按，算抢跑
const int SIGNAL = 8;      // 黄色信号灯接在 8 号脚
const int P1_BTN = 2;      // 按钮：一头接 2 号脚，另一头接地
const int P1_LED = 10;     // 红灯
const unsigned long WAITS[] = {2000, 3000, 1500, 2500};   // 每一轮等多久信号灯才亮（毫秒）。轮着用，让人猜不准
int turn = 0;              // 现在是第几轮

// 抢跑的人：他的灯快闪三下
void flash(int pin) {
  for (int i = 0; i < 3; i++) {
    digitalWrite(pin, HIGH); delay(100);
    digitalWrite(pin, LOW);  delay(100);
  }
}

void setup() {
  pinMode(SIGNAL, OUTPUT);
  pinMode(P1_LED, OUTPUT);
  pinMode(P1_BTN, INPUT_PULLUP);   // 用开发板里面自带的上拉电阻：没按时读到 HIGH，按下读到 LOW
}

void loop() {
  digitalWrite(SIGNAL, LOW);
  digitalWrite(P1_LED, LOW);

  // 等信号灯亮。这段时间里按了，就是抢跑：红灯闪三下，这一轮重来
  unsigned long t0 = millis();
  while (millis() - t0 < WAITS[turn % 4]) {
    if (digitalRead(P1_BTN) == LOW) { flash(P1_LED); return; }
  }
  turn++;

  digitalWrite(SIGNAL, HIGH);          // 信号灯亮：可以按了
  bool hit = false;
  t0 = millis();
  while (!hit && millis() - t0 < 3000) {          // 最多等 3 秒
    if (digitalRead(P1_BTN) == LOW) hit = true;
  }
  if (hit) digitalWrite(P1_LED, HIGH);
  delay(1500);
}
