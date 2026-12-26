"""Study tafrighs: from a link or a file to the study page, and the owner's work on it (GLOSSARY: Study tafrigh).

    study = StudyService(settings, jobs, ai, lectures, transcription, detection)
    started = study.start_link("https://youtu.be/…", StudyOptions(sheikh="…"))      # a job, kind "study"
    study.page(lecture_id).doc
    study.fix(lecture_id, i=812, j=813, text="مفردا")       # the heard word is kept beside it

A study tafrigh belongs to a lecture: the lecture holds the media, and gets the text as its words when it has none, so
the app's other screens work on it too. Everything else is files in data/study/<lecture id>/ (pipeline.py).
"""

from __future__ import annotations

import logging
import shutil
import tempfile
import threading
from collections.abc import Callable
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, BinaryIO

from wahy.core.ai.layer import AiLayer
from wahy.core.ai.types import AiError, Call
from wahy.core.jobs import ENDED, JobContext, JobError, JobRunner, JobSnapshot
from wahy.core.settings import Settings
from wahy.features.detection.service import DetectionService
from wahy.features.lectures.parsing import TimedWord
from wahy.features.lectures.service import LectureNotFound, LectureService
from wahy.features.study.document import Review
from wahy.features.study.gradings import Gradings
from wahy.features.study.models import ModelPool
from wahy.features.study.mushaf import Mushaf
from wahy.features.study.pipeline import STAGES, STEPS, Pipeline, Words, read_json, write_json
from wahy.features.study.schemas import StudyOptions, StudyPage, StudyStarted, StudySummary
from wahy.features.study.text import bare
from wahy.features.transcription.backends import AsrError
from wahy.features.transcription.service import GROQ, LOCAL_SMALL, LOCAL_TURBO, TranscriptionService

log = logging.getLogger("wahy.study")

KIND = "study"
VIDEO = {".mp4", ".webm", ".mkv", ".mov"}


class StudyError(Exception):
    """The request can't be done now (the API answers 409)."""


class StudyNotFound(LookupError):
    pass


