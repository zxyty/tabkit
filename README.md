# Tabkit

浏览器里的电子 / 物联网入门实验台（早期阶段：目前有两课，Arduino Uno 和 ESP32-C3 各一课）。

零基础的人从「点亮一颗 LED」走到「几块板子联网、带外壳、能出 PCB」：在 3D 桌面上把元件插到面包板上、写代码、跑真的固件。
接错、烧坏、跑不通时，它会指着那根线、那个引脚、那一行代码告诉你**为什么**，再带你修好。

![第 0 课：讲解时把面包板「看穿」，橙色的是孔下面的金属片，亮起来的是第 12 列 a–e 那一条](docs/images/lesson00-guide.png)

![第 0 课修好以后：电池、电阻、LED 在面包板上连成回路，LED 亮着，电流 11mA](docs/images/lesson00-lit.png)

![第 1 课：不串电阻，LED 0.3 秒后烧断，右边是从代码行到这颗 LED 的证据链](docs/images/lesson01-burnt.png)

![按提示串上 220Ω 电阻后：每秒闪一次，电流约 12mA，过关](docs/images/lesson01-fixed.png)

![第 2 课：ESP32-C3 跑真的 MicroPython，输入脚悬空时没人按键灯也乱变，证据链指到 main.py 的两行](docs/images/lesson02-floating.png)

![打开内部上拉后：按三下变三次，时间轴上能看到输入脚平时是 1、按下是 0](docs/images/lesson02-fixed.png)

![第 3 课：SCL 和 SDA 接反，板子在 I2C 总线上找不到屏幕，证据链指到接线和 main.py 的两行](docs/images/lesson03-swapped.png)

![把程序里的两个引脚号对调后：屏幕模型上是屏幕控制器显存里的实时画面，时间轴是每次刷新亮着的点数](docs/images/lesson03-fixed.png)

![AI 老师：先在电路副本上演示「串 10kΩ 会怎样」，再提出改动，学生点确认后才改](docs/images/lesson01-ai.png)

![Uno 模型按官方机械尺寸建：导线插的就是实物上那个孔](docs/images/uno.png)

![ESP32-C3-DevKitM-1 模型和尺寸核对](docs/images/esp32c3-top.png)

（这些图都是无头 Chromium 打开页面跑出来的真实画面，没有显卡，3D 是软件渲染。）

## 现在能做什么

- **第 0 课「面包板：不用焊接搭电路」**（默认打开的就是它）：给完全没碰过的人。没有开发板也没有程序，只有电池盒、电阻、LED。
  - 先是六步讲解：面包板是干什么的 → 把板子「看穿」，看孔下面的金属片 → 中间每列 5 个孔是一条 → 两边电源轨是一整排 → 电流要绕一圈 → 轮到你。每一步工作台跟着换镜头、亮起对应的金属片。
  - 随时点任何一个孔：它所在的那条金属片亮起来，右边列出这条金属片上现在插着什么、它们因此连在了一起；右上角「看内部」把所有金属片都显示出来。
  - 起始接法里 LED 的两只脚插在同一列，被金属片短接，不亮。「为什么」直接说出是哪两个孔、为什么电流没经过 LED。接反、回路断开、不串电阻（会烧）也都各有说法。
  - 修好后约 11mA（4.5V − LED 约 2V，落在 220Ω 上）。
- **不够用就再拼一块面包板**：元件盒下面的按钮，和实物一样靠侧面的燕尾榫拼上去；两块板子里面的金属片不相通，要用导线连过去。
- **第 1 课「点亮一颗 LED（顺便烧一颗）」**：Arduino Uno 跑真的 `blink.ino` 固件（avr8js），电路实时求解。
  - 起始电路没有限流电阻：LED 上约 84mA（额定 20mA），0.3 秒后烧断，两条要求都没守住。
  - 「为什么」里是一条证据链：程序哪一行让 D13 输出高电平 → 回路里没有电阻 → 电流是额定的 4.2 倍 → 烧断 → 后果。点任意一环，工作台回到那一刻。
  - 没通电也会预检：按现在的接法，谁会超额定值。
  - 三级提示，第三级可以「帮我接上」；也可以自己动手：点导线插头再点孔 = 挪线，点元件盒再点孔 = 放元件。
  - 串上 220Ω 后：闪 10 次，约 12mA，过关。
