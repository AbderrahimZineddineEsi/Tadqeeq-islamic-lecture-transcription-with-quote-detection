"""Paragraphs, lists, matn phrases, quotes and punctuation, without letting a model touch a word.

    pieces = cut_pieces(heard, sections)
    marks = lay_out(piece, heard, models)      # {"0": ["{{"], "3": ["}}", ":"], "9": [".", "\\n"], …}

The model copies about 220 words and puts marks between them. Code lines its copy up with the heard words, keeps the marks
and throws its words away (`project`), so whatever it changed in the text never arrives. The marks are keyed by position:
"3" is "before the piece's word 3" (and the last position is "after the last word").
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from itertools import pairwise
from typing import Any

from wahy.core.ai.types import AiError
from wahy.features.study.listen import UNCLEAR, Heard
from wahy.features.study.models import ModelPool
from wahy.features.study.outline import Section
from wahy.features.study.text import PUNCT, bare, key, matcher

log = logging.getLogger("wahy.study")

PIECE_WORDS = 220
WALL = 45                    # words in a row without a mark: then another model is asked too
# a mark token, or a word
_TOKEN = re.compile(r"\n|\{\{|\}\}|\*\*|//|[«»﴿﴾]|(?<=\n)[#-] (?=\S)|^[#-] (?=\S)|(?<=\n)[سج]: (?=\S)|^[سج]: (?=\S)"
                    r"|[.،؛:؟!]|[^\s{}*«»﴿﴾.،؛:؟!/]+|/")
_MARK = re.compile(r"\n|\{\{|\}\}|\*\*|//|[«»﴿﴾]|[#-] |[سج]: |[.،؛:؟!]")

PROMPT = """You lay out one piece of the transcript of a spoken Arabic Islamic lesson, like a careful student preparing a \
tafrigh. Copy the text EXACTLY, word for word, in order. You may only add marks and punctuation:
- a line break starts a new paragraph. A paragraph is ONE point, usually 20 to 60 words. Start a new one whenever he \
returns to the book with "قال", moves to a new ruling, view, proof or example. Never return one long block;
- {{ }} around the words of the explained book (matn) that are read or repeated before being explained, usually after \
"قال" or "قوله". Only the book's own words;
- « » around the spoken words of a hadith only (not the introduction "قال النبي ﷺ", and not other people's sayings);
- ﴿ ﴾ around the words of an ayah only;
- a line beginning with "- " for each item, only when the sheikh himself counts or lists;
- a line beginning with "# " for a short question or announcement that opens a new mas'ala ("المسألة الأولى: هل يجوز…؟");
- ** ** around a short spoken opening of a paragraph that names a division, a view or an example ("القول الثاني", "الأمر \
الأول", "مثال ذلك", "التوحيد في اللغة"): 1 to 6 words, once in a paragraph at most;
- a line beginning with "س: " where a listener asks a question and "ج: " where the sheikh starts to answer it;
- // between the two halves of a line of poetry, each verse on its own line;
- punctuation: . ، ؛ : ؟
Example input: طيب بدأ الشيخ بذكر أنواع الصوم قال وواجب أي أن وجوبه دون ذلك قال وهو المنذور فإذا نذر الشخص صوما وجب عليه \
والدليل على ذلك قول النبي صلى الله عليه وسلم من نذر أن يطيع الله فليطعه
Example output: طيب، بدأ الشيخ بذكر أنواع الصوم.
قال: {{وواجب}}، أي أن وجوبه دون ذلك.
قال: {{وهو المنذور}}، فإذا نذر الشخص صوما وجب عليه.
**والدليل على ذلك**: قول النبي صلى الله عليه وسلم: «من نذر أن يطيع الله فليطعه».
Never add, drop, replace, correct or reorder a word, even if it looks wrong. Return only the marked text."""


@dataclass
class Piece:
    section: int
    i: int
    j: int


def cut_pieces(heard: list[Heard], sections: list[Section], size: int = PIECE_WORDS) -> list[Piece]:
    """Each section in pieces of about `size` words, cut only where a sentence ends."""
    out: list[Piece] = []
    for n, s in enumerate(sections):
        i = s.i
        while i < s.j:
            j = s.j
            if s.j - i > size * 1.4:
                ends = [q + 1 for q in range(i + size - 60, min(s.j - 40, i + size + 90))
                        if heard[q].w[-1:] in ".؟!" and not heard[q].w.endswith("...")]
                j = min(ends, key=lambda q: abs(q - i - size)) if ends else i + size
            out.append(Piece(n, i, j))
            i = j
    return out


def project(words: list[str], marked: str) -> tuple[dict[int, list[str]], float, list[tuple[str, str]]]:
    """The marks of a model's copy on the positions of the real `words`: (marks, how much of the copy matched,
    the words the model tried to change)."""
    copy: list[str] = []
    at: dict[int, list[str]] = {}
    for token in _TOKEN.findall(marked.strip()):
        if _MARK.fullmatch(token):
            at.setdefault(len(copy), []).append(token)
        elif key(token) or token == UNCLEAR:
            copy.append(token)
    a = [key(w) or w for w in words]
    b = [key(w) or w for w in copy]
    m = matcher(a, b)
    position: dict[int, int] = {}
    changed: list[tuple[str, str]] = []
    for tag, i1, i2, j1, j2 in m.get_opcodes():
        for q in range(j1, j2 + 1):
            position.setdefault(q, min(i2, i1 + q - j1))
        if tag != "equal":
            changed.append((" ".join(words[i1:i2]), " ".join(copy[j1:j2])))
    marks: dict[int, list[str]] = {}
    for q in sorted(at):
        marks.setdefault(position.get(q, len(a)), []).extend(at[q])
    same = sum(x.size for x in m.get_matching_blocks())
    return marks, same / max(1, len(a)), changed


def own_marks(words: list[str]) -> dict[int, list[str]]:
    """The listener's own punctuation, with a new paragraph at the first sentence end after 45 words: the layout of a
    piece no model could be asked about."""
    marks: dict[int, list[str]] = {}
    since = 0
    for i, w in enumerate(words):
        since += 1
        tail = re.search(r"[.،؛:؟!]+$", w.replace("?", "؟").replace(",", "،"))
        if tail:
            marks[i + 1] = [tail.group()[-1]]
            if since >= 45 and tail.group()[-1] in ".؟!":
                marks[i + 1].append("\n")
                since = 0
    return marks


def longest_run(n: int, marks: dict[int, list[str]]) -> int:
    """The most words in a row without any punctuation or line break: a wall of text nobody can follow."""
    stops = sorted({0, n, *(p for p, tokens in marks.items() if any(t == "\n" or t in PUNCT for t in tokens))})
    return max((b - a for a, b in pairwise(stops)), default=0)


def lay_out(piece: Piece, heard: list[Heard], models: ModelPool, kind: str = "sharh", *,
            turn: int = 0) -> dict[str, Any]:
    """{"marks", "match", "changed", "model"} of one piece."""
    raw = [h.w for h in heard[piece.i:piece.j]]
    words = [bare(w) or w for w in raw]
    note = "This piece is a passage of the book read aloud: put its words in {{ }}, verse by verse if it is a poem. "\
        "Leave outside {{ }}, on a line of their own, words said to the reader (نعم، سم يا شيخ، أحسنت، بارك الله فيك).\n" \
        if kind == "matn" else \
        "In this piece listeners ask and the sheikh answers, often without a pause. Begin EVERY question with \"س: \" and " \
        "EVERY answer with \"ج: \", each on a line of its own, also a short one (نعم، لا).\n" if kind == "question" else ""
    best: dict[str, Any] | None = None
    tried: set[str] = set()
    for _ in range(3):
        try:
            reply = models.ask("layout", prompt=note + "Input: " + " ".join(words) if note else " ".join(words),
                               system=PROMPT, max_output_tokens=8000, turn=turn, avoid=tried)
        except AiError:
            if best:
                break
            raise
        tried.add(reply.model)
        text = re.sub(r"^\s*(?:Output:|```\w*)\s*|```\s*$", "", reply.text.replace("**\n", "**"))
        marks, match, changed = project(words, text)
        wall = longest_run(len(words), marks)
        if best is None or (match >= 0.9, -max(wall, WALL), match) > (best["match"] >= 0.9, -max(best["wall"], WALL), best["match"]):
            best = {"wall": wall, "marks": {str(k): v for k, v in marks.items()}, "match": round(match, 3), "changed": changed,
                    "model": reply.model}
        if match >= 0.9 and wall <= WALL:
            break
        if wall > WALL and "NO punctuation" not in note:
            note += "The input has long stretches with NO punctuation. Add it, and start new paragraphs.\n"
    if best is None or best["match"] < 0.75:         # a copy this different can't place marks reliably
        return {"marks": {str(k): v for k, v in own_marks(raw).items()}, "match": best["match"] if best else 0.0,
                "changed": [], "model": None}
    return best
