# 桌面气象站 第 3 关：屏每秒更新，每 5 秒往网关报一次
import network, time, requests
from machine import I2C, Pin
from aht20 import AHT20
from ssd1306 import SSD1306

i2c = I2C(0, scl=Pin(6), sda=Pin(7), freq=100000)     # 一条总线只建一次，两个器件共用
print('总线上的地址:', [hex(a) for a in i2c.scan()])
sensor = AHT20(i2c)                                   # 传感器的地址是 0x38
oled = SSD1306(i2c)                                   # 屏的地址是 0x3c

def draw(temp, hum):
    oled.fill(0)
    oled.text('Weather', 0, 0)
    oled.text('T %.1f C' % temp, 0, 20)
    oled.text('H %.1f %%' % hum, 0, 36)
    oled.show()

def report(temp, hum):
    r = requests.post('http://192.168.4.1/report', data='temp=%.1f&hum=%.1f' % (temp, hum))
    r.close()

temp, hum = sensor.read()
draw(temp, hum)                                      # 连网之前先让屏上有东西

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():
    time.sleep_ms(100)
print('连上了')

while True:
    temp, hum = sensor.read()
    draw(temp, hum)
    report(temp, hum)
    time.sleep(5)                     # 5 秒报一次
