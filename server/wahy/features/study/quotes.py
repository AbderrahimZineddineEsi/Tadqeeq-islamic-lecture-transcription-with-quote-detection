"""The ayat and hadiths the sheikh quotes: from the engine's findings to what the page may claim about each one.

    said = engine_words(heard, fixes)                       # what the engine is given, and whose word each one is
    findings = engine.detect(said.words, options)
    quotes, maybe = judge(findings, said, heard, spans, units, gradings)

A finding becomes a `Quote` only with two signs that agree: the engine's match, and either the layout model marking the
same words as a quote, a verified match, or a long exact run. The others are `maybe`: listed apart, never in the text.

The book's text always comes from the corpus. For an ayah the page shows it in ﴿ ﴾ with every difference from what was
heard listed; for a hadith the page keeps the sheikh's wording and shows the book's beside it, because scholars quote
hadiths by meaning.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from itertools import groupby
from typing import Any

from wahy.features.study.gradings import Gradings, in_books, in_sahihayn, is_weak
from wahy.features.study.listen import Heard
from wahy.features.study.mushaf import Mushaf, Passage
from wahy.features.study.text import bare, key, loose, matcher, norm, similarity

_LETTER = re.compile("[\u0621-\u064a]")
# more heard words than this without a match in the middle: the sheikh is explaining, and the quote stops there. An ayah
# is often read and explained piece by piece; a hadith is told by meaning, so it gets more room.
OWN_WORDS = {True: 1, False: 5}            # by "is it Quran"
LEAST_WORDS = {True: 2, False: 4}          # a shorter piece beside the main one is not marked
_SAYS = {"قال", "فقال", "وقال", "يقول", "قوله", "ثم"}


@dataclass
class Said:
    """The words given to the engine, with the index of the heard word each one belongs to."""

    words: list[dict[str, Any]]
    owner: list[int]


@dataclass
class Quote:
    id: str
    i: int                                 # first heard word, and one past the last
    j: int
    type: str                              # quran | hadith | dhikr
    unit: str
    ref: str
    places: list[str]                      # the same text elsewhere in the books
    verified: bool
    score: float
    said: str                              # what was heard
    book: str                              # the same stretch in the book's wording
    as_book: bool                          # an ayah shown in the book's writing: none of the sheikh's words is hidden
    differs: list[dict[str, Any]]          # [{heard, book, kind: changed | added | missing, i, j}]
    full: str = ""                         # the whole ayah or hadith
    matn: list[int] | None = None          # which words of `full` are the hadith itself, after its chain
    sahihayn: bool = False
    gradings: list[dict[str, Any]] = field(default_factory=list)
    weak: bool = False

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def engine_words(heard: list[Heard], fixes: list[dict[str, Any]] | None = None) -> Said:
    """The text as corrected by the owner, word by word. A correction may have more or fewer words than it replaces;
    each of its words belongs to the first word it replaces."""
    by_start = {f["i"]: f for f in fixes or []}
    words: list[dict[str, Any]] = []
    owner: list[int] = []
    i = 0
    while i < len(heard):
        fix = by_start.get(i)
        texts, last = ([bare(heard[i].w)], i + 1) if fix is None else (fix["text"].split(), max(i + 1, fix["j"]))
        for n, text in enumerate(texts):
            if not _LETTER.search(text):
                continue
            words.append({"word": text, "start": heard[i].s, "end": max(heard[i].s, heard[last - 1].e)})
            owner.append(min(i + n, last - 1))
        i = last
    return Said(words, owner)


def _loose(word: str, quran: bool) -> str:
    """The mushaf writes hamza, alif, waw and ya its own way (الصلوة, ءامنوا): that is not a difference. In a hadith
    every letter counts."""
    return loose(word) if quran else word


def _vocative(words: list[tuple[int, str]]) -> list[tuple[int, int, str]]:
    """(first, last+1, text): the mushaf writes «يا» joined to the word after it (يأيها، يقوم)."""
    out: list[tuple[int, int, str]] = []
    for n, (at, word) in enumerate(words):
        if out and n and key(words[n - 1][1]) == "يا" and out[-1][2] == words[n - 1][1]:
            out[-1] = (out[-1][0], at + 1, f"{out[-1][2]} {word}")
        else:
            out.append((at, at + 1, word))
    return out


def _differences(heard: list[tuple[int, str]], book: str, quran: bool) -> tuple[list[dict[str, Any]], float]:
    said = _vocative(heard) if quran else [(at, at + 1, w) for at, w in heard]
    written = [w for w in book.split() if key(w)]
    if quran:
        written = [w for _, _, w in _vocative(list(enumerate(written)))]
    a = [_loose(key(w), quran) for _, _, w in said]
    b = [_loose(key(w), quran) for w in written]
    m = matcher(a, b)
    out = []
    for tag, i1, i2, j1, j2 in m.get_opcodes():
        if tag == "equal":
            continue
        ours, theirs = " ".join(w for _, _, w in said[i1:i2]), " ".join(written[j1:j2])
        if "".join(norm(ours)) == "".join(norm(theirs)):                  # only the spacing differs
            continue
        at = said[i1][0] if i1 < len(said) else said[-1][1]
        out.append({"heard": ours, "book": theirs, "i": at, "j": said[i2 - 1][1] if i2 > i1 else at,
                    "kind": "changed" if ours and theirs else "added" if ours else "missing"})
    same = sum(x.size for x in m.get_matching_blocks())
    return out, same / max(1, len(a))


Stretch = tuple[int, int, int, int, bool]


def _stretches(heard: list[tuple[int, str]], book: list[str], quran: bool) -> list[Stretch]:
    """[(from, to, from, to, whole)]: the stretches of the heard words, and of the book's, that really agree, in order.
    A match may run on into the sheikh's own words, at an end or across an explanation in the middle; those are never
    part of a quote. `whole`: every heard word of the stretch has its word in the book."""
    a = [_loose(key(w), quran) for _, w in heard]
    b = [_loose(key(w), quran) for w in book]
    exact, alike = [], []
    for tag, i1, i2, j1, j2 in matcher(a, b).get_opcodes():
        if tag == "equal":
            for i, y in zip(range(i1, i2), range(j1, j2), strict=True):       # علما and عالم are equal only loosely
                (exact if key(heard[i][1]) == key(book[y]) else alike).append((i, y))
        elif tag == "replace":
            j = j1
            for i in range(i1, i2):
                hit = next((y for y in range(j, j2) if max(
                    similarity(a[i], b[y]), similarity(key(heard[i][1]), key(book[y]))) > 0.75), None)
                if hit is not None:
                    alike.append((i, hit))
                    j = hit + 1
    # a word that only looks alike (القرب beside أقرب, علما beside عالم) counts when the word next to it matches too
    near = {*exact, *alike}
    pairs = sorted([*exact, *((i, y) for i, y in alike if (i - 1, y - 1) in near or (i + 1, y + 1) in near)])
    if not pairs:
        return []
    joined = {i - 1 for i, y in pairs if quran and i and a[i - 1] == "يا" and b[y].startswith("يا")}
    groups = [[pairs[0]]]
    for p in pairs[1:]:
        before = groups[-1][-1][0]
        between = heard[p[0]][0] - heard[before][0] - 1            # also the words the engine left out of the match
        if between - sum(x in joined for x in range(before + 1, p[0])) > OWN_WORDS[quran]:
            groups.append([])
        groups[-1].append(p)
    main = max(groups, key=len)
    out = []
    for g in groups:
        if g is not main and len(g) < LEAST_WORDS[quran]:
            continue
        lo, hi, met = g[0][0], g[-1][0] + 1, {i for i, _ in g}
        lo -= lo - 1 in joined
        whole = all(i in met or i in joined for i in range(lo, hi)) and heard[hi - 1][0] - heard[lo][0] < hi - lo
        out.append((lo, hi, g[0][1], g[-1][1] + 1, whole))
    return out


def judge(findings: list[dict[str, Any]], said: Said, spans: set[int], units: dict[str, Any], gradings: Gradings,
          mushaf: Mushaf | None = None, marks: list[dict[str, Any]] | None = None
          ) -> tuple[list[Quote], list[dict[str, Any]]]:
    """(quotes for the text, matches we do not vouch for). `spans`: heard words the layout model marked as a quote.
    `units`: the engine's answer for the findings' unit ids (the whole ayah or hadith). `marks`: the model's own quote and
    matn marks; one that holds exact words of the Quran is an ayah, also when the engine found nothing there."""
    quotes: list[Quote] = []
    maybe: list[dict[str, Any]] = []
    taken: set[int] = set()
    for f in findings if mushaf else []:                        # a short verse that the engine left inside its hadith
        for v in (f.get("embeddedQuran") or []) if _sure(f) else []:
            covered = [said.owner[k] for k in range(v["tStart"], min(v["tEnd"], len(said.words)))]
            ayah = mushaf.find([w["word"] for w in said.words[v["tStart"]:v["tEnd"]]]) if covered else None
            if ayah and not any(x in taken for x in range(covered[0], covered[-1] + 1)):
                quotes.append(_ayah(ayah, covered[0], covered[-1] + 1, " ".join(w["word"] for w in said.words[v["tStart"]:v["tEnd"]])))
                taken.update(range(covered[0], covered[-1] + 1))
    for n, f in enumerate(sorted(findings, key=lambda f: (not _sure(f), f.get("sourceType") != "QURAN", f["wordStartIdx"]))):
        kind = {"QURAN": "quran", "HADITH": "hadith"}.get(f.get("sourceType", ""), "dhikr")
        quran = kind == "quran"
        parts = [list(range(a, b)) for a, b in f.get("segments") or [[f["wordStartIdx"], f["wordEndIdx"] + 1]]]
        texts = list(f.get("canonicalSegments") or [f.get("canonicalText") or ""])
        while parts and parts[-1] and key(said.words[parts[-1][-1]]["word"]) in _SAYS and len(parts[-1]) > 1 \
                and texts[-1].split() and key(texts[-1].split()[-1]) in _SAYS:
            parts[-1].pop()                              # «… قال» or «… ثم» at the end opens what comes next
            texts[-1] = " ".join(texts[-1].split()[:-1])
        index = [k for part in parts for k in part if k < len(said.words)]
        if not index:
            continue
        whole_said = [(said.owner[k], said.words[k]["word"]) for k in index]
        written = [w for w in " ".join(texts).split() if key(w)]
        # a verse inside a hadith is a verse: it took its words before, and the hadith is what stands around it
        runs = [whole_said] if quran else [
            list(run) for free, run in groupby(whole_said, lambda w: w[0] not in taken) if free]
        stretches = [(run, *st) for run in runs for st in _stretches(run, written, quran)]
        longest = max((hi - lo for _, lo, hi, *_ in stretches), default=0)
        for part, (run, lo, hi, blo, bhi, as_book) in enumerate(stretches):
            heard, book = run[lo:hi], " ".join(written[blo:bhi])
            scrap = hi - lo < LEAST_WORDS[quran] and hi - lo < len(whole_said)
            if scrap and hi - lo < longest:
                continue                                                 # beside the main piece
            first, last = heard[0][0], heard[-1][0] + 1
            covered = range(first, last)
            ayah = mushaf.find([w for _, w in heard]) if mushaf and not quran and last - first == len(heard) else None
            if ayah and not any(x in taken for x in covered):            # the hadith only quotes it
                quotes.append(_ayah(ayah, first, last, " ".join(w for _, w in heard)))
                taken.update(covered)
                continue
            differs, coverage = _differences(heard, book, quran)
            marked = sum(x in spans for x in covered)
            verified = _sure(f)
            accept = not scrap and (verified or marked / len(covered) >= 0.5 or marked >= 3 \
                or (len(parts) == 1 and len(heard) >= 7 and coverage >= 0.7))
            text = " ".join(w for _, w in heard)
            refs = list(f.get("candidateRefs") or [])
            if not accept or coverage < 0.5 or any(x in taken for x in covered):
                if not any(x in taken for x in covered):
                    maybe.append({"i": first, "j": last, "type": kind, "ref": f.get("displayRef", ""), "said": text,
                                  "book": book})
                continue
            taken.update(covered)
            unit = units.get(f.get("unitId", "")) or {}
            whole = unit.get("full") or {}
            full = " ".join(whole.get("words") or unit.get("words") or (f.get("canonicalText") or "").split())
            if not _holds(full, book):            # numbers can shift between files: never show another hadith
                full, whole = f.get("canonicalText") or book, {}
            ids = [f.get("unitId", ""), *(f.get("candidateUnitIds") or [])]
            grades = [] if quran else [g for u in dict.fromkeys(ids) for g in gradings.of(u, book)] or [
                in_books(g, f.get("displayRef", "")) for g in unit.get("grades") or []]
            both = not quran and in_sahihayn([f.get("displayRef", ""), *refs])
            quotes.append(Quote(
                id=f"q{n}" if not part else f"q{n}_{part}", i=first, j=last, type=kind,
                unit=f.get("unitId", ""), ref=f.get("displayRef", ""),
                places=[r for r in dict.fromkeys(refs) if r != f.get("displayRef")][:12], verified=verified,
                score=round(float(f.get("confidence") or 0), 2), said=text, book=book,
                as_book=quran and as_book, differs=differs,
                full=full, matn=[whole["matnStart"], whole["matnEnd"]] if whole.get("matnEnd") else None, sahihayn=both,
                gradings=grades[:6], weak=not both and is_weak(grades)))
    at = {owner: said.words[k]["word"] for k, owner in enumerate(said.owner)}
    for s in marks or [] if mushaf else []:
        covered = range(s["i"], s["j"])
        if s["kind"] not in ("quote", "ayah", "matn") or any(x in taken or x not in at for x in covered):
            continue
        words = [at[x] for x in covered]
        ayah = mushaf.find(words, called_ayah=s["kind"] == "ayah") if mushaf else None
        if ayah:
            quotes.append(_ayah(ayah, s["i"], s["j"], " ".join(words)))
            taken.update(covered)
    quotes.sort(key=lambda q: q.i)
    maybe.sort(key=lambda q: q["i"])
    return quotes, maybe


def _sure(f: dict[str, Any]) -> bool:
    """The engine vouches for the match. Engine v7 calls it AMBIGUOUS when the same words stand in several places (its
    probability still says that it is a quote); the older engines call AMBIGUOUS what they cannot tell apart."""
    band = f.get("confidenceBand")
    return band == "VERIFIED" or (band == "AMBIGUOUS" and f.get("probability") is not None and not f.get("needsCheck"))


def _ayah(p: Passage, i: int, j: int, said: str) -> Quote:
    return Quote(id=f"m{i}", i=i, j=j, type="quran", unit="", ref=p.ref, places=p.places, verified=True, score=1.0,
                 said=said, book=p.text, as_book=True, differs=[], full=p.full)


def _holds(full: str, part: str) -> bool:
    wanted = norm(part)
    same = sum(m.size for m in matcher(norm(full), wanted).get_matching_blocks())
    return bool(wanted) and same / len(wanted) >= 0.8
