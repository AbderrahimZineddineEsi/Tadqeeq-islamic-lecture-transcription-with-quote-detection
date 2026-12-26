#!/usr/bin/env bash
# Prints the optional parts that run.sh installs, one a line: those asked for in WAHY_EXTRAS, and those that are installed
# already, because `uv sync` removes every part that is not named. So `WAHY_EXTRAS="laya" ./run.sh` is needed only once.
# WAHY_EXTRAS=none takes the optional parts out again.
#
#   scripts/wanted_extras.sh [folder of the virtual environment]     default: server/.venv
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
VENV="${1:-server/.venv}"

[ "${WAHY_EXTRAS:-}" = "none" ] && exit 0
installed() { compgen -G "$VENV/lib/python*/site-packages/$1/__init__.py" >/dev/null; }
{
  for e in ${WAHY_EXTRAS:-}; do echo "$e"; done
  if installed laya; then echo laya; fi
  if installed faster_whisper; then echo local-asr; fi
} | sort -u
