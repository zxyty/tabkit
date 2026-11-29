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
wlan.connect('Tabkit-Lab')
t0 = time.ticks_ms()
while not wlan.isconnected() and time.ticks_diff(time.ticks_ms(), t0) < 3000:
    time.sleep_ms(100)
print('板子的地址', wlan.ifconfig()[0])

srv = socket.socket()
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('', 80))                    # 在 80 端口上等手机来连
srv.listen(1)
srv.settimeout(0.05)                 # 等连接最多等 0.05 秒，没人来就算了

while True:
    now = button.value()              # 墙上的开关：从 1 变 0 算按了一下
    if now != last:
        last = now
        if now == 0:
            relay.value(0 if relay.value() else 1)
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
