# 在屏幕上显示一行字和一个计数
from machine import I2C, Pin
import time
from ssd1306 import SSD1306

i2c = I2C(0, scl=Pin(7), sda=Pin(6), freq=400000)
print('I2C 上找到的地址:', [hex(a) for a in i2c.scan()])

oled = SSD1306(i2c)
n = 0
while True:
    oled.fill(0)
    oled.text('Hello, Tabkit!', 0, 0)
    oled.text('count: %d' % n, 0, 24)
    oled.rect(0, 44, 128, 20, 1)
    oled.fill_rect(2, 46, n * 12 % 125, 16, 1)
    oled.show()
    n += 1
    time.sleep_ms(200)
