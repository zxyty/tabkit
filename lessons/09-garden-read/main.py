# 浇花项目 第 1 关：读土壤湿度
from machine import ADC, Pin
import time

sensor = ADC(Pin(4))
sensor.atten(ADC.ATTN_11DB)

DRY = 65535      # 土干透时读到的数（现在是随便填的）
WET = 0          # 土泡透时读到的数（现在是随便填的）

def soil_percent(raw):
    pct = (DRY - raw) * 100 // (DRY - WET)
    return max(0, min(100, pct))

while True:
    raw = sensor.read_u16()
    print('raw', raw, 'soil', soil_percent(raw), '%')
    time.sleep_ms(300)
