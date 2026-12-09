#!/bin/bash
# 資格情報の有効期限(15分)内に収まるよう、少しずつ評価を繰り返す
cd "$(dirname "$0")"
H=custom-cred:3774f4dc-02a6-4829-a38d-9e187714c15f@generativelanguage.googleapis.com
for i in $(seq 1 60); do
  n=$(sqlite3 data.db "select count(*) from papers where eval_status!='done'")
  echo "== round $i pending=$n"; [ "$n" = "0" ] && break
  sqlite3 data.db "update papers set eval_status='pending' where eval_status='error' and (eval_error like '%403%' or eval_error like '%429%' or eval_error like '%502%' or eval_error like '%503%' or eval_error like '%timeout%')"
  timeout 780 pplx credentials run $H -- python3 -u collector.py --eval-only --limit 45
  sleep 5
done
