# 小夜灯：天黑自动亮
from machine import Pin, ADC
import time

light = ADC(Pin(4))          # 光敏电阻那一路：越亮，电压越高
light.atten(ADC.ATTN_11DB)
knob = ADC(Pin(3))           # 电位器中间脚：天暗到什么程度才开灯
knob.atten(ADC.ATTN_11DB)
led = Pin(5, Pin.OUT)

while True:
    a = light.read_u16()
    b = knob.read_u16()
    led.value(1 if a < b else 0)     # 光比门限暗，就开灯
    print("light", a, "knob", b)
    time.sleep_ms(250)
