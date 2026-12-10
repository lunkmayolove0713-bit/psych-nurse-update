#!/bin/bash
# 毎日の更新：PubMed新着の収集 → Gemini評価（1日の上限つき）→ 静的JSON書き出し
# 使い方: ./daily_update.sh [1日の評価上限(既定90)]
cd "$(dirname "$0")"
H=custom-cred:3774f4dc-02a6-4829-a38d-9e187714c15f@generativelanguage.googleapis.com
MAX=${1:-90}
echo "=== $(date '+%F %T') 収集開始"
python3 -u collector.py --days 7 --no-eval || echo "収集エラー"
sqlite3 data.db "update papers set eval_status='pending' where eval_status='error' and (eval_error like '%403%' or eval_error like '%429%' or eval_error like '%502%' or eval_error like '%503%' or eval_error like '%timeout%')"
done_total=0
while [ $done_total -lt $MAX ]; do
  n=$(sqlite3 data.db "select count(*) from papers where eval_status!='done'")
  echo "== 未評価 $n件 / 本日評価済み $done_total件"; [ "$n" = "0" ] && break
  lim=$(( MAX - done_total )); [ $lim -gt 45 ] && lim=45
  out=$(timeout 780 pplx credentials run $H -- python3 -u collector.py --eval-only --limit $lim 2>&1)
  echo "$out" | tail -5
  k=$(echo "$out" | sed -n 's/^評価 \([0-9]*\)件$/\1/p' | tail -1); k=${k:-0}
  done_total=$(( done_total + k ))
  echo "$out" | grep -q "中断" && { echo "回数制限のため本日は終了"; break; }
  [ "$k" = "0" ] && break
done
python3 export.py
echo "=== $(date '+%F %T') 完了 本日評価 ${done_total}件"
