# 读温湿度，每两秒报给网关一次
import network, time, requests
from machine import I2C, Pin
from aht20 import AHT20

i2c = I2C(0, scl=Pin(6), sda=Pin(7), freq=100000)
sensor = AHT20(i2c)

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():
    time.sleep_ms(100)
print('连上了')

temp, hum = sensor.read()

while True:
    msg = 'temp=%.1f&hum=%.1f' % (temp, hum)
    r = requests.post('http://192.168.4.1/report', data=msg)
    print('上报', msg, '→', r.status_code)
    r.close()
    time.sleep(2)
