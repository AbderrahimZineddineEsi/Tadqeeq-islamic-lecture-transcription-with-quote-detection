"""One lesson from sound to study page, step by step, each step's result saved so nothing is done twice.

    p = Pipeline(folder, models=pool, whisper=words_of, detect=engine.detect, units=…, gradings=…, progress=…, check=…)
    doc = p.run(media_file, title="…")         # start, or continue where it stopped
    p.build()                                  # only the page again: after a correction, a new title, a pasted matn
    p.forget("outline")                        # this step and the ones after it will be done again

The folder (data/study/<lecture>/):

    audio.mp3       the sound, small and mono: what is cut into clips and what the page plays
    clips/          each clip's text, per listener           a.json     Whisper's timed words
    heard.json      the text, compared and repaired          outline.json, layout.json, findings.json, doubts.json
    matn.txt        the pasted book (the owner's)            review.json   the owner's corrections
    doc.json        the page (document.py)
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from wahy.features.study.document import Review, build, check, marked_spans, marked_words
from wahy.features.study.doubts import Doubt, find_doubts, read_for_suspects
from wahy.features.study.gradings import Gradings
from wahy.features.study.layout import cut_pieces, lay_out
from wahy.features.study.listen import (
    CLIP_S,
    SECOND_CLIP_S,
    Clip,
    Ear,
    Heard,
    Place,
    join,
    repair,
    second_text,
    time_and_vote,
)
from wahy.features.study.matn import MatnBook
from wahy.features.study.models import ModelPool
from wahy.features.study.mushaf import Mushaf
from wahy.features.study.outline import Section, make_outline
from wahy.features.study.quotes import engine_words, judge

log = logging.getLogger("wahy.study")

STAGES = ["audio", "listen", "compare", "outline", "layout", "quotes", "page"]
# what each step writes; forgetting a step forgets the ones after it
STEPS = {"listen": ["clips", "a.json"], "compare": ["heard.json"], "outline": ["outline.json"],
         "layout": ["layout.json", "layout"], "quotes": ["findings.json"], "page": ["doc.json"]}

Words = list[dict[str, Any]]
Progress = Callable[..., None]


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), "utf-8")
    tmp.replace(path)


def read_json(path: Path, default: Any = None) -> Any:
    try:
        return json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        return default


def make_audio(media: Path, out: Path, check: Callable[[], None] = lambda: None) -> float:
    """The lesson's sound as a mono 16 kHz MP3 with an even bit rate, so a cut lands where it should. Returns its
    length in seconds."""
    if not out.exists():
        check()
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name("part_" + out.name)
        run = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(media), "-vn", "-ac", "1", "-ar", "16000",
                              "-codec:a", "libmp3lame", "-b:a", "48k", str(tmp)], capture_output=True, check=False)
        if run.returncode != 0:
            raise RuntimeError(f"ffmpeg could not read the audio: {run.stderr.decode()[-300:]}")
        tmp.replace(out)
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)],
                           capture_output=True, text=True, check=True)
    return float(probe.stdout.strip())


def clip_times(clips: list[Clip]) -> Words:
    """Times without Whisper: the words of each clip spread evenly over it (right to a few seconds)."""
    out: Words = []
    words = join(clips)
    k = 0
    while k < len(words):
        start = words[k][1]
        same = k
        while same < len(words) and words[same][1] == start:
            same += 1
        length = min(CLIP_S, next((c.length for c in clips if c.start == start), CLIP_S))
        step = length / (same - k)
        out += [{"w": words[q][0], "s": round(start + (q - k) * step, 2), "e": round(start + (q - k + 1) * step, 2)}
                for q in range(k, same)]
        k = same
    return out


class Pipeline:
    def __init__(self, folder: Path, *, models: ModelPool, whisper: Callable[[Path], tuple[str, Words]],
                 detect: Callable[[Words], list[dict[str, Any]]], units: Callable[[list[str]], dict[str, Any]],
                 gradings: Gradings, mushaf: Mushaf | None = None, progress: Progress = lambda **_: None, check: Callable[[], None] = lambda: None):
        self.folder, self.models, self.whisper, self.detect, self.units = folder, models, whisper, detect, units
        self.gradings, self.mushaf, self.progress, self.check = gradings, mushaf, progress, check

    # ---- what callers do ------------------------------------------------------------------------------------

    def run(self, media: Path, *, title: str = "") -> dict[str, Any]:
        self.progress(stage="audio", stages=STAGES, percent=None)
        duration = make_audio(media, self.folder / "audio.mp3", self.check)
        info = {**read_json(self.folder / "info.json", {}), "title": title, "duration": round(duration, 1)}
        write_json(self.folder / "info.json", info)
        heard = self._heard(duration)
        sections = self._outline(heard, title)
        self._layout(heard, sections)
        self._findings(heard)
        self.progress(stage="page", percent=None)
        info = read_json(self.folder / "info.json", {})
        info["made_at"] = datetime.now(UTC).isoformat(timespec="seconds")
        info["models"] = {**info.get("models", {}), "all": sorted({*info.get("models", {}).get("all", []), *self.models.used})}
        write_json(self.folder / "info.json", info)
        return self.build()

    def build(self) -> dict[str, Any]:
        """The page from what is saved: no model, no engine."""
        heard = [Heard(**h) for h in read_json(self.folder / "heard.json")["words"]]
        sections = [Section(**s) for s in read_json(self.folder / "outline.json")]
        pieces = cut_pieces(heard, sections)
        layouts = read_json(self.folder / "layout.json")
        found = read_json(self.folder / "findings.json", {"findings": [], "units": {}, "fixes": []})
        doubts = [Doubt(**d) for d in read_json(self.folder / "doubts.json", [])]
        review = Review(**read_json(self.folder / "review.json", {}))
        said = engine_words(heard, found["fixes"])
        quotes, maybe = judge(found["findings"], said, marked_words(pieces, layouts), found["units"], self.gradings,
                              self.mushaf, marked_spans(pieces, layouts))
        doc = build(heard, sections, pieces, layouts, quotes=quotes, maybe=maybe, doubts=doubts, book=self._book(),
                    review=review, info={**read_json(self.folder / "info.json", {}),
                                         "quotes_stale": found["fixes"] != review.fixes})
        problems = check(doc)
        if problems:
            raise RuntimeError("the page would lose or repeat words: " + "; ".join(problems[:3]))
        write_json(self.folder / "doc.json", doc)
        write_json(self.folder / "counts.json", doc["counts"])          # the list of tafrighs reads only this
        return doc

    def find_quotes_again(self) -> dict[str, Any]:
        """Ask the engine about the corrected text."""
        (self.folder / "findings.json").unlink(missing_ok=True)
        self._findings([Heard(**h) for h in read_json(self.folder / "heard.json")["words"]])
        return self.build()

    def forget(self, step: str) -> None:
        names = list(STEPS)
        for name in names[names.index(step):]:
            for file in STEPS[name]:
                path = self.folder / file
                shutil.rmtree(path, ignore_errors=True) if path.is_dir() else path.unlink(missing_ok=True)
        if step in ("listen", "compare"):                     # they point at words by number
            for file in ("doubts.json", "review.json"):
                (self.folder / file).unlink(missing_ok=True)

    # ---- the steps ------------------------------------------------------------------------------------------

    def _heard(self, duration: float) -> list[Heard]:
        path = self.folder / "heard.json"
        saved = read_json(path)
        if saved:
            return [Heard(**h) for h in saved["words"]]
        source = self.folder / "audio.mp3"
        ear = Ear(self.models, source, self.folder / "clips", check=self.check)
        total = [0, 0]

        def step(role: int) -> Callable[[int, int], None]:
            def tell(done: int, _all: int) -> None:
                total[role] = done
                n = int(duration // CLIP_S) + int(duration // SECOND_CLIP_S) + 2
                self.progress(stage="listen", done=min(sum(total), n), total=n)
            return tell

        self.progress(stage="listen", done=0, total=int(duration // CLIP_S) + int(duration // SECOND_CLIP_S) + 2)
        with ThreadPoolExecutor(1) as pool:                   # Whisper works on this computer while Gemini answers
            local = pool.submit(self._whisper, source)
            first = ear.hear_all("listen", duration, on_done=step(0))
            avoid = max({c.model for c in first}, key=[c.model for c in first].count) if first else None
            second = ear.hear_all("second", duration, step=SECOND_CLIP_S, avoid=avoid, on_done=step(1))
            self.progress(stage="compare", percent=None, done=None, total=None)
            witness, a = local.result()
        b = second_text(second)
        words = join(first)
        if not words:
            raise RuntimeError("no speech was found in the audio")
        places: list[Place] = []
        if a:
            words, places = repair(words, a, b, ear, duration,
                                   on_done=lambda d, t: self.progress(stage="compare", done=d, total=t))
        heard = time_and_vote([w for w, _ in words], a or clip_times(first), b)
        if not a:                                             # two listeners only: Whisper has no vote
            for h in heard:
                h.a = h.b
        suspects = read_for_suspects(heard, self.models)
        doubts = find_doubts(heard, [w["w"] for w in a] if a else None, b, suspects, places)
        write_json(self.folder / "doubts.json", [d.as_dict() for d in doubts])
        info = read_json(self.folder / "info.json", {})
        info["models"] = {"text": avoid, "second": second[0].model if second else None, "witness": witness}
        info["repairs"] = [asdict(p) for p in places]
        write_json(self.folder / "info.json", info)
        write_json(path, {"words": [asdict(h) for h in heard]})
        return heard

    def _whisper(self, source: Path) -> tuple[str | None, Words]:
        path = self.folder / "a.json"
        saved = read_json(path)
        if saved is None:
            try:
                label, words = self.whisper(source)
            except RuntimeError as e:
                log.warning("no Whisper for this lesson: %s", e)
                return None, []
            saved = {"model": label, "words": words}
            write_json(path, saved)
        return saved["model"], saved["words"]

    def _outline(self, heard: list[Heard], title: str) -> list[Section]:
        path = self.folder / "outline.json"
        saved = read_json(path)
        if saved is None:
            self.progress(stage="outline", percent=None, done=None, total=None)
            sections = make_outline(heard, self.models, title=title)
            write_json(path, [s.as_dict() for s in sections])
            return sections
        return [Section(**s) for s in saved]

    def _layout(self, heard: list[Heard], sections: list[Section]) -> None:
        path = self.folder / "layout.json"
        if path.exists():
            return
        pieces = cut_pieces(heard, sections)
        parts = self.folder / "layout"
        done = 0

        def one(n: int) -> dict[str, Any]:
            saved = read_json(parts / f"{n}.json")
            if saved is None:
                self.check()
                p = pieces[n]
                saved = {"i": p.i, "j": p.j, **lay_out(p, heard, self.models, sections[p.section].kind, turn=n)}
                write_json(parts / f"{n}.json", saved)
            return saved

        self.progress(stage="layout", done=0, total=len(pieces))
        with ThreadPoolExecutor(4) as pool:
            layouts = []
            futures = [pool.submit(one, n) for n in range(len(pieces))]
            try:
                for f in futures:
                    layouts.append(f.result())
                    done += 1
                    self.progress(stage="layout", done=done, total=len(pieces))
            except BaseException:
                for f in futures:
                    f.cancel()
                raise
        write_json(path, layouts)
        shutil.rmtree(parts, ignore_errors=True)

    def _findings(self, heard: list[Heard]) -> None:
        path = self.folder / "findings.json"
        if path.exists():
            return
        self.progress(stage="quotes", percent=None, done=None, total=None)
        fixes = read_json(self.folder / "review.json", {}).get("fixes", [])
        findings = self.detect(engine_words(heard, fixes).words)
        ids = list(dict.fromkeys(f["unitId"] for f in findings if f.get("unitId")))
        write_json(path, {"findings": findings, "units": self.units(ids) if ids else {}, "fixes": fixes})

    def _book(self) -> MatnBook | None:
        path = self.folder / "matn.txt"
        book = MatnBook(path.read_text("utf-8")) if path.exists() else None
        return book or None
