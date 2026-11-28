#!/bin/bash
# 编处理器核心的自检程序（需要 gcc-riscv64-unknown-elf）：tools/build-rv-tests.sh
# 产物 packages/mcu-esp32c3/test/prog/bin/*.bin 提交进仓库，这样跑测试不需要交叉编译器。
set -euo pipefail
cd "$(dirname "$0")/../packages/mcu-esp32c3/test/prog"
mkdir -p bin
for march in rv32imc rv32im; do for opt in O0 O2 Os; do
  name=test-$march-$opt
  riscv64-unknown-elf-gcc -march=${march}_zicsr -mabi=ilp32 -$opt -ffreestanding -nostdlib -nostartfiles -Wall -T link.ld crt0.S test.c -lgcc -o bin/$name.elf
  riscv64-unknown-elf-objcopy -O binary bin/$name.elf bin/$name.bin
  echo "$name: $(stat -c %s bin/$name.bin) bytes"
  rm bin/$name.elf
done; done
