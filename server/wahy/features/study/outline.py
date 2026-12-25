"""The lesson's table of contents, made in one request over the whole text.

    sections = make_outline(heard, models)       # [Section(i=0, j=420, kind="sharh", level=1, title="…", …), …]

The model sees numbered lines that end where sentences end, and answers with the line each section starts on. So a
section can never cut a sentence, and the titles are its only words: they are shown as machine-made.
"""

from __future__ import annotations

import logging
from dataclasses import asdict, dataclass, replace
from typing import Any

from wahy.core.ai.types import AiError, parse_model_json
from wahy.features.study.listen import Heard
from wahy.features.study.models import ModelPool
from wahy.features.study.text import clock

log = logging.getLogger("wahy.study")

LONG_SECTION = 1100                                    # words: about ten minutes of speech
KINDS = ("matn", "sharh", "question", "aside")

PROMPT = """You build the table of contents of one spoken Arabic Islamic lesson from its automatic transcript, given as \
numbered lines [n mm:ss]. The lesson may explain a book (then a matn passage or some lines of a poem are read aloud, and \
the sheikh explains them phrase by phrase), or it may be a free lecture or a khutbah with no book.
Return JSON: {"sections":[{"start":n,"kind":"matn|sharh|question|aside","level":1|2|3,"title":"","basis":"spoken|machine"}]} \
in order, covering every line from 0 to the end (a section ends where the next one starts).
- "matn": ONLY lines where a passage of the book itself is read aloud continuously, before it is explained. Its title: the \
topic of the passage. If no book is read, never use it.
- "sharh": the sheikh's own talk. Start a new section when the topic really changes (about every 2 to 5 minutes), never in \
the middle of a point. Level 1 = a chapter or a main part, 2 = a topic in it, 3 = a sub-topic. Do not skip a level. \
An hour has about 12 to 25 sections. When a poem or a book is explained, start a level 2 section at each verse or passage \
(or small group of them) as the sheikh reaches it.
- "title": a neutral topic of at most 7 words, using words that occur in the section. Never a ruling: write "حكم صيام \
المسافر", not "جواز صيام المسافر". Never the same title twice.
- "basis": "spoken" only if the speaker announces the title in these words.
- "question": a question from the audience with its answer; "aside": talk outside the lesson (greetings to the hosts, \
announcements)."""


@dataclass
class Section:
    i: int                     # first word
    j: int                     # one past the last word
    kind: str
    level: int
    title: str
    basis: str                 # spoken | machine

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def sentence_lines(heard: list[Heard], least: int = 8, most: int = 26) -> list[tuple[int, int]]:
    """The text cut into lines [i, j) of `least` to about `most` words. A line ends at a sentence end; a long sentence
    is given eight more words to end, else it is cut at its last comma. A section can only start where a line does."""
    def ends(k: int) -> bool:
        return heard[k].w[-1:] in ".؟!" and not heard[k].w.endswith("...")

    lines: list[tuple[int, int]] = []
    start = 0
    for i in range(len(heard)):
        n = i + 1 - start
        if n >= least and ends(i):
            lines.append((start, i + 1))
            start = i + 1
        elif n >= most and not any(ends(k) for k in range(i + 1, min(len(heard), start + most + 8))):
            cut = next((k + 1 for k in range(i, start + least, -1) if heard[k].w[-1:] in "،؛:"), i + 1)
            lines.append((start, cut))
            start = cut
    if start < len(heard):
        lines.append((start, len(heard)))
    return lines


def make_outline(heard: list[Heard], models: ModelPool, *, title: str = "") -> list[Section]:
    """The sections of the lesson. A reply that is cut off or names no section is asked again of another model; when
    three of them fail the job stops and says so, instead of making a page without contents."""
    sections = _ask(heard, sentence_lines(heard), models, f"The lesson's name: {title}\n" if title else "")
    out: list[Section] = []
    for s in sections:
        out += _divide(s, heard, models) if s.kind == "sharh" and s.level < 3 and s.j - s.i > LONG_SECTION else [s]
    return out


def _divide(s: Section, heard: list[Heard], models: ModelPool) -> list[Section]:
    """A part of ten minutes or more, divided into its topics: a small model finds few in a whole lesson, and all of
    them in a short text. The part keeps its title and its start; no answer leaves it as it was."""
    lines = [(i + s.i, j + s.i) for i, j in sentence_lines(heard[s.i:s.j])]
    head = f"These lines are ONE part of a lesson, titled «{s.title}». Divide it into its topics, all of kind sharh and " \
           "level 1, one for about every 2 to 5 minutes.\n"
    try:
        parts = _ask(heard, lines, models, head)
    except AiError as e:
        log.warning("outline: «%s» stays undivided: %s", s.title, e)
        return [s]
    rest = [replace(p, kind="sharh", level=s.level + 1) for p in parts[1:] if p.title and p.title != s.title]
    if not rest:
        return [s]
    ends = [p.i for p in rest[1:]] + [s.j]
    return [replace(s, j=rest[0].i), *(replace(p, j=j) for p, j in zip(rest, ends, strict=True))]


def _ask(heard: list[Heard], lines: list[tuple[int, int]], models: ModelPool, head: str) -> list[Section]:
    text = "\n".join(f"[{n} {clock(heard[i].s)}] {' '.join(h.w for h in heard[i:j])}" for n, (i, j) in enumerate(lines))
    tried: set[str] = set()
    for _ in range(3):
        # not in Gemini's JSON mode: 3 Flash breaks off in the middle there, and finishes in plain text (measured)
        reply = models.ask("outline", prompt=head + text, system=PROMPT, max_output_tokens=32000, avoid=tried)
        tried.add(reply.model)
        sections = read_outline(parse_model_json(reply.text), lines, lines[-1][1]) if reply.complete else []
        if any(s.title for s in sections):
            return sections
        log.warning("outline: the reply of %s can't be used: %s", reply.model,
                    "it names no section" if reply.complete else "it is cut off")
    raise AiError("three models gave no usable table of contents; press continue to try again")


def read_outline(data: Any, lines: list[tuple[int, int]], n_words: int) -> list[Section]:
    rows = data.get("sections") if isinstance(data, dict) else data
    starts: dict[int, dict[str, Any]] = {}
    for r in rows if isinstance(rows, list) else []:
        try:
            line = int(r["start"])
        except (KeyError, TypeError, ValueError):
            continue
        if 0 <= line < len(lines) and line not in starts:
            starts[line] = r
    if not starts:
        return [Section(0, n_words, "sharh", 1, "", "machine")]
    order = sorted(starts)
    if order[0] != 0:
        starts[0] = starts.pop(order[0])
        order[0] = 0
    out: list[Section] = []
    level_before = 0
    for k, line in enumerate(order):
        r = starts[line]
        i = lines[line][0]
        j = lines[order[k + 1]][0] if k + 1 < len(order) else n_words
        kind = r.get("kind") if r.get("kind") in KINDS else "sharh"
        try:
            level = min(3, max(1, int(r.get("level") or 1)))
        except (TypeError, ValueError):
            level = 2
        level = min(level, level_before + 1)
        level_before = level
        title = " ".join(str(r.get("title") or "").split())[:90].strip(" .:،")
        out.append(Section(i, j, kind, level, title, "spoken" if r.get("basis") == "spoken" else "machine"))
    return out
