// 马达正转 1 秒、停半秒、反转 1 秒、停
const int IA = 5;   // 驱动板的输入 A
const int IB = 6;   // 驱动板的输入 B

void setup() {
  pinMode(IA, OUTPUT);
  pinMode(IB, OUTPUT);

  digitalWrite(IA, HIGH);   // 正转：A 高、B 低
  digitalWrite(IB, LOW);
  delay(1000);

  digitalWrite(IA, LOW);    // 停
  digitalWrite(IB, LOW);
  delay(500);

  digitalWrite(IA, LOW);    // 反转
  digitalWrite(IB, LOW);
  delay(1000);

  digitalWrite(IA, LOW);    // 停
  digitalWrite(IB, LOW);
}

void loop() {
}
