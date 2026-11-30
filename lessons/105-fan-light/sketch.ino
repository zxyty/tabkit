// 温控小风扇 第 5 步：程序和上一步一模一样，不用改。运行指示灯只靠接线接进来
const int SENSOR = A0;     // 热敏电阻和 10kΩ 电阻中间那一点
const int FAN = 9;         // 经过三极管控制风扇的马达
const int KNOB = A1;       // 旋钮：定多少度开始吹
bool fanOn = false;        // 风扇现在转没转

// 读一次温度（摄氏度）。-99 表示没读到
float readTemp() {
  int v = analogRead(SENSOR);                    // 0–1023：越热越大
  if (v < 1 || v > 1022) return -99;
  float r = 10000.0 * (1023.0 - v) / v;          // 由读数反推出热敏电阻现在是多少欧
  return 1.0 / (1.0 / 298.15 + log(r / 10000.0) / 3950.0) - 273.15;   // 这种热敏电阻的阻值和温度的换算公式
}

void setup() {
  Serial.begin(9600);
  pinMode(FAN, OUTPUT);
}

void loop() {
  float t = readTemp();
  int setTo = map(analogRead(KNOB), 0, 1023, 20, 40);   // 旋钮定的温度：20 到 40 度
  Serial.print("temp ");
  Serial.print((int)(t + 0.5));
  Serial.print(" set ");
  Serial.println(setTo);
  if (t >= setTo) fanOn = true;            // 到了设定的温度：开
  if (t <= setTo - 2) fanOn = false;       // 降下去 2 度才关；中间留一段，免得在临界点上一开一关
  digitalWrite(FAN, fanOn ? HIGH : LOW);
  delay(200);
}
