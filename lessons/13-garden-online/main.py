# 浇花项目 第 5 关：上报湿度；网断了也要照样浇水
import network, requests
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

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():
    time.sleep_ms(100)
print('连上了')

def report(soil):
    r = requests.post('http://192.168.4.1/report', data='soil=%d' % soil)
    r.close()

fails = 0
last_report = time.ticks_ms() - 2000
while True:
    soil = soil_percent()
    if time.ticks_diff(time.ticks_ms(), last_report) >= 2000:
        last_report = time.ticks_ms()
        print('soil', soil, '%')
        report(soil)
    if soil < 40 and fails < 2:
        pump.value(1)
        time.sleep_ms(500)
        pump.value(0)
        time.sleep(3)
        if soil_percent() < soil + 3:
            fails += 1
        else:
            fails = 0
        if fails >= 2:
            print('alarm: watering has no effect, check the sensor and the water tank')
    else:
        time.sleep_ms(300)
