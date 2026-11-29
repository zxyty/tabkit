// 小夜灯：天黑了自己亮，天亮了自己灭。程序是对的，这个项目不用改它
const int SENSOR = A0;   // 光敏电阻和 10kΩ 电阻中间那一点
const int LED = 9;
bool on = false;

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int light = analogRead(SENSOR);   // 0–1023：越亮越大
  if (light < 350) on = true;       // 暗到这个程度才开
  if (light > 450) on = false;      // 亮到这个程度才关；中间留一段，免得在临界点上一闪一闪
  digitalWrite(LED, on ? HIGH : LOW);
  Serial.print("light ");
  Serial.println(light);
  delay(200);
}
