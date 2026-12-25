"""Is this stretch of words a piece of the Quran, word for word?

    mushaf = Mushaf(settings.corpus_path)
    mushaf.find(["مالك", "يوم", "الدين"])       # Passage(ref="الفاتحة: 4", text="مَالِكِ يَوْمِ الدِّينِ", full="…", places=[])

The engine looks for quotes among all the books at once, and a verse that a hadith also contains («قسمت الصلاة بيني وبين
عبدي…» holds al-Fatihah) can come back as that hadith. On the page an ayah is always an ayah, so exact words of the Quran
are looked up here first. Exact only: a loose match is the engine's work.
"""

from __future__ import annotations

import json
import logging
import threading
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

from wahy.features.study.text import key, loose, similarity

log = logging.getLogger("wahy.study")

LEAST = 3                     # words; a phrase that stands in several places needs more, or a mark that says "ayah"
LONG = 5


@dataclass(frozen=True)
class Passage:
    ref: str
    text: str
    full: str
    places: list[str]


class Mushaf:
    def __init__(self, corpus: Path | None):
        self.corpus = corpus
        self._lock = threading.Lock()
        self._words: list[tuple[str, int]] | None = None       # every written word with its ayah's number in `ayat`
        self._ayat: list[tuple[str, int, str]] = []            # (surah, ayah, text)
        self._at: dict[tuple[str, str], list[int]] = defaultdict(list)

    def find(self, words: list[str], *, called_ayah: bool = False) -> Passage | None:
        self._load()
        assert self._words is not None
        if len(words) < LEAST or not self._words:
            return None
        said = [key(w) for w in words]
        wanted = [loose(k) for k in said]
        hits = []
        for start in self._at.get((wanted[0], wanted[1]), []):
            here = self._words[start:start + len(words)]
            if len(here) == len(words) and self._ayat[here[0][1]][0] == self._ayat[here[-1][1]][0] and all(
                    loose(key(w)) == want and similarity(key(w), k) > 0.6
                    for (w, _), want, k in zip(here, wanted, said, strict=True)):
                hits.append(here)
        if not hits or (len(hits) > 1 and len(words) < LONG and not called_ayah):
            return None
        refs = [self._ref(h[0][1], h[-1][1]) for h in hits]
        first = hits[0]
        full = " ".join(t for _, _, t in self._ayat[first[0][1]:first[-1][1] + 1])
        return Passage(refs[0], " ".join(w for w, _ in first), full, refs[1:12])

    def _ref(self, a: int, b: int) -> str:
        surah, first, last = self._ayat[a][0], self._ayat[a][1], self._ayat[b][1]
        return f"{surah}: {first}" if first == last else f"{surah}: {first}-{last}"

    def _load(self) -> None:
        with self._lock:
            if self._words is not None:
                return
            self._words = []
            try:
                raw = self.corpus.read_text("utf-8") if self.corpus else ""
                at = raw.index('"ayat"')
                rows, _ = json.JSONDecoder().raw_decode(raw, raw.index("[", at))      # not the 39,737 hadiths after it
            except (OSError, ValueError) as e:
                log.warning("no Quran text at %s: %s", self.corpus, e)
                return
            for n, row in enumerate(rows):
                self._ayat.append((row["surahName"], row["a"], row["t"]))
                self._words += [(w, n) for w in row["t"].split() if key(w)]
            keys = [loose(key(w)) for w, _ in self._words]
            for i in range(len(keys) - 1):
                self._at[keys[i], keys[i + 1]].append(i)
