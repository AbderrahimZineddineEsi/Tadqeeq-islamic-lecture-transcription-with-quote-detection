"""Comparing Arabic words: what counts as "the same word", and lining up two word lists.

    norm("الصَّلَاة")                         # ["الصلاه"]
    key("الصَّلَاة،")                         # "الصلاه"
    for tag, i1, i2, j1, j2 in opcodes(a, b): ...

`norm` ignores vowels, tatweel, punctuation and the spellings that change nothing in the word (أإآ/ا, ى/ي, ة/ه).
It never ignores a letter that changes the word, because two different words must never look the same here.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from difflib import SequenceMatcher

PUNCT = ".،؛:؟!"
_MARKS = re.compile("[\u064b-\u065f\u0670\u0640\u06d6-\u06ed]")
_LETTERS = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي"})
_NOISE = re.compile(r"\[[^\]]*\]|\((?:قارئ|سائل|القارئ|السائل)\)")
_STRIP = re.compile(r"[«»﴿﴾{}()\[\]\"“”*#.،؛:؟!,;?…]")


def norm(text: str) -> list[str]:
    """The words of `text` without vowels, punctuation, notes in brackets and spelling variants."""
    text = _NOISE.sub(" ", text).replace("ﷺ", " صلى الله عليه وسلم ")
    text = _MARKS.sub("", text).translate(_LETTERS)
    return re.sub(r"[^\u0621-\u064a0-9 ]", " ", text).split()


def key(word: str) -> str:
    """One written word as one comparable string ("" when it holds no letters)."""
    return "".join(norm(word))


def loose(word_key: str) -> str:
    """The key without the letters the mushaf writes its own way (الصلوة, ءامنوا). For the Quran only: in a hadith
    every letter counts."""
    return re.sub("[ءويا]", "", word_key) if len(word_key) > 3 else word_key


def bare(word: str) -> str:
    """The word as heard, without the punctuation and marks around it."""
    return _STRIP.sub("", word)


def matcher(a: Sequence[str], b: Sequence[str]) -> SequenceMatcher[str]:
    return SequenceMatcher(None, a, b, autojunk=False)


def opcodes(a: Sequence[str], b: Sequence[str]) -> list[tuple[str, int, int, int, int]]:
    return matcher(a, b).get_opcodes()


def equal_pairs(a: Sequence[str], b: Sequence[str]) -> dict[int, int]:
    """{index in a: index in b} for the words the two lists share, in order."""
    return {m.a + k: m.b + k for m in matcher(a, b).get_matching_blocks() for k in range(m.size)}


def similarity(a: str, b: str) -> float:
    """How alike two words sound on paper, 0 to 1."""
    return SequenceMatcher(None, a, b).ratio() if a and b else 0.0


def clock(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"
