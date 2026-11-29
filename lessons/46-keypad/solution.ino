// 矩阵键盘：按哪个键，串口就打印哪个键
const int ROWS[4] = {9, 8, 7, 6};     // 行线 R1–R4
const int COLS[4] = {5, 4, 3, 2};     // 列线 C1–C4
const char KEYS[4][4] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};

// 现在按着哪个键；没有就返回 0。一次只把一根行线接低，别的都松开，看哪根列线跟着变低
char scan() {
  char found = 0;
  for (int r = 0; r < 4; r++) {
    pinMode(ROWS[r], OUTPUT);         // 问这一行：只有它接低
    digitalWrite(ROWS[r], LOW);
    for (int c = 0; c < 4; c++) {
      if (digitalRead(COLS[c]) == LOW) found = KEYS[r][c];
    }
    pinMode(ROWS[r], INPUT_PULLUP);   // 问完松开它
    if (found) return found;
  }
  return 0;
}

void setup() {
  for (int r = 0; r < 4; r++) pinMode(ROWS[r], INPUT_PULLUP);   // 平时行线都松开，靠上拉停在高
  for (int c = 0; c < 4; c++) pinMode(COLS[c], INPUT_PULLUP);
  Serial.begin(9600);
}

char last = 0;

void loop() {
  char k = scan();
  if (k != last) {
    delay(20);                        // 消抖：等一下再认
    k = scan();
    if (k != last) {
      if (k) {
        Serial.print("key ");
        Serial.println(k);
      }
      last = k;
    }
  }
}
