"""Listening: a lesson's audio in, one word list out, compared by three listeners and repaired.

    C  Gemini on one-minute clips       writes the text (it made the fewest errors, docs/tafrigh/LISTENING.md)
    B  another Gemini on 5-minute clips votes on every word
    A  Whisper                          votes on every word and gives the times

    ear = Ear(models, cut, cache_dir)
    c = ear.hear_all("listen", duration, on_done=...)       # [Clip(...), ...], saved one by one: a restart goes on
    words = merge_clips(c)                                  # ["الحمد", "لله", ...] with the clip each came from
    words, places = repair(words, a, b, ear, duration)      # speech C skipped is heard again
    heard = time_and_vote(words, a, b)                      # [{w, s, e, a, b}, ...]

Why a repair step: the best listener sometimes drops a whole sentence without a sign (once it turned a ruling
upside down). Two listeners agreeing on words C does not have, or a silent stretch where Whisper heard speech, sends
that place back to be heard in a different cut. A place that still disagrees is reported, never guessed.
"""

from __future__ import annotations

import bisect
import json
import re
import subprocess
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from wahy.features.study.models import ModelPool
from wahy.features.study.text import equal_pairs, key, matcher, opcodes

CLIP_S, OVERLAP_S = 60, 4
SECOND_CLIP_S = 300
MAX_REPAIRS_PER_HOUR = 20
UNCLEAR = "[…]"

PROMPT = """اكتب حرفيًا ما تسمعه في هذا المقطع من درس شرعي، كلمة كلمة، بلا تصحيح ولا تكميل ولا إبدال كلمة \
بمرادفها، وأبقِ التكرار. ما لا تسمعه بوضوح اكتب مكانه [غير واضح]. لا تكمل آية ولا حديثًا من حفظك. ضع علامات \
الترقيم. إن لم يكن في المقطع كلام فاكتب [صمت] وحدها. أجب بالنص فقط."""


@dataclass
class Clip:
    start: float
    length: float
    text: str
    model: str
    complete: bool


@dataclass
class Heard:
    """One word of the text. `a` and `b`: whether Whisper and the second Gemini heard the same word there."""

    w: str
    s: float
    e: float
    a: bool = False
    b: bool = False
    timed: bool = False       # the time comes from Whisper itself, not from its neighbours


@dataclass
class Place:
    """A stretch C had skipped (or that still disagrees after hearing it again)."""

    t: float
    text: str                 # what the other two heard
    fixed: bool
    words_added: int = 0


def cut_mp3(source: Path, start: float, length: float) -> bytes:
    """The clip as a small mono MP3 (about 6 KB a second)."""
    run = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-ss", f"{max(0.0, start):.2f}", "-t", f"{length:.2f}",
                          "-i", str(source), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "mp3", "-"],
                         capture_output=True, check=False)
    if run.returncode != 0 or not run.stdout:
        raise RuntimeError(f"ffmpeg could not cut the audio at {start:.0f} s: {run.stderr.decode()[-300:]}")
    return run.stdout


def clean(text: str) -> str:
    text = re.sub(r"\[\s*صمت\s*\]", " ", text)
    text = re.sub(r"\[[^\]]*\]", f" {UNCLEAR} ", text)
    return " ".join(re.sub(r"[*_`#]+", " ", text).split())


def looks_broken(text: str, seconds: float) -> bool:
    """A reply that can't be right: faster than anyone speaks, or the same words over and over."""
    words = [key(w) for w in text.split()]
    if len(words) > seconds * 5:
        return True
    seen: dict[tuple[str, ...], int] = {}
    for i in range(len(words) - 5):
        gram = tuple(words[i:i + 6])
        seen[gram] = seen.get(gram, 0) + 1
    return max(seen.values(), default=0) >= 4


