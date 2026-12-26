"""The finished study page as data: blocks that point at heard words. Pure code, no model, rebuilt at any time.

    doc = build(heard, sections, pieces, layouts, quotes=…, maybe=…, doubts=…, book=…, review=…, info=…)

`doc["words"]` is every heard word once, in order: [text, start seconds, punctuation after it]. A block says which words
it holds ([i, j)) and its spans, which never overlap, say what some of them are. So nothing can be lost, added or moved on the way to the page
(`check` proves it), and a tap on any line knows its second of the recording.

Block types: heading (machine-made title, holds no words), matn, para, lead, item, question, answer, poem.
Span kinds:  matn, bold, quote (ref = quote id), unmatched (looks like a quote, not found in our books), half (the second
             half of a verse starts here).
"""

from __future__ import annotations

import re
from bisect import bisect_right
from dataclasses import dataclass, field
from typing import Any

from wahy.features.study.doubts import Doubt
from wahy.features.study.layout import Piece
from wahy.features.study.listen import Heard, agreement
from wahy.features.study.matn import MatnBook
from wahy.features.study.outline import Section
from wahy.features.study.quotes import Quote
from wahy.features.study.text import bare, key

LONG_PARA, MATN_LINE = 110, 8
NEAR = 35                       # words a heading may move to reach the end of a sentence
SHORT_READING = 60              # a passage this short stands under the heading of its explanation
LINE_TYPES = {"- ": "item", "# ": "lead", "س: ": "question", "ج: ": "answer"}
OPEN = {"{{": ("matn", "}}"), "«": ("quote", "»"), "﴿": ("ayah", "﴾")}
CLOSE = {close: name for name, close in OPEN.values()}


@dataclass
class Review:
    """What the owner decided: corrections (the heard word stays in `words`), places heard and found right, titles."""

    fixes: list[dict[str, Any]] = field(default_factory=list)        # {i, j, text, old, at}
    checked: list[int] = field(default_factory=list)                 # doubts heard again and right as they are
    titles: dict[str, str] = field(default_factory=dict)             # first word of the section → its title
    refused: list[dict[str, Any]] = field(default_factory=list)      # {i, j, ref}: marked as a quote, but the sheikh's own words

    def refuses(self, i: int, j: int) -> bool:
        return any(i < r["j"] and r["i"] < j for r in self.refused)


@dataclass
class _Block:
    type: str
    i: int
    j: int
    section: int
    spans: list[dict[str, Any]] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)

    def as_dict(self, n: int) -> dict[str, Any]:
        return {"id": f"b{n}", "type": self.type, "i": self.i, "j": self.j, "spans": self.spans, **self.extra}


