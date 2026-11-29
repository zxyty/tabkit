# 桌面气象站 第 2 关：每秒量一次，显示在屏上
import time
from machine import I2C, Pin
from aht20 import AHT20
from ssd1306 import SSD1306

i2c = I2C(0, scl=Pin(6), sda=Pin(7), freq=100000)     # 一条总线只建一次，两个器件共用
print('总线上的地址:', [hex(a) for a in i2c.scan()])
sensor = AHT20(i2c)                                   # 传感器的地址是 0x38
oled = SSD1306(i2c)                                   # 屏的地址是 0x3c

while True:
    temp, hum = sensor.read()
    oled.fill(0)                      # 先把整屏擦干净，再画新的
    oled.text('Weather', 0, 0)
    oled.text('T %.1f C' % temp, 0, 20)
    oled.text('H %.1f %%' % hum, 0, 36)
    oled.show()
    print('T=%.1f H=%.1f' % (temp, hum))
    time.sleep(1)
