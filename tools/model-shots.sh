#!/bin/bash
# 每个元件模型拍一张近景：tools/model-shots.sh [元件名…]
: "${CHROME:?set CHROME to a headless Chromium}"; export CHROME
cd "$(dirname "$0")/.."
for m in ${@:-breadboard led resistor button plug oled aht20 battery router trimpot ldr buzzer slide pir tplboard tplboard2 tplsmall tplfan rgb relay ecap motor servo timed}; do
  timeout 200 node tools/shot.mjs "http://127.0.0.1:5311/model.html?m=$m" out/models --steps <(echo "[{\"name\":\"$m\",\"wait\":2500}]") --w 1000 --h 700 2>&1 | grep -v "^$" | cut -c1-200
done
