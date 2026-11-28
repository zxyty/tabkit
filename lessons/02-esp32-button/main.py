# 按一下按键，灯变一次
from machine import Pin
import time

led = Pin(5, Pin.OUT)
btn = Pin(4, Pin.IN)            # 按键另一头接地：按下读到 0

last = btn.value()
while True:
    now = btn.value()
    if last == 1 and now == 0:  # 刚按下的那一刻
        led.value(not led.value())
    last = now
    time.sleep_ms(10)
