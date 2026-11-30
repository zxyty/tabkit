# 有人经过发通知 第 1 步：连上 Wi-Fi。没连上时绿灯闪，连上以后常亮
import network, time
from machine import Pin

led = Pin(5, Pin.OUT, value=0)      # 绿灯：连上网以后常亮

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():      # 还没连上：绿灯一闪一闪
    led.value(not led.value())
    time.sleep_ms(100)
led.value(1)                       # 连上了：绿灯常亮
print('连上了')

while True:
    time.sleep(1)
