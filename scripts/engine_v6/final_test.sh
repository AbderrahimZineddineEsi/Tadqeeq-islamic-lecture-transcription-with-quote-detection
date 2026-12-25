#!/usr/bin/env bash
# The final test, once: final_test.sh LECTURES.jsonl LABELS.json LAYA_DIR OUT_DIR   (RUN and GPU: launch prefixes, e.g. a lock)
set -euo pipefail
L=$1 G=$2 LAYA=$3 O=$4; mkdir -p "$O"
f() { $RUN node --max-old-space-size=2700 --no-warnings scripts/engine_v6/findings.ts --lectures "$L" --out "$O/$1.jsonl" --engine "$2" "${@:3}"; }
B=(--books data/v6/hadiths.json)
rm -f "$O"/v*.jsonl
f v5_old v5; f v5 v5 "${B[@]}"; f v6 v6 "${B[@]}"; f v7 v7 "${B[@]}"; f v7l v7:loose "${B[@]}" --envelopes
server/.venv/bin/python - "$O" <<'P'
import json, sys
with open(sys.argv[1] + "/passages.jsonl", "w") as o:
    for d in map(json.loads, open(sys.argv[1] + "/v7l.jsonl")):
        for k, e in enumerate(d["envelopes"]):
            o.write(json.dumps({"id": f"{d['id']}|{k}", "state": e["state"], "questions": {"verdict": e["questions"]["verdict"]}}, ensure_ascii=False) + "\n")
P
$GPU server/.venv/bin/python scripts/laya_v4/predict.py "$LAYA" "$O/laya.json" "$O/passages.jsonl"
server/.venv/bin/python -W ignore scripts/engine_v6/final_test.py "$G" "$O" "$(server/.venv/bin/python -c 'import json,sys; print(json.load(open("server/wahy/features/verification/joint.json"))["model"])')" | tee "$O/result.txt"
