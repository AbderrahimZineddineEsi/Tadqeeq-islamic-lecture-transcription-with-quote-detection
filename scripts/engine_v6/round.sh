#!/usr/bin/env bash
# One full round of training engine v7: measure the candidates, train, write the cross-validated findings and score them.
#   round.sh <work folder> <name=labels.json[,more.json]=lectures.jsonl> ...
# Every named set is trained on; score.py is run on all of them. Files of a finished step are kept: delete them to redo it.
# HEAVY and TRAIN: what to put before the commands that load the engine, and before the training (1.5 GB).
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$1"; shift
python="${PYTHON:-python3}"; heavy="${HEAVY:-}"; train="${TRAIN:-$heavy}"; model=engine/models/v7/decision.json
node_="node --max-old-space-size=2700"; books=data/v6/hadiths.json
mkdir -p "$work" "$(dirname "$model")"
sets=()
for set in "$@"; do
  IFS== read -r name labels lectures <<< "$set"
  [ -s "$work/C_$name.jsonl" ] || { $heavy $node_ scripts/engine_v6/candidates.ts "data/corpus.json,$books" "$lectures" "$work/C_$name.part" && mv "$work/C_$name.part" "$work/C_$name.jsonl"; }
  sets+=("$labels=$work/C_$name.jsonl")
done
[ -s "$work/oof.json" ] || $train $python -W ignore scripts/engine_v6/train.py --out "$model" --save-oof "$work/oof.json" --full "${sets[@]}"
for set in "$@"; do
  IFS== read -r name labels lectures <<< "$set"
  $heavy $node_ scripts/engine_v6/findings.ts --books "$books" --lectures "$lectures" --oof "$work/oof.json" --out "$work/F_$name.jsonl"
  echo "== $name, with the please-check list"; $python scripts/engine_v6/score.py "$labels" "$work/F_$name.jsonl"
  echo "== $name, alone"; $python scripts/engine_v6/score.py "$labels" "$work/F_$name.jsonl" --accepted
done