class Ear:
    """Hears clips with a Gemini model and keeps every answer on disk, so nothing is asked twice."""

    def __init__(self, models: ModelPool, source: Path, cache: Path, *,
                 cut: Callable[[Path, float, float], bytes] = cut_mp3, workers: int = 3,
                 check: Callable[[], None] = lambda: None):
        self.models, self.source, self.cache, self.cut = models, source, cache, cut
        self.workers, self.check = workers, check

    def hear(self, role: str, start: float, length: float, *, avoid: str | None = None) -> Clip:
        path = self.cache / role / f"{start:08.1f}_{length:.0f}.json"
        if path.exists():
            return Clip(**json.loads(path.read_text("utf-8")))
        self.check()
        audio = self.cut(self.source, start, length)
        reply = self.models.ask(role, prompt=PROMPT, audio=audio, avoid=avoid,
                                max_output_tokens=max(1500, int(length * 40)))
        text, complete = clean(reply.text), reply.complete
        if (not complete or looks_broken(text, length)) and length > 20:
            # hear it again in two overlapping halves: another cut usually breaks the loop
            half = length / 2
            one = self.hear(role, start, half + 3, avoid=avoid)
            two = self.hear(role, start + half, half, avoid=avoid)
            text = " ".join(w for w, _ in join([one, two]))
            complete = one.complete and two.complete
        clip = Clip(start, length, text, reply.model, complete)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(asdict(clip), ensure_ascii=False), "utf-8")
        tmp.replace(path)
        return clip

    def hear_all(self, role: str, duration: float, *, step: float = CLIP_S, avoid: str | None = None,
                 on_done: Callable[[int, int], None] = lambda done, total: None) -> list[Clip]:
        """The whole lesson in clips of `step` seconds, each a little longer than the step so words on a cut are
        heard twice."""
        starts = [float(s) for s in range(0, max(1, int(duration)), int(step))]
        if len(starts) > 1 and duration - starts[-1] < 5:
            starts.pop()                              # the overlap of the one before covers the last seconds
        done = 0
        clips: list[Clip] = []
        with ThreadPoolExecutor(self.workers) as pool:
            futures = [pool.submit(self.hear, role, s, min(step + OVERLAP_S, duration - s + 1), avoid=avoid)
                       for s in starts]
            try:
                for f in futures:
                    clips.append(f.result())
                    done += 1
                    on_done(done, len(starts))
            except BaseException:
                for f in futures:
                    f.cancel()
                raise
        return clips


# ---- one text out of overlapping clips ----------------------------------------------------------------------


def join(clips: list[Clip]) -> list[tuple[str, float]]:
    """The clips' words in one list, each with its clip's start. The seconds two clips share are kept once."""
    out: list[tuple[str, float]] = []
    for clip in clips:
        words = clip.text.split()
        if out and words:
            tail_cut, head_cut = seam([w for w, _ in out[-24:]], words[:24])
            out = out[:-tail_cut] if tail_cut else out
            words = words[head_cut:]
        out += [(w, clip.start) for w in words]
    return out


def seam(tail: list[str], head: list[str], most_lost: int = 4) -> tuple[int, int]:
    """How many words to drop from the end of one clip and the start of the next so the shared words stay once.
    Joining at a run of words both have throws away what stands after it in the first clip and before it in the
    second: that may only be a half-heard word or two. A common phrase ("صلى الله عليه وسلم") further away is not the
    seam. No good run: keep everything, a repeated word is better than a lost one."""
    a, b = [key(w) for w in tail], [key(w) for w in head]
    best, choice = 0.0, (0, 0)
    for i in range(len(a)):
        for j in range(len(b)):
            size = 0
            while i + size < len(a) and j + size < len(b) and a[i + size] == b[j + size]:
                size += 1
            lost = (len(a) - i - size) + j
            if size == 0 or lost > most_lost or (size == 1 and (len(a[i]) < 4 or lost > 2)):
                continue
            score = size - 0.7 * lost
            if score > best:
                best, choice = score, (len(a) - i, j)
    return choice


def splice(words: list[tuple[str, float]], clip: Clip) -> tuple[list[tuple[str, float]], int]:
    """Put a clip that was heard again over the same stretch of the text, joining where both have the same four
    words in a row. Returns the new text and how many words it gained (0 when it could not be placed)."""
    lo = next((i for i, x in enumerate(words) if x[1] >= clip.start - 2 * CLIP_S), 0)
    hi = next((i for i, x in enumerate(words) if x[1] > clip.start + clip.length), len(words))
    new = clip.text.split()
    blocks = [m for m in matcher([key(w) for w, _ in words[lo:hi]], [key(w) for w in new]).get_matching_blocks()
              if m.size >= 4]
    if len(blocks) < 2:
        return words, 0
    i0, i1 = lo + blocks[0].a, lo + blocks[-1].a + blocks[-1].size
    j0, j1 = blocks[0].b, blocks[-1].b + blocks[-1].size
    if (j1 - j0) < (i1 - i0):                         # the second hearing lost words: keep the first
        return words, 0
    return words[:i0] + [(w, clip.start) for w in new[j0:j1]] + words[i1:], (j1 - j0) - (i1 - i0)


# ---- comparing with the other two ---------------------------------------------------------------------------