class StudyService:
    def __init__(self, settings: Settings, jobs: JobRunner, ai: AiLayer, lectures: LectureService,
                 transcription: TranscriptionService, detection: DetectionService):
        self.settings, self.jobs, self.ai = settings, jobs, ai
        self.lectures, self.transcription, self.detection = lectures, transcription, detection
        self.dir = settings.data_dir / "study"
        self.gradings = Gradings(settings.data_dir / "corpora" / "downloads" / "open_hadith_data_v1.1.0.zip")
        self.mushaf = Mushaf(settings.corpus_path)
        self._write = threading.Lock()
        jobs.register(KIND, self.run_job, resumable=True)

    # ---- making one -----------------------------------------------------------------------------------------

    def start_link(self, url: str, options: StudyOptions) -> StudyStarted:
        self._need_key()
        lecture_id = self.lectures.create_empty(title=(options.title or "").strip() or url, source_kind="youtube",
                                                source_url=url.strip())
        return self._start(lecture_id, options)

    def start_upload(self, stream: BinaryIO, filename: str, options: StudyOptions) -> StudyStarted:
        self._need_key()
        media = self.lectures.media.save_upload(stream, filename)
        lecture_id = self.lectures.create_empty(title=(options.title or "").strip() or Path(filename).stem or "درس",
                                                source_kind="upload", media_path=media)
        return self._start(lecture_id, options)

    def start_for_lecture(self, lecture_id: int, options: StudyOptions) -> StudyStarted:
        """Make one from a lecture that is already here, or go on with one that stopped."""
        self._need_key()
        source = self.lectures.source(lecture_id)
        if not source.media_path and not source.source_url:
            raise StudyError("this lecture has no sound: a tafrigh needs its audio or video")
        self._not_running(lecture_id)
        return self._start(lecture_id, options)

    def redo(self, lecture_id: int, step: str) -> StudyStarted:
        """Do a step again, with the ones after it. Hearing again forgets the corrections, which point at words."""
        self._not_running(lecture_id)
        folder = self._folder(lecture_id)
        self._pipeline(folder, lambda: None, Call()).forget(step)
        return self._start(lecture_id, StudyOptions())

    def _need_key(self) -> None:
        if self.settings.key("gemini") is None:
            raise StudyError("a tafrigh needs a Gemini key: add one in the settings (the free plan is enough)")

    def _not_running(self, lecture_id: int) -> None:
        job = self._job(lecture_id)
        if job and job.status not in ENDED:
            raise StudyError("this lesson is being worked on now")

    def _start(self, lecture_id: int, options: StudyOptions) -> StudyStarted:
        folder = self.dir / str(lecture_id)
        known = read_json(folder / "settings.json", {"created_at": datetime.now(UTC).isoformat()})
        if options.sheikh is not None or "sheikh" not in known:
            known["sheikh"] = (options.sheikh or "").strip()
        if options.whisper != "auto" or "whisper" not in known:
            known["whisper"] = options.whisper
        write_json(folder / "settings.json", known)
        job = self.jobs.submit(KIND, {"lecture_id": lecture_id}, lecture_id=lecture_id)
        return StudyStarted(study=self.summary(lecture_id), job=job)

    # ---- the job --------------------------------------------------------------------------------------------

    def run_job(self, ctx: JobContext) -> dict[str, Any]:
        lecture_id = ctx.lecture_id
        assert lecture_id is not None
        folder = self.dir / str(lecture_id)
        source = self.lectures.source(lecture_id)
        ctx.progress(stage="download", stages=["download", *STAGES], percent=0)
        media = source.media_path
        if media is None:
            assert source.source_url is not None
            got = self.lectures.media.fetch_youtube(source.source_url, check=ctx.check,
                                                    on_progress=lambda p: ctx.progress(stage="download", percent=p))
            self.lectures.set_media(lecture_id, got.media_path, duration_s=got.duration_s,
                                    title_if_untitled=got.title or None)
            media = got.media_path

        def progress(**fields: Any) -> None:
            fields.pop("stages", None)
            fields.setdefault("done", None)
            fields.setdefault("total", None)
            if fields["total"]:
                fields.setdefault("percent", round(100 * (fields["done"] or 0) / fields["total"], 1))
            ctx.progress(wait=None, **{"percent": None, **fields})

        call = Call(purpose="tafrigh", job_id=ctx.job_id, lecture_id=lecture_id, check=ctx.check,
                    on_wait=lambda s, why: ctx.progress(wait={"seconds": round(s), "why": why}))
        pipeline = self._pipeline(folder, ctx.check, call, progress)
        doc = pipeline.run(self.lectures.media.path(media), title=self.lectures.list_one(lecture_id).title)
        if self.lectures.list_one(lecture_id).word_count == 0:
            words = [TimedWord(w, s, max(s + 0.04, s)) for w, s, _ in doc["words"]]
            self.lectures.replace_words(lecture_id, words, duration_s=doc["info"].get("duration"),
                                        transcription_model=f"gemini:{doc['info']['models'].get('text')}")
        return {"counts": doc["counts"], "used": pipeline.models.used}

    def _pipeline(self, folder: Path, check: Callable[[], None], call: Call,
                  progress: Callable[..., None] = lambda **_: None) -> Pipeline:
        engine = self.detection.engine
        return Pipeline(
            folder, models=ModelPool(self.ai.gemini, call=call), gradings=self.gradings, mushaf=self.mushaf, progress=progress, check=check,
            whisper=lambda source: self._listen(source, folder, check, call),
            detect=lambda words: engine.detect(words, self.detection.engine_options()),
            units=lambda ids: engine.units(ids, self.detection.engine_options()))

    def _listen(self, source: Path, folder: Path, check: Callable[[], None], call: Call) -> tuple[str, Words]:
        """Whisper's timed words: Groq (free, seconds) when a key is set, else this computer."""
        choice = read_json(folder / "settings.json", {}).get("whisper", "auto")
        order = {"groq": [GROQ], "local": [LOCAL_TURBO, LOCAL_SMALL], "none": []}.get(
            choice, [*([GROQ] if self.settings.key("groq") else []), LOCAL_TURBO, LOCAL_SMALL])
        why = "none was asked for"
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            audio = self.transcription.audio.prepare(source, Path(tmp), check) if order else None
            for name in order:
                backend = self.transcription.backends[name]
                try:
                    raw = backend.transcribe(audio, on_percent=lambda _p: None, check=check, call=call)
                    return backend.label, [{"w": w.text.strip(), "s": round(w.start, 2), "e": round(w.end, 2)}
                                           for w in raw if w.text.strip()]
                except AsrError as e:
                    log.warning("%s failed: %s", name, e)
                    why = str(e)
        raise RuntimeError(why)

    # ---- reading --------------------------------------------------------------------------------------------

    def list(self) -> list[StudySummary]:
        """Newest first."""
        out = []
        for folder in self.dir.glob("*") if self.dir.exists() else []:
            if not folder.name.isdigit() or not (folder / "settings.json").exists():
                continue
            try:
                out.append(self.summary(int(folder.name)))
            except LectureNotFound:                       # its lecture was deleted: nothing can open it any more
                continue
        return sorted(out, key=lambda s: s.created_at, reverse=True)

    def summary(self, lecture_id: int) -> StudySummary:
        lecture = self.lectures.list_one(lecture_id)
        folder = self._folder(lecture_id)
        known = read_json(folder / "settings.json", {})
        source = self.lectures.source(lecture_id)
        doc = folder / "doc.json"
        counts = read_json(folder / "counts.json", {}) if doc.exists() else {}
        return StudySummary(lecture_id=lecture_id, title=lecture.title, sheikh=known.get("sheikh", ""),
                            source_url=lecture.source_url, duration_s=lecture.duration_s, ready=doc.exists(),
                            has_video=Path(source.media_path or "").suffix in VIDEO, job=self._job(lecture_id),
                            counts=counts, created_at=lecture.created_at)

    def page(self, lecture_id: int) -> StudyPage:
        folder = self._folder(lecture_id)
        doc = read_json(folder / "doc.json")
        if doc is None:
            raise StudyNotFound(f"the tafrigh of lecture {lecture_id} is not ready")
        study = self.summary(lecture_id)
        doc["info"].update(title=study.title, sheikh=study.sheikh)
        return StudyPage(study=study, doc=doc, has_matn=(folder / "matn.txt").exists())

    def audio(self, lecture_id: int) -> Path:
        path = self._folder(lecture_id) / "audio.mp3"
        if not path.exists():
            raise StudyNotFound("the audio is not ready")
        return path

    def matn(self, lecture_id: int) -> str:
        path = self._folder(lecture_id) / "matn.txt"
        return path.read_text("utf-8") if path.exists() else ""

    def _folder(self, lecture_id: int) -> Path:
        folder = self.dir / str(int(lecture_id))
        if not folder.exists():
            raise StudyNotFound(f"lecture {lecture_id} has no tafrigh")
        return folder

    def _job(self, lecture_id: int) -> JobSnapshot | None:
        return next(iter(self.jobs.list(lecture_id=lecture_id, kind=KIND, limit=1)), None)

    # ---- the owner's work ------------------------------------------------------------------------------------

    def fix(self, lecture_id: int, *, i: int, j: int, text: str) -> StudyPage:
        """Correct the words [i, j). The page shows the new words, marked; the heard ones stay in the record."""
        text = " ".join(text.split())

        def change(review: Review, doc: dict[str, Any]) -> None:
            if not i < j <= len(doc["words"]) or j - i > 60:
                raise StudyError("there are no such words")
            old = " ".join(w[0] for w in doc["words"][i:j])
            review.fixes = [f for f in review.fixes if f["j"] <= i or f["i"] >= j]
            if text and text != old:
                review.fixes.append({"i": i, "j": j, "text": text, "old": old,
                                     "at": datetime.now(UTC).isoformat(timespec="seconds")})
                review.fixes.sort(key=lambda f: f["i"])

        return self._review(lecture_id, change)

    def checked(self, lecture_id: int, *, i: int, right: bool = True) -> StudyPage:
        """The owner heard this place: the word is right as it stands (or: put the mark back)."""
        def change(review: Review, _doc: dict[str, Any]) -> None:
            review.checked = sorted({*review.checked, i} if right else {*review.checked} - {i})

        return self._review(lecture_id, change)

    def refuse(self, lecture_id: int, *, i: int, j: int, right: bool = False) -> StudyPage:
        """The words [i, j) are marked as a quote but are the sheikh's own (or, `right`: put the quote back)."""
        def change(review: Review, doc: dict[str, Any]) -> None:
            quote = next((q for q in doc["quotes"].values() if (q["i"], q["j"]) == (i, j)), None)
            if quote is None and not right:
                raise StudyError("there is no quote there")
            review.refused = [r for r in review.refused if (r["i"], r["j"]) != (i, j)]
            if quote and not right:
                review.refused = sorted([*review.refused, {"i": i, "j": j, "ref": quote["ref"]}], key=lambda r: r["i"])

        return self._review(lecture_id, change)

    def retitle(self, lecture_id: int, *, i: int, title: str | None) -> StudyPage:
        def change(review: Review, _doc: dict[str, Any]) -> None:
            review.titles.pop(str(i), None)
            if title is not None:
                review.titles[str(i)] = " ".join(title.split())

        return self._review(lecture_id, change)

    def set_matn(self, lecture_id: int, text: str) -> StudyPage:
        """Paste the explained book (or part of it); an empty text removes it."""
        self._not_running(lecture_id)
        folder = self._folder(lecture_id)
        path = folder / "matn.txt"
        with self._write:
            if text.strip():
                path.write_text(text, "utf-8")
            else:
                path.unlink(missing_ok=True)
        return self._rebuild(lecture_id)

    def details(self, lecture_id: int, *, title: str | None, sheikh: str | None) -> StudySummary:
        folder = self._folder(lecture_id)
        if title and title.strip():
            self.lectures.rename(lecture_id, title)
        if sheikh is not None:
            with self._write:
                write_json(folder / "settings.json", {**read_json(folder / "settings.json", {}), "sheikh": sheikh.strip()})
        return self.summary(lecture_id)

    def recheck_quotes(self, lecture_id: int) -> StudyPage:
        """Look for ayat and hadiths again in the corrected text."""
        self._not_running(lecture_id)
        with self._write:
            self._pipeline(self._folder(lecture_id), lambda: None, Call()).find_quotes_again()
        return self.page(lecture_id)

    def delete(self, lecture_id: int) -> None:
        """Delete the tafrigh. The lecture and its media stay."""
        self._not_running(lecture_id)
        shutil.rmtree(self._folder(lecture_id))

    def _review(self, lecture_id: int, change: Callable[[Review, dict[str, Any]], None]) -> StudyPage:
        self._not_running(lecture_id)
        folder = self._folder(lecture_id)
        with self._write:
            doc = read_json(folder / "doc.json")
            if doc is None:
                raise StudyNotFound("the page is not ready")
            review = Review(**read_json(folder / "review.json", {}))
            change(review, doc)
            write_json(folder / "review.json", asdict(review))
        return self._rebuild(lecture_id)

    def _rebuild(self, lecture_id: int) -> StudyPage:
        with self._write:
            self._pipeline(self._folder(lecture_id), lambda: None, Call()).build()
        return self.page(lecture_id)


__all__ = ["STEPS", "AiError", "JobError", "StudyError", "StudyNotFound", "StudyService", "bare"]
