// 旋钮拧过一半，灯就亮
const int KNOB = A0;
const int LED = 8;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  int v = analogRead(KNOB);          // 0–1023
  if (v > 512) {
    digitalWrite(LED, HIGH);
  } else {
    digitalWrite(LED, LOW);
  }
  delay(5);
}
