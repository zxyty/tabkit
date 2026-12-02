# Tabkit

**浏览器里的电子入门实验台。** 零基础，从点亮一颗 LED 学到做出能联网的小装置：不用买元件，不用装软件，打开网页，在 3D 面包板上接线、通电，看它工作。接错了、烧坏了、跑不通，它会指着那根线、那只引脚、那一行代码告诉你**为什么**，再带你修好。

*An in-browser electronics bench for absolute beginners: wire parts on a 3D breadboard, run real Arduino / ESP32 firmware, and get told why it failed. The interface and lessons are in Chinese.*

![项目「倒车雷达」第 3 步过关：Uno、超声波模块、三盏灯和蜂鸣器；左边是这个项目的 5 步和这一步要做到的 5 件事，右边是每一条做到的依据和讲解，下方是各路信号的时间轴](docs/images/project-radar.png)

<sub>项目「倒车雷达」第 3 步做完的样子。左边：这个项目的 5 步、这一步要做到的 5 件事；右边：每一条是凭什么判定做到的；下方：三盏灯和两只引脚的时间轴，可以拖回任何一刻。</sub>

## 有什么不一样

- **接错了会讲道理。** 每一课说清「应该发生什么」，通电以后一条一条核对。没做到的那一条，给出一条从程序、到引脚、到那根线的证据链：先看哪里，再想什么。
- **跑的是真的程序。** Arduino Uno 逐条指令执行编译出来的固件；ESP32-C3 跑的是芯片 ROM 和官方 MicroPython 固件，能连页面里的虚拟 Wi-Fi、发 HTTP 请求。
- **电路是算出来的。** 每一刻的电压、电流由电路求解器算。不串电阻，LED 真的会烧；引脚带得太多，会告诉你超了多少。
- **从空板做起的项目。** 九个项目，每个 5 步：桌上只有一块空面包板，每一步加一样东西，加完当场通电试。板子带到下一步，接着自己搭的往上加。检查只看效果，不看线插在哪个孔。
- **不用会编程。** 项目里每一步的程序都写好了，要学的是把电路接成程序要的样子。想改程序也可以改，Uno 的程序在页面里现编译。
- **能走到实物。** 原理图、洞洞板、焊接、万用表都有课；项目做完给出采购清单和实物接线表；页面还能通过浏览器的串口把程序烧进真的 Uno、给真的 ESP32-C3 刷 MicroPython 固件并放进程序、看串口（真板子这几项还没拿实物测过）。
- **AI 老师（可选）。** 它能看到你的电路和这次通电的记录，先在电路副本上演示，再提出改动，你点了确认才会改。

另外还有不跟课程走的**自由搭建**，和**让 AI 做一个元件库里没有的元件**。

| | |
|---|---|
| ![不串电阻，LED 0.3 秒后烧断；右边是从代码行到这颗 LED 的证据链](docs/images/lesson01-burnt.png) | ![同一步开局时：蜂鸣器还没接，三条没做到；右边一环一环讲先看哪里、再想什么](docs/images/project-radar-before.png) |
| 「点亮 LED」课：不串电阻，LED 烧断，证据链从代码行指到这颗灯 | 「倒车雷达」第 3 步开局：还没做到的三条，和该先看哪里 |
| ![项目「红绿灯」做完：三盏灯、行人灯和两个按钮](docs/images/project-traffic.png) | ![板子和虚拟热点在空中说过的每一句话：探测、认证、关联、分到地址](docs/images/lesson04-air.png) |
| 项目「红绿灯」最后一步：两个按钮并在同一只引脚上 | 「连 Wi-Fi」课：板子和虚拟热点之间的每一句对话 |

更多截图：[docs/SCREENSHOTS.zh-CN.md](docs/SCREENSHOTS.zh-CN.md)。

## 学什么

111 课，分七个阶段，从不用开发板的电路入门，到 Arduino、马达和继电器、ESP32、联网，再到把面包板上的东西做成实物。每学完一段就做项目，一共十五个，其中九个是从一块空面包板做起的。

每个阶段学什么、每个项目做什么、每一课的名字：[docs/COURSES.zh-CN.md](docs/COURSES.zh-CN.md)。

## 试一试

```sh
pnpm install
pnpm dev          # 打开 http://127.0.0.1:5311/
```

只跑这两行，不用开发板的课就能学。Arduino 的课要再起一个编译服务，ESP32 的课要先取固件，AI 老师要配密钥，见[运行](#运行)。

## 现在到哪一步了

早期阶段。课程和仿真都有自动测试。**还没有真正的零基础新手从头到尾学过**，讲解是不是真的看得懂，没有证据；真板子上的烧录也还没拿实物测过。

每一项功能做到了什么、验证到了哪一步：[docs/STATUS.zh-CN.md](docs/STATUS.zh-CN.md)。

## 运行

```sh
pnpm install
pnpm dev          # 打开 http://127.0.0.1:5311/
# AI 老师（可选）：把密钥放在 ~/.deepseek.key，或用 LLM_KEY_FILE / LLM_BASE / LLM_MODEL 指到别的 OpenAI 兼容接口
node apps/server/agent.mjs
# Arduino 编译服务（可选，Uno 上改程序要用）：需要 gcc-avr、avr-libc、arduino-core-avr
node apps/server/compile.mjs
node --test packages/circuit/test/circuit.test.ts packages/lessons-sdk/test/lesson00.test.ts packages/lessons-sdk/test/lesson01.test.ts packages/lessons-sdk/test/lesson02.test.ts packages/lessons-sdk/test/lesson03.test.ts packages/lessons-sdk/test/lesson04.test.ts packages/lessons-sdk/test/lesson05.test.ts packages/lessons-sdk/test/lesson06.test.ts packages/lessons-sdk/test/lesson07.test.ts packages/lessons-sdk/test/uno-free.test.ts packages/lessons-sdk/test/parts2.test.ts apps/server/test/arduino.test.mjs packages/devices/test/wpa.test.ts packages/mcu-esp32c3/test/rv32.test.ts packages/mcu-esp32c3/test/micropython.test.ts packages/mcu-esp32c3/test/wifi.test.ts packages/lessons-sdk/test/uno-i2c.test.ts packages/lessons-sdk/test/parts3.test.ts packages/lessons-sdk/test/parts4.test.ts packages/circuit/test/dynamic.test.ts packages/lessons-sdk/test/timed.test.ts packages/lessons-sdk/test/lesson08.test.ts packages/lessons-sdk/test/garden.test.ts packages/lessons-sdk/test/basics.test.ts   # 需要 Node 22.18 以上（直接跑 .ts）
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
