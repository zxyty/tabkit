# 连上 Wi-Fi，连上以后点亮绿灯
import network, time
from machine import Pin

led = Pin(5, Pin.OUT)
wlan = network.WLAN(network.STA_IF)   # STA：像手机那样，去连别人的热点
wlan.active(True)                     # 打开 Wi-Fi

print('附近的网络:', [n[0].decode() for n in wlan.scan()])

wlan.connect('Tabkit-lab')            # 开放网络，不用密码
for i in range(40):                   # 最多等 4 秒
    if wlan.isconnected():
        break
    time.sleep_ms(100)

if wlan.isconnected():
    led.value(1)
    print('连上了，我的地址:', wlan.ifconfig()[0])
else:
    print('没连上')

while True:
    time.sleep_ms(200)
