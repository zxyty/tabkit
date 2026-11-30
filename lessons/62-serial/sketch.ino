// 小夜灯：天黑了自己亮，天亮了自己灭。程序是对的，这一课不用改它
const int SENSOR = A0;   // 光敏电阻和固定电阻中间那一点
const int LED = 9;
bool on = false;

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(9600);               // 打开串口，速度 9600
}

void loop() {
  int light = analogRead(SENSOR);   // 0–1023：越亮越大
  if (light < 350) on = true;       // 暗到这个程度才开
  if (light > 450) on = false;      // 亮到这个程度才关
  digitalWrite(LED, on ? HIGH : LOW);
  Serial.print("light ");           // 把读到的数说出来：先打印几个字
  Serial.println(light);            // 再打印数，并且换行
  delay(200);
}
