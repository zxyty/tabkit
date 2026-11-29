# 桌面气象站 第 5 关：网断了也不能停
import network, time, socket
from machine import I2C, Pin
from aht20 import AHT20
from ssd1306 import SSD1306

i2c = I2C(0, scl=Pin(6), sda=Pin(7), freq=100000)     # 一条总线只建一次，两个器件共用
print('总线上的地址:', [hex(a) for a in i2c.scan()])
sensor = AHT20(i2c)                                   # 传感器的地址是 0x38
oled = SSD1306(i2c)                                   # 屏的地址是 0x3c
lamp = Pin(5, Pin.OUT)                # 红灯：太热的提醒
hot = False

def draw(temp, hum, hot):
    oled.fill(0)
    oled.text('Weather', 0, 0)
    oled.text('T %.1f C' % temp, 0, 20)
    oled.text('H %.1f %%' % hum, 0, 36)
    if hot:
        oled.text('HOT!', 88, 0)
    oled.show()

def report(temp, hum):
    s = socket.socket()
    s.settimeout(0.5)                 # 最多等半秒，等不到就算了
    try:
        s.connect(('192.168.4.1', 80))
        body = 'temp=%.1f&hum=%.1f' % (temp, hum)
        s.send(('POST /report HTTP/1.0\r\nContent-Length: %d\r\n\r\n%s' % (len(body), body)).encode())
        s.recv(40)
    except OSError as e:
        print('report failed', e)
    finally:
        s.close()

temp, hum = sensor.read()
draw(temp, hum, hot)                                      # 连网之前先让屏上有东西

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():
    time.sleep_ms(100)
print('连上了')

last_show = time.ticks_ms() - 1000    # 上次量、上次画是什么时候
last_report = time.ticks_ms() - 5000  # 上次上报是什么时候

while True:
    now = time.ticks_ms()
    if time.ticks_diff(now, last_show) >= 1000:        # 到 1 秒了：量一次，画一次
        last_show = now
        temp, hum = sensor.read()
        print('T=%.1f H=%.1f' % (temp, hum))
        if temp >= 30:                                 # 到 30 度才算热
            hot = True
        elif temp <= 29:                               # 降到 29 度以下才算不热；中间那一段保持原样
            hot = False
        lamp.value(1 if hot else 0)
        draw(temp, hum, hot)
    if time.ticks_diff(now, last_report) >= 5000:      # 到 5 秒了：报一次
        last_report = now
        report(temp, hum)
    time.sleep_ms(20)
