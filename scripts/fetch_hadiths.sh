#!/usr/bin/env bash
# Downloads the merged hadith books (about 82 MB: 51,949 texts with their sources and gradings) into data/v6/hadiths.json and
# checks their sha256. Used by run.sh. They are a public release asset of this repo; docs/engine-v7/HADITH-BOOKS.md names the sources.
#
#   scripts/fetch_hadiths.sh [target-file]     default target: data/v6/hadiths.json (nothing happens if it is already there)
#
# Without this file the app works with the hadiths inside data/corpus.json.
# Overrides (tests and forks use them): WAHY_HADITHS_URL, WAHY_HADITHS_SHA256.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

TARGET="${1:-data/v6/hadiths.json}"
URL="${WAHY_HADITHS_URL:-https://github.com/AbderrahimZineddineEsi/Tadqeeq-islamic-lecture-transcription-with-quote-detection/releases/download/hadiths-v1/hadiths.json}"
SHA256="${WAHY_HADITHS_SHA256:-0d6bc328d5dd46bc855cec6bcd6872659d0b0f4e99ba9ebaea7ec95ca5a96cab}"
PART="$TARGET.part"

[ -s "$TARGET" ] && exit 0
mkdir -p "$(dirname "$TARGET")"
rm -f "$PART"
echo "Downloading the hadith books (about 82 MB) into $TARGET ..."
if curl -fL --retry 3 --progress-bar -o "$PART" "$URL" \
  && [ "$( (sha256sum "$PART" 2>/dev/null || shasum -a 256 "$PART") | cut -d' ' -f1)" = "$SHA256" ]; then
  mv "$PART" "$TARGET"
  echo "hadith books ready ($TARGET, sha256 checked)"
else
  rm -f "$PART"
  echo "[WARNING] could not download the hadith books, or the file was not the right one: discarded."
  echo "          The app works with fewer hadith texts until ./run.sh can download them."
fi
exit 0
