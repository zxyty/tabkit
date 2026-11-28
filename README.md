# Tabkit

浏览器里的电子 / 物联网入门实验台（早期阶段：目前只有第 1 课）。

零基础的人从「点亮一颗 LED」走到「几块板子联网、带外壳、能出 PCB」：在 3D 桌面上把元件插到面包板上、写代码、跑真的固件。
接错、烧坏、跑不通时，它会指着那根线、那个引脚、那一行代码告诉你**为什么**，再带你修好。

![第 1 课：不串电阻，LED 0.3 秒后烧断，右边是从代码行到这颗 LED 的证据链](docs/images/lesson01-burnt.png)

![按提示串上 220Ω 电阻后：每秒闪一次，电流约 12mA，过关](docs/images/lesson01-fixed.png)

（两张图都是无头 Chromium 打开页面跑出来的真实画面，没有显卡，3D 是软件渲染。）

## 现在能做什么

- **第 1 课「点亮一颗 LED（顺便烧一颗）」**：Arduino Uno 跑真的 `blink.ino` 固件（avr8js），电路实时求解。
  - 起始电路没有限流电阻：LED 上约 84mA（额定 20mA），0.3 秒后烧断，两条要求都没守住。
  - 「为什么」里是一条证据链：程序哪一行让 D13 输出高电平 → 回路里没有电阻 → 电流是额定的 4.2 倍 → 烧断 → 后果。点任意一环，工作台回到那一刻。
  - 没通电也会预检：按现在的接法，谁会超额定值。
  - 三级提示，第三级可以「帮我接上」；也可以自己动手：点导线插头再点孔 = 挪线，点元件盒再点孔 = 放元件。
  - 串上 220Ω 后：闪 10 次，约 12mA，过关。
- 还没有：AI 老师、ESP32、Pico、Linux 节点、物理世界、PCB。路线见设计文档。

## 运行

```sh
pnpm install
pnpm dev          # 打开 http://127.0.0.1:5311/
node --test packages/circuit/test/circuit.test.ts packages/lessons-sdk/test/lesson01.test.ts   # 需要 Node 22.18 以上（直接跑 .ts）
```

重新编课程固件（需要 `gcc-avr`、`avr-libc` 和 Arduino AVR 核心）：`tools/build-arduino.sh lessons/01-light-an-led/blink.ino lessons/01-light-an-led/blink.hex`

## 结构

| 目录 | 内容 |
|---|---|
| `packages/circuit` | 电路求解器：节点分析、二极管牛顿迭代、损伤模型、预检 |
| `packages/mcu-avr` | Arduino Uno（avr8js），引脚变化接到电路 |
| `packages/board` | 接线图 → 网表（面包板内部连通关系） |
| `packages/sim-core` | 仿真时钟：芯片、电路、损伤按同一个时间推进，记录事件 |
| `packages/lessons-sdk` | 任务检查、证据链、改动操作 |
| `apps/web` | 页面：3D 工作台、时间坞、检查器 |
| `parts/` | 元件库，一个元件一个目录（电气模型、额定值、损坏方式、说明） |
| `lessons/` | 课程 |
| 其余 `packages/*` | 规划中的模块，目前是占位 |

设计文档：[docs/DESIGN.zh-CN.md](docs/DESIGN.zh-CN.md)。同一作者的系统级测试台：[Tabboard](https://github.com/zxyty/tabboard)。

许可：Apache-2.0。