- **AI 老师**（需要在服务器上配一个 OpenAI 兼容接口的密钥）：它读得到这块面包板的接线、每个引脚的电压电流和这次通电的记录。
  - 指着元件和代码行讲原因，数字来自实测。
  - 能演示：在电路的临时副本上跑「如果……会怎样」，学生自己的电路不动。
  - 要改学生的电路只能提议，学生点确认才生效。提议之前页面先在后台试跑，有引脚悬空或达不到课程要求的方案会退回给它重想，学生看不到。
  - 串联元件用「串进这根线」操作，孔位由页面算（早期让模型自己数孔，它把电阻接成了和 LED 并联）。
- **第 2 课「ESP32：按一下，灯变一次」**（`?lesson=02`）：ESP32-C3-DevKitM-1 直接插在面包板上，跑真的芯片 ROM 和官方 MicroPython，程序是 `main.py`，按键由情景来按。
  - 起始程序把 GPIO4 设成输入却没开上拉：按键松开时这个脚悬空，读到的是噪声，没人按灯也乱变。证据链：第 6 行 `Pin(4, Pin.IN)` → 这个节点没接电源也没接地 → 读成了 0 → 第 12 行把灯翻了一次。
  - 改成 `Pin(4, Pin.IN, Pin.PULL_UP)` 后：松开时被内部 45kΩ 拉到 3.3V，按下接地；按 3 下变 3 次，LED 电流约 4.3mA。
  - 程序可以在「代码」里直接改，下次通电就跑新的；`print` 的内容和报错显示在串口输出里。AI 老师能提出改程序，改之前同样先后台试跑。
  - 电路和芯片是双向连的：引脚输出按驱动档的内阻驱动电路，电路里的电压按高低电平阈值回到引脚输入，GPIO0–4 的电压回到 ADC；PWM 按占空比分段求解，得到平均电流。
  - 一个和 Uno 不同的地方：GPIO5 的默认驱动档只有 10mA，不串电阻直接接绿色 LED 约 16mA，不超额定——仿真照实算，不会像第 1 课那样烧。
- **第 3 课「ESP32：让屏幕显示字」**（`?lesson=03`）：0.96 寸 OLED 屏（SSD1306，I2C），驱动库 `ssd1306.py` 传到板子的文件系统里，`main.py` 里 `import` 它。
  - 真的 MicroPython 经芯片的 I2C 控制器把命令和整屏 1024 字节发出去，屏幕控制器的模型（`packages/devices/src/ssd1306.ts`）按命令更新显存；3D 模型和「元件」里的画面就是这块显存。
  - 屏幕在不在总线上由接线决定：起始接线 SCL、SDA 接反，`i2c.scan()` 是空的，第 9 行报 `OSError: [Errno 19] ENODEV`。证据链：第 6 行说了用哪两个引脚 → 两根线接反了 → 喊地址 0x3C 没有器件应答 → 程序出错停下。
  - 改程序里的引脚号或者把两根线对调都能过；拔掉电源线会说是屏幕没电。屏幕耗电约 10mA，从板子的 3.3V 取。
  - 这里的 I2C 是寄存器级的：模型接的是控制器收发的字节，没有模拟 SCL、SDA 两根线上的波形，所以上拉电阻太大、线太长这类问题现在仿不出来。
