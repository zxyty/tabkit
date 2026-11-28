# 连上家里那种带密码的 Wi-Fi，连上以后点亮绿灯
import network, time
from machine import Pin

led = Pin(5, Pin.OUT)
wlan = network.WLAN(network.STA_IF)
wlan.active(True)

wlan.connect('Tabkit-Home', 'lab-1234567')      # 网络名，密码
for i in range(60):                             # 最多等 6 秒
    if wlan.isconnected():
        break
    time.sleep_ms(100)

if wlan.isconnected():
    led.value(1)
    print('连上了，我的地址:', wlan.ifconfig()[0])
else:
    print('等了 6 秒还没连上')

while True:
    time.sleep_ms(200)
