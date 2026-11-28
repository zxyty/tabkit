#!/bin/bash
# 把一个 Arduino 草图编成 Uno（ATmega328P，16MHz）的 .hex：tools/build-arduino.sh SKETCH.ino OUT.hex
# 需要 gcc-avr、avr-libc 和 Arduino AVR 核心（Debian：apt install gcc-avr avr-libc arduino-core-avr）。
# 以后由 apps/server 的编译服务调用；现在用来生成课程自带的固件。
set -euo pipefail
SKETCH=$1; OUT=$2
ARD=${ARDUINO_AVR:-/usr/share/arduino/hardware/arduino/avr}
CORE=$ARD/cores/arduino; VARIANT=$ARD/variants/standard
B=$(mktemp -d); trap 'rm -rf "$B"' EXIT
FLAGS="-Os -mmcu=atmega328p -DF_CPU=16000000L -DARDUINO=10819 -DARDUINO_AVR_UNO -DARDUINO_ARCH_AVR -ffunction-sections -fdata-sections -flto -I$CORE -I$VARIANT -w"
{ echo '#include <Arduino.h>'; echo '#line 1 "sketch.ino"'; cat "$SKETCH"; } > "$B/sketch.cpp"
OBJS=()
for f in "$CORE"/*.c "$CORE"/*.S; do o="$B/$(basename "$f").o"; avr-gcc $FLAGS -std=gnu11 -x assembler-with-cpp -c "$f" -o "$o" 2>/dev/null || avr-gcc $FLAGS -std=gnu11 -c "$f" -o "$o"; OBJS+=("$o"); done
for f in "$CORE"/*.cpp "$B/sketch.cpp"; do o="$B/$(basename "$f").o"; avr-g++ $FLAGS -std=gnu++11 -fno-exceptions -fno-threadsafe-statics -fpermissive -c "$f" -o "$o"; OBJS+=("$o"); done
avr-gcc $FLAGS -Wl,--gc-sections "${OBJS[@]}" -o "$B/sketch.elf" -lm
avr-objcopy -O ihex -R .eeprom "$B/sketch.elf" "$OUT"
avr-size "$B/sketch.elf" | tail -1
