"""The places a person should hear again: where the listeners disagree in a way that can change the meaning.

    marks = find_doubts(heard, a_words, b_words, suspects)      # [Doubt(i=…, kind=…, others=[…]), ...], worst first

A mark means "listen here", never "this is wrong", and an unmarked word can still be wrong: the page says both.

    ruling   a ruling word, a negation, a number or a term, and the listeners differ
    reader   a model that read the text finds the word impossible in its sentence
    two      both other listeners heard the same other word
    skipped  speech the other two heard and the text still lacks
    unclear  the listener itself wrote "not clear"
"""

from __future__ import annotations

import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from wahy.core.ai.types import AiError
from wahy.features.study.listen import UNCLEAR, Heard, Place, replaced_by
from wahy.features.study.models import ModelPool
from wahy.features.study.text import key, norm, similarity

log = logging.getLogger("wahy.study")

KINDS = ("skipped", "ruling", "reader", "two", "unclear")          # worst first
_GUARD_WORDS = """لا ما ليس غير لم لن إلا بدون دون بلا يجوز يجب يحرم يكره يصح يفطر يفسد يبطل يستحب يسن يلزم واجب سنة
ركن شرط محرم مكروه مباح مستحب مسنون دم فدية قضاء كفارة صحيح ضعيف حرام حلال جائز فرض نفل المني المذي مفرد مفردا متمتع
متمتعا قارن قارنا شرك كفر بدعة توحيد طاهر نجس حدث ناسخ منسوخ عام خاص مطلق مقيد واحد اثنان اثنين ثلاثة أربعة خمسة ستة
سبعة ثمانية تسعة عشرة عشرون ثلاثون أربعون مئة مائة ألف نصف ربع ثلث سدس ثمن""".split()
_PREFIX = re.compile("^(?:و|ف|ب|ل|ك|ال|وال|فال|بال|لل|كال)(?=.{2,})")
GUARD = {key(w) for w in _GUARD_WORDS}
GUARD |= {_PREFIX.sub("", w) for w in GUARD if len(w) > 4}

READER_PROMPT = """You check an automatic transcript of an Islamic lesson in Arabic for MISHEARD words. Do not correct the \
sheikh and do not judge his opinions. Report only places where a written word contradicts what the sheikh himself says \
right around it, or makes the sentence meaningless, so that a listener should hear the audio again. Most important: words \
that change a ruling, a term, a number or a name. At most 25 places, the most serious first. Return JSON: \
[{"line":n,"word":"the exact written word","why":"max 12 words, Arabic"}]. In "why" say what does not fit, and if you can guess the spoken word write it as a guess ("لعلها ..."). Never write that something is an error or what is correct, and never report a narrator, a hadith's wording or a view because it differs from what you know."""


@dataclass
class Doubt:
    i: int                                  # the word's index (for `skipped`: the word before the gap)
    kind: str
    others: list[str] = field(default_factory=list)       # what Whisper and the second Gemini heard
    why: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {"i": self.i, "kind": self.kind, "others": self.others, "why": self.why}


def is_guard(word: str) -> bool:
    k = key(word)
    return k in GUARD or _PREFIX.sub("", k) in GUARD


def forms(word: str) -> set[str]:
    """A word with and without its joined particle, both without the ending: "ثلاثة", "بثلاثة" and "الثلاث" share a
    form, "ولم" and "ولا" do not."""
    k = key(word)
    return {re.sub("(?:ه|ا)$", "", x) if len(x) > 3 else x for x in (k, _PREFIX.sub("", k))}


def _agrees(word: str, reading: str) -> bool:
    return any(forms(word) & forms(x) for x in reading.split())


