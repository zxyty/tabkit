# 浇花项目 第 4 关：出了意外也不能把花淹了
from machine import ADC, Pin
import time

sensor = ADC(Pin(4))
sensor.atten(ADC.ATTN_11DB)
pump = Pin(5, Pin.OUT, value=0)

DRY = 53700
WET = 26850

def soil_percent():
    pct = (DRY - sensor.read_u16()) * 100 // (DRY - WET)
    return max(0, min(100, pct))

while True:
    soil = soil_percent()
    print('soil', soil, '%')
    if soil < 40:
        pump.value(1)        # 浇一小口
        time.sleep_ms(500)
        pump.value(0)
        time.sleep(3)        # 等水渗下去，再看读数
    else:
        time.sleep_ms(300)
