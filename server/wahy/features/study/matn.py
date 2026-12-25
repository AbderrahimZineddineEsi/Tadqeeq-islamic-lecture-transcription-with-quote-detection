"""The explained book (matn), when the owner pastes a copy of it: the printed wording beside what was heard.

    book = MatnBook(pasted_text)
    hit = book.find(["ويشترط", "له", ...])       # MatnHit(lines=[["…"]], coverage=0.93, differs=[…]) or None

The pasted text is the only written source for the matn. Nothing is filled in from memory: a passage that is not in the
pasted copy stays "as read in the lesson".
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from wahy.features.study.text import key, matcher

_HALVES = re.compile(r"\s{3,}|\t+|\s*(?:\*{2,}|//|…|\.{3,}|\|)\s*")
_VERSE_NO = re.compile(r"(?:^|(?<=\s))[(\[]?[\d٠-٩]{1,4}[)\]]?\s*[-–.)]\s*")


@dataclass
class MatnHit:
    start: int                                   # first and last+1 word in the book
    end: int
    coverage: float                              # share of the heard words found in the passage
    lines: list[list[str]]                       # printed lines; a verse has two halves
    differs: list[dict[str, str]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {"start": self.start, "end": self.end, "coverage": round(self.coverage, 2), "lines": self.lines,
                "differs": self.differs}


class MatnBook:
    def __init__(self, text: str):
        self.words: list[str] = []
        self.keys: list[str] = []
        self.place: list[tuple[int, int]] = []   # (line, half) of each word
        self.text = text
        line_no = 0
        for raw in text.replace("\r", "\n").split("\n"):
            numbered = len(_VERSE_NO.findall(raw)) >= 2
            for line in (_VERSE_NO.split(raw) if numbered else [_VERSE_NO.sub("", raw, count=1)]):
                if not line.strip():
                    continue
                halves = [h for h in _HALVES.split(line.strip()) if h.strip()]
                if len(halves) != 2:
                    halves = [" ".join(halves)]
                for n, half in enumerate(halves):
                    for word in half.split():
                        self.words.append(word)
                        self.keys.append(key(word))
                        self.place.append((line_no, n))
                line_no += 1

    def __bool__(self) -> bool:
        return bool(self.words)

    def find(self, heard: list[str], *, least: float = 0.6) -> MatnHit | None:
        """The passage of the book these words read, or None. Compared word by word, so a different reading still
        finds its place and is listed in `differs`."""
        keys = [key(w) for w in heard]
        n = len(keys)
        if n < 2 or not self.words:
            return None
        anchor = matcher(self.keys, keys).find_longest_match()
        if anchor.size < min(3, n):
            return None
        slack = max(6, n // 4)
        lo = max(0, anchor.a - anchor.b - slack)
        hi = min(len(self.keys), anchor.a + (n - anchor.b) + slack)
        # words of one letter pair ("في") match anywhere: only runs of two or more, or runs beside the main one, count
        blocks = [b for b in matcher(self.keys[lo:hi], keys).get_matching_blocks() if b.size]
        solid = [b for b in blocks if b.size >= 2]
        if not solid:
            return None
        a0, a1 = lo + solid[0].a, lo + solid[-1].a + solid[-1].size
        b0, b1 = solid[0].b, solid[-1].b + solid[-1].size
        # a last or first word read another way (والثناء for والثنا) still belongs to its half of the verse
        while b1 < n and n - b1 <= 2 and a1 < len(self.keys) and self.place[a1] == self.place[a1 - 1]:
            a1, b1 = a1 + 1, b1 + 1
        while 0 < b0 <= 2 and a0 > 0 and self.place[a0 - 1] == self.place[a0]:
            a0, b0 = a0 - 1, b0 - 1
        coverage = sum(b.size for b in blocks if b0 <= b.b < b1) / n
        if coverage < least:
            return None
        differs = []
        for tag, i1, i2, j1, j2 in matcher(self.keys[a0:a1], keys[b0:b1]).get_opcodes():
            if tag != "equal":
                differs.append({"book": " ".join(self.words[a0 + i1:a0 + i2]),
                                "heard": " ".join(heard[b0 + j1:b0 + j2])})
        return MatnHit(a0, a1, coverage, self.lines(a0, a1), differs)

    def lines(self, start: int, end: int) -> list[list[str]]:
        out: list[list[str]] = []
        last: tuple[int, int] | None = None
        for word, (line, half) in zip(self.words[start:end], self.place[start:end], strict=True):
            if last is None or line != last[0]:
                out.append([word])
            elif half != last[1]:
                out[-1].append(word)
            else:
                out[-1][-1] += " " + word
            last = (line, half)
        return out
