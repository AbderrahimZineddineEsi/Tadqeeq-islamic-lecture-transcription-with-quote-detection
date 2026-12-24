#!/usr/bin/env bash
# Builds the meaning index in turns of a few minutes; the lock is given back between turns. Run it again to resume.
#   PYTHON=.../python LOCK=".../run_heavy.sh gpu" scripts/engine_meaning/index.sh <out>
cd "$(dirname "$0")/../.." || exit 1
code=3
while [ $code = 3 ]; do
  $LOCK env HF_HUB_DISABLE_PROGRESS_BARS=1 "$PYTHON" scripts/engine_meaning/index.py --corpus data/corpus.json --books data/v6/hadiths.json --out "$1"
  code=$?
  sleep 5
done
exit $code
