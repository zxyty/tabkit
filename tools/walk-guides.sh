#!/bin/bash
# 逐步翻看每一课的讲解并截图：tools/walk-guides.sh [宽 高]。同时检查讲解卡片有没有超出 3D 画面、挡住顶上的标题栏
: "${CHROME:?set CHROME to a headless Chromium}"; export CHROME
cd "$(dirname "$0")/.."
W=${1:-1440}; H=${2:-900}; TAG=g; [ "$W" -lt 760 ] && TAG=gm
for dir in lessons/*/; do
  n=$(basename "$dir" | cut -c1-2); [ -n "$LESSONS" ] && ! echo "$LESSONS" | grep -qw "$n" && continue
  count=$(node -e "console.log((require('./$dir/lesson.json').guide||[]).length)")
  steps=$(node -e "const n=$count; console.log(JSON.stringify(Array.from({length:n},(_,i)=>({name:'s'+(i+1), js:'tk.showGuide('+i+'); await new Promise(r=>setTimeout(r,500)); const g=document.getElementById(\"guide\").getBoundingClientRect(), s=document.querySelector(\".stage\").getBoundingClientRect(), h=document.querySelector(\".hud\").getBoundingClientRect(); return [Math.round(g.height), Math.round(s.height), g.top < h.bottom - 4 ? \"压住顶栏\" : \"\", innerWidth > 760 && (g.bottom > s.bottom + 1 || g.top < s.top) ? \"超出画面\" : \"\"].filter(String).join(\" \")', wait:900}))))")
  echo "== 第 $n 课 $count 步"
  rm -rf out/$TAG$n; timeout 400 node tools/shot.mjs "http://127.0.0.1:5311/?lesson=$n" out/$TAG$n --steps <(echo "$steps") --w $W --h $H 2>&1 | grep "超出\|压住\|溢出 [1-9]\|rror" | cut -c1-120
done
