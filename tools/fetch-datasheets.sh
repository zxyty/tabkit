#!/bin/bash
# 把各元件 part.json 里 sources 列出的数据手册下载到本地：tools/fetch-datasheets.sh [目录]（默认 ~/datasheets）
# 手册的版权归各厂家，只供自己查阅：不要提交进仓库，也不要转发。需要 node、curl，装了 poppler-utils 会顺便抽出文字。
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="${1:-$HOME/datasheets}"
case "$(realpath -m "$OUT")/" in "$ROOT"/*) echo "目录不能放在仓库里面" >&2; exit 1;; esac
mkdir -p "$OUT"
cd "$OUT" || exit 1
ROOT="$ROOT" node -e '
const fs=require("fs"),dir=process.env.ROOT+"/parts";
for(const id of fs.readdirSync(dir).sort()){const d=JSON.parse(fs.readFileSync(`${dir}/${id}/part.json`));
(d.sources||[]).forEach((u,k)=>console.log(`${id}__${k+1}\t${u}`));
if(!(d.sources||[]).length)console.error(`没有出处\t${id}`)}' > list.tsv
: > index.tsv
while IFS=$'\t' read -r name url; do
  code=$(curl -sSL --max-time 60 --max-filesize 20000000 -A "datasheet-reader/1.0" -o "$name.part" -w "%{http_code}" "$url" < /dev/null 2>/dev/null)
  if [ "$code" = 200 ] && head -c 5 "$name.part" | grep -q '%PDF'; then
    mv "$name.part" "$name.pdf"; command -v pdftotext >/dev/null && pdftotext -layout "$name.pdf" "$name.txt" 2>/dev/null
    printf '%s\t已保存\t%s\n' "$name" "$url" >> index.tsv
  else
    rm -f "$name.part"; printf '%s\t没存下（返回 %s，或者不是 PDF）\t%s\n' "$name" "$code" "$url" >> index.tsv
  fi
done < list.tsv
cut -c1-200 index.tsv; du -sh .
