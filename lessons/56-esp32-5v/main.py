# 按住按键灯亮，松开灯灭
from machine import Pin
import time

led = Pin(5, Pin.OUT)
btn = Pin(4, Pin.IN)            # 按键另一头接电源：按下读到 1；平时靠 10kΩ 电阻拉到地，读到 0

while True:
    led.value(btn.value())
    time.sleep_ms(10)