- **ESP32-C3：跑真的芯片 ROM 和官方 MicroPython 固件**
  - 启动路径和真芯片一样：复位向量 → 芯片 ROM（打印 `ESP-ROM:esp32c3-api1-20210207`、`rst:0x1 (POWERON),boot:0xc (SPI_FAST_FLASH_BOOT)`）→ ROM 从闪存读出二级引导程序并用硬件 SHA-256 校验 → 引导程序装载应用 → FreeRTOS → MicroPython v1.29.0 的提示符。首次上电它自己格式化文件系统。仿真时间 0.11 秒到提示符。
  - 处理器核心 RV32IMC（`packages/mcu-esp32c3/src/rv32.ts`），用真编译器编出来的自检程序验证过：算术（含除零和溢出）、CRC32、SHA-256、递归和跳转表、异常和中断，六种编译方式的结果都和独立算出的答案一致。
  - 芯片外设（`src/soc.ts`）：内存映射、闪存控制器和闪存芯片、缓存 MMU、中断矩阵、系统定时器、UART0、USB 串口、GPIO 和 IO_MUX、SAR ADC、LEDC（PWM）、I2C0 主机、SHA 加速器、eFuse、RTC 和定时器组的必要部分。
  - 整机测试（`test/micropython.test.ts`，通过串口的原始 REPL 操作）：解释器运算；`machine.freq()` 是 160MHz；`Pin` 输出；每 100ms 翻转一次引脚，量到的间隔是 100.01ms；外部拉低引脚触发下降沿中断；ADC 读数和电压成正比；写进闪存的文件断电重启后还在；`main.py` 上电自动运行；`machine.PWM` 设的频率和占空比从引脚上读得到；`machine.I2C` 扫描到 0x3C，驱动库画的字出现在屏幕控制器的显存里。
  - 速度：忙的时候约为实时的 0.6 倍（约 90–100 MIPS），睡眠时直接快进到下一次定时器到点。MicroPython 的 `sleep_ms` 最后不到 10ms 是原地空转等时间（真芯片上也是），所以每 10ms 轮询一次的程序全程在忙，6 秒的情景要算 10 秒左右。
  - **Wi-Fi**：板子上跑的是固件自带的乐鑫闭源协议栈，这里模拟的是它下面的 MAC 硬件（收发帧、中断）和「空中」的一台虚拟热点（`packages/devices/src/wifi-ap.ts`，开放网络）。
    - `w.scan()`：板子在 11 个信道上各发一帧探测请求，热点只回应自己信道上的；结果是 `[(b'Tabkit-Lab', …, 6, -45, 0, False)]`。
    - `w.connect('Tabkit-Lab')`：认证 → 关联 → DHCP，`w.ifconfig()` 是 `('192.168.4.2', '255.255.255.0', '192.168.4.1', '192.168.4.1')`；网络名不对就是 `STAT_NO_AP_FOUND`。
    - 怎么做到的：乐鑫没有公开这块寄存器，布局是对着固件的读写一步步试出来的（和已经被人逆向过的老款 ESP32 同构），接收信息头的格式是读芯片 ROM 里 `wDev_ProcessRxSucData` 的反汇编确认的。射频没有模拟：各项校准的「完成」位是直接给的。
    - 没有的：加密（WPA2，所以现在只能连开放网络）、信号强弱和丢包、速率、省电；虚拟局域网里只有网关一台机器（能 ping、能 ARP），还没有 TCP/UDP 服务，也不通外网。发送槽只验证过管理帧和数据帧用到的那一个。
  - 还没有：蓝牙、I2C 从机、SPI 主机、RMT（板载 RGB 灯）、定时器组的计数器、看门狗超时、深度睡眠；PWM 没有模拟渐变；按键没有模拟抖动；悬空输入的「噪声」是随机翻转，只表示它不可靠，不代表真实的干扰波形。没专门实现的寄存器是「写什么读回什么」。
  - 两处和真芯片不同、需要知道的地方：乐鑫发布的 ROM 文件里，ROM 启动时要拷进内存的初始数据没有放在 ROM 地址上，这里按程序头记录的位置拼了回去，有一个 4 字节的槽位没找到对应的数据，留空了；ADC 各衰减档的满量程是近似值，eFuse 里没有校准数据。
  - 开发板 ESP32-C3-DevKitM-1 的元件定义和 3D 模型：板 25.40 × 38.91、排针中心距 22.86、针距 2.54 是官方尺寸图上印的数，模组 13.2 × 16.6 × 2.4 来自模组手册；元件位置是从官方尺寸图上量的（约 ±0.3mm），板厚 1.6 是假定。
