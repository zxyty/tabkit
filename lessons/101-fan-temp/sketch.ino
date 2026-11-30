// 温控小风扇 第 1 步：每 0.2 秒读一次温度，打印出来
const int SENSOR = A0;     // 热敏电阻和 10kΩ 电阻中间那一点

// 读一次温度（摄氏度）。-99 表示没读到
float readTemp() {
  int v = analogRead(SENSOR);                    // 0–1023：越热越大
  if (v < 1 || v > 1022) return -99;
  float r = 10000.0 * (1023.0 - v) / v;          // 由读数反推出热敏电阻现在是多少欧
  return 1.0 / (1.0 / 298.15 + log(r / 10000.0) / 3950.0) - 273.15;   // 这种热敏电阻的阻值和温度的换算公式
}

void setup() {
  Serial.begin(9600);
}

void loop() {
  float t = readTemp();
  Serial.print("temp ");
  Serial.println((int)(t + 0.5));
  delay(200);
}