def marked_spans(pieces: list[Piece], layouts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [s for piece, layout in zip(pieces, layouts, strict=True) for s in _read_marks(piece, layout)[1]]


def marked_words(pieces: list[Piece], layouts: list[dict[str, Any]]) -> set[int]:
    """The heard words the layout model put inside any quote or matn mark."""
    out: set[int] = set()
    for piece, layout in zip(pieces, layouts, strict=True):
        for s in _read_marks(piece, layout)[1]:
            if s["kind"] in ("quote", "ayah", "matn"):
                out.update(range(s["i"], s["j"]))
    return out


def _read_marks(piece: Piece, layout: dict[str, Any]
                ) -> tuple[list[tuple[int, str]], list[dict[str, Any]], dict[int, str], list[int]]:
    """(paragraph starts with their type, spans, punctuation after each word, verse halves) of one piece."""
    starts: list[tuple[int, str]] = [(piece.i, "para")]
    spans: list[dict[str, Any]] = []
    punct: dict[int, str] = {}
    halves: list[int] = []
    opened: dict[str, int] = {}
    bold: int | None = None
    marks = {int(k): v for k, v in layout["marks"].items()}
    for p in sorted(marks):
        x = piece.i + p
        for token in marks[p]:
            if token == "\n" or token in LINE_TYPES:
                if starts[-1][0] != x:
                    starts.append((x, "para"))
                if token in LINE_TYPES:
                    starts[-1] = (x, LINE_TYPES[token])
                bold = None
            elif token in OPEN:
                opened.setdefault(OPEN[token][0], x)
            elif token in CLOSE:
                i = opened.pop(CLOSE[token], None)
                if i is not None and x > i:
                    spans.append({"kind": CLOSE[token], "i": i, "j": x})
            elif token == "**":
                if bold is None:
                    bold = x
                else:
                    if 0 < x - bold <= 8 and bold - starts[-1][0] <= 2:
                        spans.append({"kind": "bold", "i": bold, "j": x})
                    bold = None
            elif token == "//":
                halves.append(x)
            elif x > piece.i and x - 1 not in punct:
                punct[x - 1] = token
    for name, i in opened.items():                    # never closed: it can only be trusted to the end of its line
        end = next((s for s, _ in starts if s > i), piece.j)
        if end - i <= 60:
            spans.append({"kind": name, "i": i, "j": end})
    starts = [s for s in starts if s[0] < piece.j]
    return starts, spans, punct, halves


def build(heard: list[Heard], sections: list[Section], pieces: list[Piece], layouts: list[dict[str, Any]], *,
          quotes: list[Quote], maybe: list[dict[str, Any]], doubts: list[Doubt], book: MatnBook | None = None,
          review: Review | None = None, info: dict[str, Any] | None = None) -> dict[str, Any]:
    review = review or Review()
    quotes = [q for q in quotes if not review.refuses(q.i, q.j)]
    maybe = [m for m in maybe if not review.refuses(m["i"], m["j"])]
    punct: dict[int, str] = {}
    lines: list[tuple[int, str, int]] = []            # (first word, type, section)
    marks: list[dict[str, Any]] = []
    halves: set[int] = set()
    for piece, layout in zip(pieces, layouts, strict=True):
        starts, spans, after, verse = _read_marks(piece, layout)
        lines += [(i, kind, piece.section) for i, kind in starts]
        marks += [s for s in spans if s["kind"] not in ("quote", "ayah") or not review.refuses(s["i"], s["j"])]
        punct.update(after)
        halves.update(verse)
    begins = _section_starts(sections, heard, punct, {p.i for p in pieces}, quotes)
    for s, x in zip(sections, begins, strict=True):
        if x != s.i:                                           # the old place is the middle of a sentence
            lines = [line for line in lines if line[0] != s.i or line[1] != "para"]
            if punct.get(s.i - 1) in (".", "؟", "!"):
                del punct[s.i - 1]
            if all(line[0] != x for line in lines):
                lines.append((x, "para", 0))
    # a quote stays in one paragraph, wherever the model broke the line; only a new section can cut it
    inside = {x for q in quotes for x in range(q.i + 1, q.j)} - set(begins)
    lines = [(i, kind, bisect_right(begins, i) - 1) for i, kind, _ in sorted(lines) if i not in inside]
    n = len(heard)
    blocks = [_Block(kind, i, lines[k + 1][0] if k + 1 < len(lines) else n, section)
              for k, (i, kind, section) in enumerate(lines)]
    blocks = _join_continued(blocks, pieces, punct)
    held = marks + [{"kind": "quote", "i": q.i, "j": q.j} for q in quotes]
    blocks = [b for x in blocks for b in _split_long(x, punct, held)]
    blocks = [b for x in blocks for b in _matn_lines(x, marks, sections)]
    if book:
        blocks = _join_halves(blocks, heard, book)
    spans = _final_spans(marks, quotes, halves)
    for b in blocks:
        b.spans = [{**s, "i": max(s["i"], b.i), "j": min(s["j"], b.j)} for s in spans if s["i"] < b.j and s["j"] > b.i]
        if any(s["kind"] == "half" for s in b.spans) and b.type in ("para", "matn"):
            b.extra["verse"] = True
        if b.type == "matn" and book:
            hit = book.find([bare(h.w) for h in heard[b.i + b.extra.get("intro", 0):b.j]])
            if hit:
                b.extra["printed"] = hit.as_dict()
    matn = [b for b in blocks if b.type == "matn"]
    found = [b for b in matn if "printed" in b.extra]
    if found and len(found) * 3 >= len(matn):                 # it is the right book: what it does not have is the sheikh's own talk
        for b in matn:
            if "printed" not in b.extra:
                b.type, b.extra = "para", {}
    ayat = {x for q in quotes if q.as_book for x in range(q.i, q.j)}
    for b in blocks:                                           # an ayah read aloud is Quran, not the matn of a book
        if b.type == "matn" and "printed" not in b.extra and sum(x in ayat for x in range(b.i, b.j)) >= 0.8 * (b.j - b.i):
            b.type, b.extra = "para", {}
            b.spans = [s for s in b.spans if s["kind"] != "matn"]
    for b, after in zip(blocks, [*blocks[1:], None], strict=True):       # the note about the matn stands once, after it
        if b.type == "matn":
            b.extra["last"] = after is None or after.type != "matn" or after.section != b.section
    if book:
        _check_matn_phrases(blocks, heard, book)
    out, toc = _with_headings(blocks, sections, heard, review)
    open_doubts = [d for d in doubts if d.i not in review.checked and not any(f["i"] <= d.i < f["j"] for f in review.fixes)]
    unmatched = [s for b in blocks for s in b.spans if s["kind"] == "unmatched"]
    return {
        "info": info or {},
        "words": [[bare(h.w) or h.w, round(h.s, 2), punct.get(k, "")] for k, h in enumerate(heard)],
        "blocks": out,
        "toc": toc,
        "quotes": {q.id: q.as_dict() for q in quotes},
        "maybe": maybe,
        "doubts": [{**d.as_dict(), "t": round(heard[d.i].s, 2) if heard else 0,
                    "state": "open" if d in open_doubts else "done"} for d in doubts],
        "fixes": review.fixes,
        "refused": review.refused,
        "quiet": quiet_words(heard, {x for q in quotes for x in range(q.i, q.j)}),
        "counts": {
            "words": n, "quran": sum(q.type == "quran" for q in quotes), "hadith": sum(q.type == "hadith" for q in quotes),
            "differs": sum(bool(q.differs) for q in quotes), "weak": sum(q.weak for q in quotes),
            "unmatched": len(unmatched), "doubts": len(open_doubts), "fixes": len(review.fixes),
            "agreement": agreement(heard)},
    }


def _section_starts(sections: list[Section], heard: list[Heard], punct: dict[int, str], cuts: set[int],
                    quotes: list[Quote]) -> list[int]:
    """Where each section's heading goes. The table of contents may begin a section inside a sentence when the listener
    wrote no full stops there; the heading then moves to the nearest sentence end."""
    quoted = {x for q in quotes for x in range(q.i + 1, q.j)}

    def ends(x: int) -> bool:                                  # at a cut the layout model ends a sentence out of habit
        w = heard[x - 1].w
        return (w[-1:] in ".؟!?" and not w.endswith("...")) or (x not in cuts and punct.get(x - 1) in (".", "؟", "!"))

    out: list[int] = []
    for k, s in enumerate(sections):
        x = s.i
        if k and not ends(x):
            lo, hi = max(out[-1] + 3, x - NEAR), min(s.j - 3, x + NEAR)
            x = min((y for y in range(lo, hi + 1) if ends(y) and y not in quoted), key=lambda y: (abs(y - s.i), y), default=x)
        out.append(x)
    return out


_FILLER = re.compile("^(?:ا{2,}|ا+ه+|ه{2,}|ا?م{2,})$")
_MEANT = {"قال", "نعم", "الله"}


def quiet_words(heard: list[Heard], quoted: set[int]) -> list[int]:
    """Sounds that are not words (ااا), and the first of a small word said twice in a row (في في): a written tafrigh
    leaves them out. The page hides them and can show them; they stay in the text."""
    keys = [key(h.w) for h in heard]
    loops = {k for k in range(len(keys)) if len(keys[k]) > 1 and k + 1 < len(keys) and keys[k + 1] == keys[k]
             and any(len(set(keys[q:q + 4])) == 1 and q + 4 <= len(keys) for q in range(max(0, k - 2), k + 1))}
    return [k for k, w in enumerate(keys) if k not in quoted and (
        bool(_FILLER.match(w)) or k in loops or (0 < len(w) <= 3 and w not in _MEANT and k + 1 < len(keys) and keys[k + 1] == w))]


def _join_continued(blocks: list[_Block], pieces: list[Piece], punct: dict[int, str]) -> list[_Block]:
    """The pieces were cut for the model's sake: a paragraph that did not end there goes on."""
    cuts = {p.i for k, p in enumerate(pieces) if k and pieces[k - 1].section == p.section}
    out: list[_Block] = []
    for b in blocks:
        if out and b.i in cuts and b.type == "para" and punct.get(b.i - 1, "") not in (".", "؟", "!", ":") \
                and out[-1].type == "para":
            out[-1].j = b.j
        elif b.j > b.i:
            out.append(b)
    return out


def _split_long(b: _Block, punct: dict[int, str], marks: list[dict[str, Any]]) -> list[_Block]:
    if b.j - b.i <= LONG_PARA or b.type not in ("para", "answer", "question"):
        return [b]
    inside = {x for s in marks if s["kind"] != "bold" for x in range(s["i"], s["j"] - 1)}
    ends = [x + 1 for x in range(b.i + 25, b.j - 25) if punct.get(x) in (".", "؟", "!") and x not in inside]
    if not ends:
        return [b]
    cut = min(ends, key=lambda x: abs(x - (b.i + min(60, (b.j - b.i) // 2))))
    return [_Block(b.type, b.i, cut, b.section), *_split_long(_Block("para", cut, b.j, b.section), punct, marks)]


def _matn_lines(b: _Block, marks: list[dict[str, Any]], sections: list[Section]) -> list[_Block]:
    """The book's own words on their own line: a read passage, or a phrase of eight words or more that opens a
    paragraph («قال رحمه الله: …»)."""
    if sections[b.section].kind == "matn":
        marked = any(s["kind"] == "matn" and s["i"] < b.j and s["j"] > b.i for s in marks)
        if not marked and b.j - b.i <= 6:                    # «نعم، سم يا شيخ»: said to the reader, not from the book
            return [_Block("para", b.i, b.j, b.section)]
        return [_Block("matn", b.i, b.j, b.section)]
    if b.type != "para":
        return [b]
    s = next((s for s in marks if s["kind"] == "matn" and b.i <= s["i"] < b.j), None)
    if s is None or s["i"] - b.i > 6:
        return [b]
    end = min(s["j"], b.j)
    if end - s["i"] < MATN_LINE and end < b.j:
        return [b]
    if end - s["i"] < 3:
        return [b]
    out = [_Block("matn", b.i, end, b.section, extra={"intro": s["i"] - b.i})]
    return out + ([_Block("para", end, b.j, b.section)] if end < b.j else [])


def _final_spans(marks: list[dict[str, Any]], quotes: list[Quote], halves: set[int]) -> list[dict[str, Any]]:
    """The engine's quotes first, then what the model marked around them, never two on the same word."""
    out = [{"kind": "quote", "i": q.i, "j": q.j, "ref": q.id} for q in quotes]
    taken = {x for q in quotes for x in range(q.i, q.j)}
    for s in sorted(marks, key=lambda s: (s["kind"] == "bold", s["i"])):
        words = [x for x in range(s["i"], s["j"]) if x not in taken]
        if not words:
            continue
        if s["kind"] in ("quote", "ayah"):
            if len(words) < s["j"] - s["i"] or len(words) < 4:       # a leftover beside a found quote is not a quote
                continue
            span = {"kind": "unmatched", "i": s["i"], "j": s["j"], "as": "ayah" if s["kind"] == "ayah" else "hadith"}
        elif len(words) < s["j"] - s["i"]:
            i = j = words[0]                                         # the longest free part of it
            best = (i, i + 1)
            for x in words[1:]:
                j, i = (x, i) if x == j + 1 else (x, x)
                if j + 1 - i > best[1] - best[0]:
                    best = (i, j + 1)
            if best[1] - best[0] < 2:
                continue
            span = {"kind": s["kind"], "i": best[0], "j": best[1]}
        else:
            span = {"kind": s["kind"], "i": s["i"], "j": s["j"]}
        taken.update(range(span["i"], span["j"]))
        out.append(span)
    out += [{"kind": "half", "i": x, "j": x + 1} for x in halves]
    return sorted(out, key=lambda s: (s["i"], s["kind"] == "half"))


def _join_halves(blocks: list[_Block], heard: list[Heard], book: MatnBook) -> list[_Block]:
    """Two matn lines that are the two halves of one printed verse become one line, whatever the model wrote."""
    def halves(i: int, j: int) -> int:
        hit = book.find([bare(h.w) for h in heard[i:j]]) if 2 <= j - i <= 24 else None
        return len(hit.lines[0]) if hit and len(hit.lines) == 1 else 0

    out: list[_Block] = []
    for b in blocks:
        before = out[-1] if out else None
        if before and before.type == b.type == "matn" and before.section == b.section \
                and halves(before.i, before.j) == halves(b.i, b.j) == 1 and halves(before.i, b.j) == 2:
            before.j = b.j
        else:
            out.append(b)
    return out


def _check_matn_phrases(blocks: list[_Block], heard: list[Heard], book: MatnBook) -> None:
    """With a pasted book, a phrase the model called matn is only shown as matn when the book has it."""
    for b in blocks:
        for s in b.spans:
            if s["kind"] == "matn" and b.type != "matn":
                words = [bare(h.w) for h in heard[s["i"]:s["j"]]]
                s["confirmed"] = len(words) < 3 and _has(book, words) or book.find(words) is not None


def _has(book: MatnBook, words: list[str]) -> bool:
    keys = [key(w) for w in words]
    return any(book.keys[k:k + len(keys)] == keys for k in range(len(book.keys) - len(keys) + 1))


def _short_reading(sections: list[Section], k: int) -> bool:
    """A few lines of the book, then their explanation: one part of the lesson, so one heading over both."""
    return k + 1 < len(sections) and sections[k].kind == "matn" and sections[k + 1].kind == "sharh" \
        and sections[k].j - sections[k].i <= SHORT_READING and sections[k].level == sections[k + 1].level


def _with_headings(blocks: list[_Block], sections: list[Section], heard: list[Heard], review: Review
                   ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    out: list[dict[str, Any]] = []
    toc: list[dict[str, Any]] = []
    shown = -1
    for b in blocks:
        if b.section != shown:
            shown = b.section
            s = sections[shown]
            if shown and _short_reading(sections, shown - 1):      # its heading stands above the passage already
                out.append(b.as_dict(len(out)))
                continue
            if _short_reading(sections, shown):
                s = sections[shown + 1]
            own = review.titles.get(str(s.i))
            title = own if own is not None else s.title
            if title:
                h = {"id": f"s{s.i}", "type": "heading", "i": b.i, "j": b.i, "spans": [], "title": title,
                     "level": s.level, "kind": s.kind, "basis": "owner" if own is not None else s.basis}
                out.append(h)
                toc.append({"id": h["id"], "title": title, "level": s.level, "kind": s.kind, "t": round(heard[b.i].s, 2)})
        out.append(b.as_dict(len(out)))
    return out, toc


def check(doc: dict[str, Any]) -> list[str]:
    """What is wrong with a document: every heard word must be in exactly one block, in order. Empty when it is right."""
    problems, at = [], 0
    for b in doc["blocks"]:
        if b["i"] != at:
            problems.append(f"{b['id']} starts at word {b['i']}, expected {at}")
        if b["type"] != "heading" and b["j"] <= b["i"]:
            problems.append(f"{b['id']} is empty")
        at = b["j"]
        for s in b["spans"]:
            if not b["i"] <= s["i"] < s["j"] <= b["j"]:
                problems.append(f"{b['id']}: a span leaves its block")
            if s["kind"] == "quote" and s["ref"] not in doc["quotes"]:
                problems.append(f"{b['id']}: unknown quote {s['ref']}")
    if at != len(doc["words"]):
        problems.append(f"the blocks end at word {at} of {len(doc['words'])}")
    return problems
