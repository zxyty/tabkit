// 两盏灯都点亮：红灯在面包板上，绿灯在洞洞板上。程序是对的，这一课不用改它
void setup() {
  pinMode(9, OUTPUT);
  pinMode(10, OUTPUT);
  digitalWrite(9, HIGH);    // 红灯
  digitalWrite(10, HIGH);   // 绿灯
}

void loop() {
}
