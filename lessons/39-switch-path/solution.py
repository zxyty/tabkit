# 手机上开关一盏灯 第 1 关：手机打开 /on 灯就亮
import network, socket, time
from machine import Pin

relay = Pin(5, Pin.OUT, value=0)      # 继电器：1 吸合，灯亮

def reply(cl):
    body = 'on' if relay.value() else 'off'
    cl.send(('HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\nContent-Length: %d\r\n\r\n%s' % (len(body), body)).encode())
    cl.close()

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')
while not wlan.isconnected():
    time.sleep_ms(100)
print('板子的地址', wlan.ifconfig()[0])

srv = socket.socket()
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('', 80))                    # 在 80 端口上等手机来连
srv.listen(1)

while True:
    cl, addr = srv.accept()           # 等一部手机连进来
    req = cl.recv(256).decode()
    path = req.split(' ')[1]          # 第一行是「GET /on HTTP/1.0」，中间那一段才是要的页面
    print('手机要', path)
    if path == '/on':
        relay.value(1)
    if path == '/off':
        relay.value(0)
    reply(cl)
