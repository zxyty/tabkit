// 旋钮拧到哪，灯就亮到哪
const int KNOB = A0;      // A 开头的脚能读「多少伏」，不只是高和低
const int LED = 9;        // 9 号脚能调亮度（板子上这只脚旁边印着 ~）

void setup() {
  Serial.begin(9600);
  pinMode(LED, OUTPUT);
}

void loop() {
  int knob = analogRead(KNOB);     // 0–1023：0 是 0V，1023 是 5V
  analogWrite(LED, knob / 4);      // 0–255：0 是全灭，255 是全亮
  Serial.print("knob ");
  Serial.println(knob);
  delay(100);
}