def time_and_vote(words: list[str], a: list[dict[str, Any]], b: list[str]) -> list[Heard]:
    """Each word with its time (from Whisper, or between its neighbours) and the two votes."""
    keys = [key(w) for w in words]
    in_a = equal_pairs(keys, [key(w["w"]) for w in a])
    in_b = equal_pairs(keys, [key(w) for w in b])
    out = [Heard(w, 0.0, 0.0, a=i in in_a, b=i in in_b) for i, w in enumerate(words)]
    for i, j in in_a.items():
        out[i].s, out[i].e, out[i].timed = a[j]["s"], a[j]["e"], True
    # a lone match far from its neighbours is a coincidence ("في" of another sentence): drop times that go back
    last = -1.0
    for i in sorted(in_a):
        if out[i].s < last - 0.5:
            out[i].timed = False
        else:
            last = out[i].s
    known = [i for i, h in enumerate(out) if h.timed]
    for i, h in enumerate(out):
        if h.timed:
            continue
        k = bisect.bisect(known, i)
        left, right = known[k - 1] if k else None, known[k] if k < len(known) else None
        if left is None and right is None:
            continue
        if left is None:
            t = out[right].s                                                                # type: ignore[index]
        elif right is None:
            t = out[left].e
        else:
            t = out[left].e + (out[right].s - out[left].e) * (i - left) / (right - left)
        h.s = h.e = round(t, 2)
    return out


def dropped(words: list[str], a: list[dict[str, Any]], b: list[str]) -> list[tuple[float, float, str]]:
    """(start, end, words) of every stretch the text lacks though both other listeners heard it, and of every
    silent stretch where Whisper heard speech."""
    kc, ka, kb = [key(w) for w in words], [key(w["w"]) for w in a], [key(w) for w in b]
    in_text_b = set(equal_pairs(kc, kb).values())
    found: list[tuple[int, int]] = []                     # runs of indexes in a
    for m in matcher(ka, kb).get_matching_blocks():
        run: list[int] = []
        for k in range(m.size + 1):
            if k < m.size and m.b + k not in in_text_b:
                run.append(m.a + k)
                continue
            if len(run) >= 3:
                found.append((run[0], run[-1]))
            run = []
    heard = time_and_vote(words, a, b)
    timed = [h for h in heard if h.timed]
    for x, y in zip(timed, timed[1:], strict=False):
        if y.s - x.e > 6:
            inside = [i for i, w in enumerate(a) if x.e + 0.2 < w["s"] and w["e"] < y.s - 0.2]
            between = sum(1 for h in heard if x.s < h.s < y.s and not h.timed)
            if len(inside) >= 6 and between < len(inside) / 2:
                found.append((inside[0], inside[-1]))
    found.sort()
    merged: list[list[int]] = []
    for i, j in found:
        if merged and a[i]["s"] - a[merged[-1][1]]["e"] < 8:
            merged[-1][1] = max(merged[-1][1], j)
        else:
            merged.append([i, j])
    return [(a[i]["s"], a[j]["e"], " ".join(w["w"] for w in a[i:j + 1])) for i, j in merged]


def repair(words: list[tuple[str, float]], a: list[dict[str, Any]], b: list[str], ear: Ear, duration: float,
           on_done: Callable[[int, int], None] = lambda done, total: None
           ) -> tuple[list[tuple[str, float]], list[Place]]:
    """Hear every dropped stretch again in a clip cut around it, and put what is found into the text."""
    places: list[Place] = []
    todo = dropped([w for w, _ in words], a, b)[:max(5, int(MAX_REPAIRS_PER_HOUR * duration / 3600) + 1)]
    for n, (t0, t1, said) in enumerate(todo):
        start = max(0.0, round(t0 - 24, 1))
        clip = ear.hear("listen", start, min(duration - start, round(t1 - start + 24, 1)))
        words, gained = splice(words, clip)
        wanted = [key(w) for w in said.split()]
        near = [key(w) for w, s in words if start - 2 * CLIP_S <= s <= t1]
        got = sum(m.size for m in matcher(wanted, near).get_matching_blocks()) / max(1, len(wanted))
        places.append(Place(round(t0, 2), said, got >= 0.6, gained))
        on_done(n + 1, len(todo))
    return words, places


def second_text(clips: list[Clip]) -> list[str]:
    return [w for w, _ in join(clips)]


def agreement(heard: list[Heard]) -> dict[str, float]:
    n = max(1, len(heard))
    return {"all": round(sum(h.a and h.b for h in heard) / n, 3),
            "two": round(sum(h.a != h.b for h in heard) / n, 3),
            "alone": round(sum(not h.a and not h.b for h in heard) / n, 3)}


def replaced_by(words: list[str], other: list[str]) -> dict[int, str]:
    """{index: what the other listener heard there instead} for short stretches that differ."""
    out: dict[int, str] = {}
    for tag, i1, i2, j1, j2 in opcodes([key(w) for w in words], [key(w) for w in other]):
        if tag != "equal" and i2 - i1 <= 6:
            for i in range(i1, i2):
                out[i] = " ".join(other[j1:j2])
    return out
