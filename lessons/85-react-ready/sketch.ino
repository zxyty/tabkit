// 反应力比赛 第 5 步：程序和上一步一模一样，不用改。「预备」灯只靠接线接进来
const int SIGNAL = 8;      // 黄色信号灯接在 8 号脚
const int P1_BTN = 2;      // 一号选手的按钮：一头接 2 号脚，另一头接地
const int P1_LED = 10;     // 一号选手的红灯
const int P2_BTN = 3;      // 二号选手的按钮：一头接 3 号脚，另一头接地
const int P2_LED = 11;     // 二号选手的蓝灯
const int BUZZER = 6;      // 蜂鸣器（经过三极管）接在 6 号脚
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
  pinMode(P2_LED, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  pinMode(P1_BTN, INPUT_PULLUP);   // 用开发板里面自带的上拉电阻：没按时读到 HIGH，按下读到 LOW
  pinMode(P2_BTN, INPUT_PULLUP);
}

void loop() {
  digitalWrite(SIGNAL, LOW);
  digitalWrite(P1_LED, LOW);
  digitalWrite(P2_LED, LOW);

  // 等信号灯亮。这段时间里谁按了，就是抢跑：他的灯闪三下，这一轮重来
  unsigned long t0 = millis();
  while (millis() - t0 < WAITS[turn % 4]) {
    if (digitalRead(P1_BTN) == LOW) { flash(P1_LED); return; }
    if (digitalRead(P2_BTN) == LOW) { flash(P2_LED); return; }
  }
  turn++;

  digitalWrite(SIGNAL, HIGH);          // 信号灯亮：开始抢
  int winner = 0;
  t0 = millis();
  while (winner == 0 && millis() - t0 < 3000) {   // 最多等 3 秒
    if (digitalRead(P1_BTN) == LOW) winner = 1;
    else if (digitalRead(P2_BTN) == LOW) winner = 2;
  }
  if (winner == 1) digitalWrite(P1_LED, HIGH);
  if (winner == 2) digitalWrite(P2_LED, HIGH);
  if (winner != 0) {                   // 有人赢了：响 0.2 秒
    digitalWrite(BUZZER, HIGH); delay(200);
    digitalWrite(BUZZER, LOW);
  }
  delay(1300);                         // 让大家看清是谁赢了
}
