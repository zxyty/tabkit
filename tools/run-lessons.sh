#!/bin/bash
# 在无头浏览器里把每一课走一遍：tools/run-lessons.sh [宽 高] 。每课输出各步的结果和有没有横向溢出
: "${CHROME:?set CHROME to a headless Chromium}"; export CHROME
cd "$(dirname "$0")/.."
W=${1:-1440}; H=${2:-900}; TAG=v; [ "$W" -lt 760 ] && TAG=m
for n in ${LESSONS:-00 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70 71 72 73 74 75 76 77 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95 96 97 98 99 100 101 102 103 104 105 106 107 108 109 110}; do
  echo "== 第 $n 课（${W}×${H}）"
  timeout 300 node tools/shot.mjs "http://127.0.0.1:5311/?lesson=$n&noguide=1" out/$TAG$n --steps tools/steps-lesson$n.json --w $W --h $H 2>&1 | grep "→\|溢出 [1-9]\|Error\|error" | cut -c1-190
done
