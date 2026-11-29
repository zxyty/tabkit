# 桌面气象站 第 1 关：屏和传感器接在同一条总线上
import time
from machine import I2C, Pin
from aht20 import AHT20
from ssd1306 import SSD1306

i2c = I2C(0, scl=Pin(6), sda=Pin(7), freq=100000)     # 从温湿度那一课抄来的
sensor = AHT20(i2c)

i2c = I2C(0, scl=Pin(7), sda=Pin(6), freq=400000)     # 从屏幕那一课抄来的
print('总线上的地址:', [hex(a) for a in i2c.scan()])
oled = SSD1306(i2c)

temp, hum = sensor.read()
oled.fill(0)
oled.text('Weather', 0, 0)
oled.text('T %.1f C' % temp, 0, 20)
oled.text('H %.1f %%' % hum, 0, 36)
oled.show()
print('T=%.1f H=%.1f' % (temp, hum))

while True:
    time.sleep(1)
