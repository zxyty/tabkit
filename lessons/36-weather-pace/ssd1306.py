# SSD1306 屏幕（128x64，I2C）的最小驱动：一块帧缓冲，show() 把它整个发给屏幕。
# 画图用 MicroPython 自带的 framebuf：text()、pixel()、line()、rect()、fill()……
import framebuf


class SSD1306(framebuf.FrameBuffer):
    def __init__(self, i2c, addr=0x3C, width=128, height=64):
        self.i2c = i2c
        self.addr = addr
        self.width = width
        self.height = height
        self.buffer = bytearray(width * height // 8)
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        for cmd in (
            0xAE,        # 先关显示
            0x20, 0x00,  # 水平寻址：一个字节接一个字节往右、往下走
            0x40,        # 从第 0 行开始显示
            0xA1, 0xC8,  # 左右、上下的扫描方向（按模块的贴法）
            0xA8, 0x3F,  # 64 行
            0xD3, 0x00,
            0xDA, 0x12,
            0x81, 0xCF,  # 亮度
            0xA4, 0xA6,  # 按显存显示，不反色
            0xD5, 0x80,
            0x8D, 0x14,  # 打开内部升压（屏幕靠它点亮）
            0xAF,        # 开显示
        ):
            self.cmd(cmd)
        self.fill(0)
        self.show()

    def cmd(self, c):
        self.i2c.writeto(self.addr, bytes((0x00, c)))

    def show(self):
        for c in (0x21, 0, self.width - 1, 0x22, 0, self.height // 8 - 1):
            self.cmd(c)
        self.i2c.writeto(self.addr, b'\x40' + self.buffer)
