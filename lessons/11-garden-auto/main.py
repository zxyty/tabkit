# 浇花项目 第 3 关：土干了自动浇水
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
    if soil < 45:
        pump.value(1)        # 干了就开
    else:
        pump.value(0)        # 够了就关
    print('soil', soil, '%')
    time.sleep_ms(200)
