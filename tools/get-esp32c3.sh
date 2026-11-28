#!/bin/bash
# 取 ESP32-C3 模拟要用的两个官方文件，放到 out/esp32c3/（不进仓库）：
#   · MicroPython 官方固件 ESP32_GENERIC_C3（micropython.org，MIT 许可）
#   · 乐鑫公开的芯片 ROM（github.com/espressif/esp-rom-elfs，Apache-2.0）：固件启动和运行都要调用芯片里固化的这段代码
# 两个文件只在模拟器里执行。校验值写死在这里，下载到的东西不对就不用。
set -euo pipefail
cd "$(dirname "$0")/.."
D=out/esp32c3; mkdir -p "$D"
FW=ESP32_GENERIC_C3-20260824-v1.29.0.bin
ROMS=esp-rom-elfs-20260528
get() { [ -s "$D/$2" ] || curl -fL --retry 3 --max-time 300 -o "$D/$2" "$1"; }
get "https://micropython.org/resources/firmware/$FW" micropython.bin
get "https://github.com/espressif/esp-rom-elfs/releases/download/20260528/$ROMS.tar.gz" "$ROMS.tar.gz"
check() { local want=$1 file=$2; local got; got=$(sha256sum "$D/$file" | cut -d' ' -f1); if [ -n "$want" ] && [ "$got" != "$want" ]; then echo "校验值不对：$file 是 $got，应该是 $want" >&2; exit 1; fi; echo "$got  $file"; }
check "${SHA_FW:-bf72ed9eb88ad3a8f49d02c3d371f9ea34c90a8a303aeb9e324d8efd4a2a655a}" micropython.bin
check "${SHA_ROMS:-caa463d3cbef2430a5a35847c1d9f2f152403b17a802050927ff60c8da54fe46}" "$ROMS.tar.gz"
# ROM 包里取 C3 的 ELF（rev3 = ECO3，市面上的 ESP32-C3-MINI-1 多是这一版）
tar -xzf "$D/$ROMS.tar.gz" -C "$D" --wildcards '*esp32c3_rev3_rom.elf' 2>/dev/null || tar -xzf "$D/$ROMS.tar.gz" -C "$D"
ls -la "$D" | grep -E 'micropython|esp32c3'
