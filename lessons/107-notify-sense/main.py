# 有人经过发通知 第 2 步：人体感应模块看到有人，就给网关发一条通知
import network, requests, time
from machine import Pin

led = Pin(5, Pin.OUT, value=0)      # 绿灯：连上网以后常亮
pir = Pin(4, Pin.IN)               # 人体感应模块的输出：有人是高，没人是低

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():      # 还没连上：绿灯一闪一闪
    led.value(not led.value())
    time.sleep_ms(100)
led.value(1)                       # 连上了：绿灯常亮
print('连上了')

def notify():
    r = requests.post('http://192.168.4.1/report', data='motion=1')   # 告诉网关：有人经过
    r.close()

def alarm():
    print('有人经过')
    notify()

was = 0                            # 上一次看的时候有没有人
while True:
    now = pir.value()
    if now and not was:            # 刚从没人变成有人的那一下，才发一条
        alarm()
    was = now
    time.sleep_ms(50)