def find_doubts(heard: list[Heard], a: list[str] | None, b: list[str], suspects: list[dict[str, Any]] | None = None,
                places: list[Place] | None = None) -> list[Doubt]:
    """`a`: Whisper's words, or None when it did not run: then the one other listener is never counted as two."""
    words = [h.w for h in heard]
    keys = [key(w) for w in words]
    from_a, from_b = replaced_by(words, a) if a is not None else {}, replaced_by(words, b)
    found: dict[int, Doubt] = {}
    for i, h in enumerate(heard):
        if h.w == UNCLEAR:
            found[i] = Doubt(i, "unclear", [from_a.get(i, ""), from_b.get(i, "")])
            continue
        if ((h.a or a is None) and h.b) or not keys[i]:
            continue
        wa, wb = from_a.get(i, h.w), from_b.get(i, h.w)
        ka, kb = "".join(norm(wa)), "".join(norm(wb))
        yes_a, yes_b = a is None or h.a or _agrees(h.w, wa), h.b or _agrees(h.w, wb)
        if yes_a and yes_b:                         # the same word with another particle or ending
            continue
        if yes_a or yes_b:
            # one listener disagrees alone: only worth a mark when a ruling word stands against another one
            other = wb if yes_a else wa
            if is_guard(h.w) and is_guard(other):
                found[i] = Doubt(i, "ruling", [wa, wb])
        elif ka and ka == kb:
            if similarity(keys[i], ka) < 0.72 or is_guard(h.w) or is_guard(wa):
                found[i] = Doubt(i, "ruling" if is_guard(h.w) or is_guard(wa) else "two", [wa, wb])
        elif ka and kb and any(is_guard(x) for x in [h.w, *wa.split(), *wb.split()]):
            found[i] = Doubt(i, "ruling", [wa, wb])
    for s in suspects or []:
        i = s["i"]
        if i in found:
            found[i].why = s["why"]
            found[i].kind = min(found[i].kind, "reader", key=KINDS.index)
        else:
            found[i] = Doubt(i, "reader", [from_a.get(i, words[i]), from_b.get(i, words[i])], s["why"])
    marks: list[Doubt] = []
    for i in sorted(found):                         # neighbours are one place to hear: keep the worst of them
        d = found[i]
        if marks and i - marks[-1].i <= 4 and "reader" not in (d.kind, marks[-1].kind):
            if KINDS.index(d.kind) < KINDS.index(marks[-1].kind):
                marks[-1] = d
            continue
        marks.append(d)
    for p in places or []:
        if not p.fixed:
            i = max((k for k, h in enumerate(heard) if h.s <= p.t), default=0)
            marks.append(Doubt(i, "skipped", [p.text, p.text]))
    return sorted(marks, key=lambda d: (KINDS.index(d.kind), d.i))


def _objects(text: str) -> list[dict[str, Any]]:
    """The complete {...} rows of a reply, also of one that was cut off in the middle."""
    rows = []
    for found in re.findall(r"\{[^{}]*\}", text):
        try:
            rows.append(json.loads(found))
        except ValueError:
            continue
    return rows


def _guess(why: str) -> str:
    """The model's note, without any ayah or hadith it brings from memory: only the corpus may quote those."""
    if re.search("صلى الله|قوله|قول الله|قال تعالى|الآية|حديث|[﴿«\"]", why):
        why = re.split("[،,:؛]", why)[0]
        if not why.startswith("لعل"):
            return ""
    return why.strip()[:140]


def read_for_suspects(heard: list[Heard], models: ModelPool, *, part: int = 700) -> list[dict[str, Any]]:
    """Ask models to read the text and point at words that can't be right where they stand: a small one part by part
    (it finds more in a short text, and is always available), and a big one the whole lesson at once. They only point:
    the word must be there, and nothing they write enters the text. No model available: no suspects."""
    jobs = [("proof", max(0, i - 40), i + part) for i in range(0, len(heard), part)] + [("reader", 0, len(heard))]
    with ThreadPoolExecutor(3) as pool:
        found = [s for some in pool.map(lambda job: _suspects(heard, models, *job), jobs) for s in some]
    out: list[dict[str, Any]] = []
    for s in sorted(found, key=lambda s: (s["i"], not s["why"])):
        if not out or s["i"] - out[-1]["i"] > 2:                    # the same place, named twice
            out.append(s)
    return out


def _suspects(heard: list[Heard], models: ModelPool, role: str, start: int, stop: int, per_line: int = 14
              ) -> list[dict[str, Any]]:
    heard = heard[start:stop]
    words = [h.w for h in heard]
    lines = [words[i:i + per_line] for i in range(0, len(words), per_line)]
    prompt = "\n".join(f"{n}: {' '.join(line)}" for n, line in enumerate(lines))
    try:
        reply = models.ask(role, prompt=prompt, system=READER_PROMPT, max_output_tokens=32000)
    except AiError as e:
        log.warning("no reading check: %s", e)
        return []
    keys, out = [key(w) for w in words], []
    for row in _objects(reply.text):
        try:
            line, wanted, why = int(row["line"]), norm(str(row["word"])), _guess(str(row.get("why") or ""))
        except (KeyError, TypeError, ValueError):
            continue
        if not wanted or not 0 <= line < len(lines):
            continue
        lo = max(0, line * per_line - 3)
        hit = next((i for i in range(lo, min(len(keys), lo + per_line + 6)) if keys[i:i + len(wanted)] == wanted), None)
        if hit is not None:
            out.append({"i": start + hit, "why": why})
    return out
