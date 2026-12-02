# Tabkit 截图

这些图都是无头 Chromium 打开页面跑出来的真实画面，没有改过。服务器没有显卡，3D 是软件渲染。页眉上的课号有的是调整课程顺序之前拍的。

![让 AI 做元件：左边是它拼的外形和说明，右边是引脚、放进测试电路实测的读数和要核对的数字](images/ai-part.png)

![Uno 用 I2C 读温湿度传感器、往 OLED 屏上写字，第 1 秒往串口发了一行字](images/uno-i2c.png)

![Uno 的 D7 控制继电器带一盏灯，D9–D11 用 PWM 给 RGB 灯配色；右边是继电器这一刻的读数](images/relay-rgb.png)

![Uno 的 D7 经三极管带小马达，D8 经 10kΩ 给电容充放电；时间轴上是电容电压和马达转速的曲线](images/motor-cap.png)

![Uno 上同时接舵机、超声波测距和 DHT11：第 2.5 秒把前面的东西从 20 厘米挪到 90 厘米，舵机跟着转过去](images/timed.png)

![自动浇花第 3 关：「干了就开、够了就关」浇过了头，时间轴上湿度冲出了要守的范围，右边按时间讲清每次浇水前后](images/garden-auto.png)

![自动浇花第 4 关：探头从土里掉出来以后原程序一直灌水，盆里积了水](images/garden-fault.png)

![「矩阵键盘」课：键盘平放在桌面上，8 根线直接插它后沿的排针；修好以后正按着 5 键，串口打印 key 5](images/lesson46-keypad.png)

![「看懂数据手册」课的「手册」页：电位器引脚图（照手册重画）、手册页码和原文链接](images/lesson8-sheet.png)

![自由搭建：自己放的按键、LED、电阻和导线，改过的程序，「第 1 秒按一下 btn1」的通电脚本；底下是逐信号的时间轴](images/bench-esp32.png)

![自由搭建里的 Uno：页面里写的 Arduino 程序现编成固件，analogWrite 逐级调亮，串口打印出来](images/bench-uno.png)

![第 0 课：讲解时把面包板「看穿」，橙色的是孔下面的金属片，亮起来的是第 12 列 a–e 那一条](images/lesson00-guide.png)

![第 0 课修好以后：电池、电阻、LED 在面包板上连成回路，LED 亮着，电流 11mA](images/lesson00-lit.png)

![「点亮 LED」课：不串电阻，LED 0.3 秒后烧断，右边是从代码行到这颗 LED 的证据链](images/lesson01-burnt.png)

![按提示串上 220Ω 电阻后：每秒闪一次，电流约 12mA，过关](images/lesson01-fixed.png)

![「ESP32 按键」课：ESP32-C3 跑真的 MicroPython，输入脚悬空时没人按键灯也乱变，证据链指到 main.py 的两行](images/lesson02-floating.png)

![打开内部上拉后：按三下变三次，时间轴上能看到输入脚平时是 1、按下是 0](images/lesson02-fixed.png)

![「屏幕」课：SCL 和 SDA 接反，板子在 I2C 总线上找不到屏幕，证据链指到接线和 main.py 的两行](images/lesson03-swapped.png)

![把程序里的两个引脚号对调后：屏幕模型上是屏幕控制器显存里的实时画面，时间轴是每次刷新亮着的点数](images/lesson03-fixed.png)

![「连 Wi-Fi」课：程序里网络名的大小写写错了，扫得到却连不上；证据链从 connect 那一行，到板子在空中喊了什么，到热点为什么不回应](images/lesson04-wrong-name.png)

![改对以后：右边是板子和虚拟热点在空中说过的每一句话——探测、认证、关联、DHCP 分到 192.168.4.2；绿灯亮了](images/lesson04-air.png)

![「取数据」课：路径多写了一个 s，网关回 404；时间轴上每次请求一个红点，证据链从 requests.get 那一行到网关的回答](images/lesson05-404.png)

![「带密码的 Wi-Fi」课：带密码的热点。右边空中的对话里多了四条握手消息，握手完成后才分配地址](images/lesson06-handshake.png)

![「温湿度上报」课：把读传感器挪进循环以后，时间轴上网关收到的温度跟着实际温度走；右边能拖滑块改传感器周围的温湿度](images/lesson07-sensor.png)

![元件近景（模型核对页）：色环电阻的瓷体、色环和弯成圆角的引脚](images/part-resistor.png)

![轻触按键：钢盖板、铆点、按帽、折弯的扁脚](images/part-button.png)

![温湿度传感器模块：传感器芯片、贴片阻容、丝印和排针焊点](images/part-aht20.png)

![AI 老师：先在电路副本上演示「串 10kΩ 会怎样」，再提出改动，学生点确认后才改](images/lesson01-ai.png)

![Uno 模型按官方机械尺寸建：导线插的就是实物上那个孔](images/uno.png)

![ESP32-C3-DevKitM-1 模型和尺寸核对](images/esp32c3-top.png)
