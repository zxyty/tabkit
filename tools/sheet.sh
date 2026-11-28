#!/bin/bash
# 把一批截图拼成总览图（用网页排版，再让无头浏览器拍下来）：tools/sheet.sh 输出目录 名字 总宽 总高 每张宽 图…
: "${CHROME:?set CHROME to a headless Chromium}"; export CHROME
cd "$(dirname "$0")/.."
OUT=$1; NAME=$2; W=$3; H=$4; IW=$5; shift 5; mkdir -p "$OUT"; P="$PWD/$OUT/$NAME.html"
{ echo '<body style="margin:0;background:#e0457b;display:flex;flex-wrap:wrap;gap:6px;align-content:flex-start">'
  for f in "$@"; do echo "<figure style=\"margin:0;position:relative;width:${IW}px\"><img src=\"file://$PWD/$f\" style=\"width:100%;display:block\"><figcaption style=\"position:absolute;left:0;bottom:0;background:#000;color:#fd0;font:12px monospace;padding:1px 4px\">$(basename "$(dirname "$f")")/$(basename "$f" .png)</figcaption></figure>"; done; } > "$P"
timeout 200 node tools/shot.mjs "file://$P" "$OUT" --steps <(echo "[{\"name\":\"$NAME\",\"wait\":1500}]") --w $W --h $H | cut -c1-80
