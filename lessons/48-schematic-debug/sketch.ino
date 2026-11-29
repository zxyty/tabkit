// 红、黄、绿三盏灯轮流亮，每盏半秒。程序是对的，这一课不用改它
const int LEDS[3] = {9, 10, 11};

void setup() {
  for (int i = 0; i < 3; i++) pinMode(LEDS[i], OUTPUT);
}

void loop() {
  for (int i = 0; i < 3; i++) {
    digitalWrite(LEDS[i], HIGH);
    delay(500);
    digitalWrite(LEDS[i], LOW);
  }
}
