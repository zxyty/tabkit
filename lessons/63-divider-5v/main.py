# 外面来的信号是高，灯就亮；是低，灯就灭
from machine import Pin
import time

led = Pin(5, Pin.OUT)
sig = Pin(4, Pin.IN)            # 外面那台 5V 设备的信号接在 GPIO4

while True:
    led.value(sig.value())
    time.sleep_ms(10)