- 元件模型尽量照实物：面包板的电源轨孔位（5 个一组、组间空一格）、400 孔板的外形；0.96 寸 OLED 的玻璃和显示区尺寸来自面板规格书，电路板上有丝印、焊盘、安装孔、驱动芯片和软排线；三节 5 号电池盒按 AA 电池的标准尺寸。每个元件的 `part.json` 里写了哪些数是规格书上的、哪些是照实物比例估的。
- 模型核对页：`/model.html?m=esp32c3&view=top`（或 `m=uno`），正交俯视加毫米网格，标注的尺寸是从模型里量出来的。
- 还没有：Pico、Linux 节点、物理世界、PCB。路线见设计文档。

## 运行

```sh
pnpm install
pnpm dev          # 打开 http://127.0.0.1:5311/
# AI 老师（可选）：把密钥放在 ~/.deepseek.key，或用 LLM_KEY_FILE / LLM_BASE / LLM_MODEL 指到别的 OpenAI 兼容接口
node apps/server/agent.mjs
node --test packages/circuit/test/circuit.test.ts packages/lessons-sdk/test/lesson00.test.ts packages/lessons-sdk/test/lesson01.test.ts packages/lessons-sdk/test/lesson02.test.ts packages/lessons-sdk/test/lesson03.test.ts packages/mcu-esp32c3/test/rv32.test.ts packages/mcu-esp32c3/test/micropython.test.ts packages/mcu-esp32c3/test/wifi.test.ts   # 需要 Node 22.18 以上（直接跑 .ts）
```

ESP32-C3 的整机测试要先取两个官方文件（MicroPython 固件和乐鑫公开的芯片 ROM，带校验值，不进仓库）：`tools/get-esp32c3.sh`。命令行里直接看它启动：`node tools/c3-run.ts --seconds 2 --port-show uart0 --send "print(6*7)\r\n" --at 1`

重新编课程固件（需要 `gcc-avr`、`avr-libc` 和 Arduino AVR 核心）：`tools/build-arduino.sh lessons/01-light-an-led/blink.ino lessons/01-light-an-led/blink.hex`

## 结构

| 目录 | 内容 |
|---|---|
| `packages/circuit` | 电路求解器：节点分析、二极管牛顿迭代、损伤模型、预检 |
| `packages/mcu-avr` | Arduino Uno（avr8js），引脚变化接到电路 |
| `packages/mcu-esp32c3` | ESP32-C3：RV32IMC 处理器核心、芯片外设、串口 REPL 助手；跑真 ROM 和官方 MicroPython |
| `packages/board` | 接线图 → 网表（面包板内部连通关系） |
| `packages/sim-core` | 仿真时钟：芯片、电路、损伤按同一个时间推进，记录事件；引脚输出进电路，电路电压回到引脚输入和 ADC |
| `packages/lessons-sdk` | 任务检查、证据链、改动操作 |
| `apps/web` | 页面：3D 工作台、时间坞、检查器、AI 老师的聊天和工具 |
| `apps/server` | AI 老师的服务端：模型调用在这里，工具交给页面执行，密钥不到浏览器 |
| `parts/` | 元件库，一个元件一个目录（电气模型、额定值、损坏方式、说明） |
| `lessons/` | 课程 |
| 其余 `packages/*` | 规划中的模块，目前是占位 |

设计文档：[docs/DESIGN.zh-CN.md](docs/DESIGN.zh-CN.md)。同一作者的系统级测试台：[Tabboard](https://github.com/zxyty/tabboard)。

许可：Apache-2.0。
