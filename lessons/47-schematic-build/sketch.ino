// 按一下按键，红灯和绿灯对调。程序是对的，这一课不用改它
const int BTN = 2, RED = 9, GREEN = 10;
bool green = false;
int last = HIGH;

void setup() {
  pinMode(BTN, INPUT_PULLUP);      // 按键另一头接地：没按是高，按下是低
  pinMode(RED, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  int now = digitalRead(BTN);
  if (last == HIGH && now == LOW) {
    green = !green;
    delay(30);                     // 消抖
  }
  last = now;
  digitalWrite(RED, green ? LOW : HIGH);
  digitalWrite(GREEN, green ? HIGH : LOW);
}
