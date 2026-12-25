#!/usr/bin/env bash
# One full round of training engine v7: measure, first stage, pool of findings, second stage, final cross-validated findings.
#   round.sh <work folder> <name=labels.json[,more.json]=lectures.jsonl> ...
# Every named set is trained on; score.py is run on all of them. Files of a finished step are kept: delete them to redo it.
# STAGES=1 stops after the first stage and leaves the second out of the model file. HEAVY and TRAIN: what to put before the
# commands that load the engine, and before the trainings (1.5 GB).
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$1"; shift
python="${PYTHON:-python3}"; heavy="${HEAVY:-}"; train="${TRAIN:-$heavy}"; stages="${STAGES:-2}"; model=engine/models/v7/decision.json
node_="node --max-old-space-size=2700"; books=data/v6/hadiths.json
mkdir -p "$work" "$(dirname "$model")"
first=(); second=()
for set in "$@"; do
  IFS== read -r name labels lectures <<< "$set"
  [ -s "$work/C_$name.jsonl" ] || { $heavy $node_ scripts/engine_v6/candidates.ts "data/corpus.json,$books" "$lectures" "$work/C_$name.part" && mv "$work/C_$name.part" "$work/C_$name.jsonl"; }
  first+=("$labels=$work/C_$name.jsonl"); second+=("$labels=$work/P_$name.jsonl")
done
[ -s "$work/oof.json" ] || $train $python -W ignore scripts/engine_v6/train.py first --out "$model" --save-oof "$work/oof.json" --full "${first[@]}"
judged=(--oof "$work/oof.json")
if [ "$stages" = 2 ]; then
  for set in "$@"; do
    IFS== read -r name labels lectures <<< "$set"
    [ -s "$work/P_$name.jsonl" ] || { $heavy $node_ scripts/engine_v6/findings.ts --books "$books" --lectures "$lectures" --oof "$work/oof.json" --pool "$work/P_$name.part" && mv "$work/P_$name.part" "$work/P_$name.jsonl"; }
  done
  $train $python -W ignore scripts/engine_v6/train.py second --out "$model" --save-oof "$work/oof2.json" --full "${second[@]}"
  judged+=(--oof2 "$work/oof2.json")
fi
for set in "$@"; do
  IFS== read -r name labels lectures <<< "$set"
  $heavy $node_ scripts/engine_v6/findings.ts --books "$books" --lectures "$lectures" "${judged[@]}" --out "$work/F${stages}_$name.jsonl"
  echo "== $name, $stages stage(s), with the please-check list"; $python scripts/engine_v6/score.py "$labels" "$work/F${stages}_$name.jsonl"
  echo "== $name, $stages stage(s), alone"; $python scripts/engine_v6/score.py "$labels" "$work/F${stages}_$name.jsonl" --accepted
done
