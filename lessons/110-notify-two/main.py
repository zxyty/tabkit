# 有人经过发通知 第 5 步：两个门各一只感应模块，通知里说清是几号门
import network, requests, time
from machine import Pin

led = Pin(5, Pin.OUT, value=0)      # 绿灯：连上网以后常亮
pir = Pin(4, Pin.IN)               # 一号门的人体感应模块：有人是高，没人是低
pir2 = Pin(10, Pin.IN)             # 二号门的人体感应模块
switch = Pin(6, Pin.IN, Pin.PULL_UP)   # 布防开关：接到地是「布防」，悬空是「撤防」（用板子自带的上拉电阻）
buzzer = Pin(7, Pin.OUT, value=0)   # 蜂鸣器（经过三极管）

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():      # 还没连上：绿灯一闪一闪
    led.value(not led.value())
    time.sleep_ms(100)
led.value(1)                       # 连上了：绿灯常亮
print('连上了')

def notify(door):
    r = requests.post('http://192.168.4.1/report', data='door=%d' % door)   # 告诉网关：几号门有人
    r.close()

def alarm(door):
    print('有人经过', door, '号门')
    buzzer.value(1)                # 先响，再去发通知
    notify(door)
    time.sleep_ms(300)
    buzzer.value(0)

was = 0                            # 上一次看的时候有没有人
was2 = 0
while True:
    now = pir.value()
    now2 = pir2.value()
    armed = switch.value() == 0    # 开关接到地：布防
    if now and not was and armed:            # 刚从没人变成有人的那一下，才发一条
        alarm(1)
    if now2 and not was2 and armed:
        alarm(2)
    was = now
    was2 = now2
    time.sleep_ms(50)
