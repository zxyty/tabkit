# 手机上开关一盏灯 第 3 关：没有网，灯也得能开
import network, socket, time
from machine import Pin

relay = Pin(5, Pin.OUT, value=0)      # 继电器：1 吸合，灯亮
button = Pin(4, Pin.IN, Pin.PULL_UP)  # 墙上的开关：按下是 0
last = 1

def reply(cl):
    body = 'on' if relay.value() else 'off'
    cl.send(('HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\nContent-Length: %d\r\n\r\n%s' % (len(body), body)).encode())
    cl.close()

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect('Tabkit-Lab')            # 只管去连，不在这里等
srv = None                            # 网页服务：连上网以后才开

def start_server():
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('', 80))
    s.listen(1)
    s.settimeout(0.05)
    print('板子的地址', wlan.ifconfig()[0])
    return s

while True:
    now = button.value()              # 墙上的开关：从 1 变 0 算按了一下
    if now != last:
        last = now
        if now == 0:
            relay.value(0 if relay.value() else 1)
    if srv is None:                   # 还没开网页服务：连上网了就开，没连上就先只管开关
        if wlan.isconnected():
            srv = start_server()
        else:
            time.sleep_ms(20)
        continue
    try:
        cl, addr = srv.accept()       # 看一眼有没有手机连进来
    except OSError:
        continue                      # 没有：回去接着看开关
    req = cl.recv(256).decode()
    path = req.split(' ')[1]          # 第一行是「GET /on HTTP/1.0」，中间那一段才是要的页面
    print('手机要', path)
    if path == '/on':
        relay.value(1)
    if path == '/off':
        relay.value(0)
    reply(cl)
