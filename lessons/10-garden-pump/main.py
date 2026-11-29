# 浇花项目 第 2 关：让水泵开 1 秒、停 2 秒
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
    print('pump on')
    pump.value(1)
    time.sleep(1)
    print('pump off')
    pump.value(0)
    time.sleep(2)
