# AHT20 温湿度传感器（I2C，地址 0x38）的最小驱动
import time


def _crc8(data):                       # 数据手册给的校验算法
    c = 0xFF
    for b in data:
        c ^= b
        for _ in range(8):
            c = ((c << 1) ^ 0x31) & 0xFF if c & 0x80 else (c << 1) & 0xFF
    return c


class AHT20:
    def __init__(self, i2c, addr=0x38):
        self.i2c = i2c
        self.addr = addr
        time.sleep_ms(40)              # 上电后要等一会儿
        if not self.i2c.readfrom(self.addr, 1)[0] & 0x08:
            self.i2c.writeto(self.addr, b'\xbe\x08\x00')    # 还没校准：初始化
            time.sleep_ms(10)

    def read(self):
        """测一次，返回 (温度℃, 湿度%)"""
        self.i2c.writeto(self.addr, b'\xac\x33\x00')        # 开始测量
        time.sleep_ms(80)              # 测量要 80 毫秒
        d = self.i2c.readfrom(self.addr, 7)
        while d[0] & 0x80:             # 还在忙就再等等
            time.sleep_ms(10)
            d = self.i2c.readfrom(self.addr, 7)
        if _crc8(d[:6]) != d[6]:
            raise OSError('AHT20 数据校验不对')
        hum = ((d[1] << 12) | (d[2] << 4) | (d[3] >> 4)) * 100 / 1048576
        temp = (((d[3] & 0x0F) << 16) | (d[4] << 8) | d[5]) * 200 / 1048576 - 50
        return temp, hum
