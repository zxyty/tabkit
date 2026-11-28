# 每两秒问一次网关：灯该不该亮？照它说的做
import network, time, requests
from machine import Pin

led = Pin(5, Pin.OUT)
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():
    time.sleep_ms(100)
print('连上了，网关的地址是', wlan.ifconfig()[2])

while True:
    r = requests.get('http://192.168.4.1/lamps')
    print('状态码', r.status_code, '内容', r.text.strip())
    led.value(1 if r.text == 'on' else 0)
    r.close()
    time.sleep(2)
