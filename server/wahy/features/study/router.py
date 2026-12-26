"""HTTP for study tafrighs: make one from a link, a file or a lecture (a job: follow it at /api/jobs/{id}/events),
read the page, correct it, paste the matn, and take it out as PDF, web page, Word-ready HTML or text. It only turns HTTP
into `StudyService` calls."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response

from wahy.features.lectures.media import MediaError
from wahy.features.lectures.service import LectureNotFound
from wahy.features.study import export
from wahy.features.study.schemas import (
    CheckedIn,
    DetailsIn,
    Fix,
    MatnIn,
    RedoIn,
    RefuseIn,
    StudyFromLink,
    StudyOptions,
    StudyPage,
    StudyStarted,
    StudySummary,
    TitleIn,
)
from wahy.features.study.service import StudyError, StudyNotFound, StudyService

router = APIRouter(prefix="/api/study", tags=["study"])


def get_study(request: Request) -> StudyService:
    return request.app.state.study


Study = Annotated[StudyService, Depends(get_study)]


@contextmanager
def study_errors() -> Iterator[None]:
    try:
        yield
    except (StudyNotFound, LectureNotFound) as e:
        raise HTTPException(404, f"not found: {e}") from None
    except MediaError as e:
        raise HTTPException(400, str(e)) from None
    except (StudyError, export.NoPdf) as e:
        raise HTTPException(409, str(e)) from None


@router.get("")
def list_studies(study: Study) -> list[StudySummary]:
    return study.list()


@router.post("/link", status_code=202)
def study_link(body: StudyFromLink, study: Study) -> StudyStarted:
    """A YouTube link → a tafrigh, in the background."""
    with study_errors():
        return study.start_link(body.url, body)


@router.post("/upload", status_code=202)
def study_upload(study: Study, file: Annotated[UploadFile, File()], title: Annotated[str | None, Form()] = None,
                 sheikh: Annotated[str | None, Form()] = None,
                 whisper: Annotated[Literal["auto", "groq", "local", "none"], Form()] = "auto") -> StudyStarted:
    """An audio or video file → a tafrigh, in the background."""
    with study_errors():
        return study.start_upload(file.file, file.filename or "", StudyOptions(title=title, sheikh=sheikh, whisper=whisper))


@router.post("/{lecture_id}", status_code=202)
def study_lecture(lecture_id: int, study: Study, body: StudyOptions | None = None) -> StudyStarted:
    """A tafrigh of a lecture that is already here; also continues one that stopped."""
    with study_errors():
        return study.start_for_lecture(lecture_id, body or StudyOptions())


@router.get("/{lecture_id}")
def get_study_page(lecture_id: int, study: Study) -> StudyPage:
    with study_errors():
        return study.page(lecture_id)


@router.get("/{lecture_id}/summary")
def get_study_summary(lecture_id: int, study: Study) -> StudySummary:
    with study_errors():
        return study.summary(lecture_id)


@router.patch("/{lecture_id}")
def edit_study_details(lecture_id: int, body: DetailsIn, study: Study) -> StudySummary:
    with study_errors():
        return study.details(lecture_id, title=body.title, sheikh=body.sheikh)


@router.delete("/{lecture_id}", status_code=204)
def delete_study(lecture_id: int, study: Study) -> None:
    """Delete the tafrigh; the lecture and its media stay."""
    with study_errors():
        study.delete(lecture_id)


@router.get("/{lecture_id}/audio")
def study_audio(lecture_id: int, study: Study) -> FileResponse:
    """The lesson's sound (small, seeking works)."""
    with study_errors():
        return FileResponse(study.audio(lecture_id), media_type="audio/mpeg")


@router.post("/{lecture_id}/fix")
def fix_words(lecture_id: int, body: Fix, study: Study) -> StudyPage:
    with study_errors():
        return study.fix(lecture_id, i=body.i, j=body.j, text=body.text)


@router.post("/{lecture_id}/checked")
def mark_checked(lecture_id: int, body: CheckedIn, study: Study) -> StudyPage:
    with study_errors():
        return study.checked(lecture_id, i=body.i, right=body.right)


@router.post("/{lecture_id}/refuse")
def refuse_quote(lecture_id: int, body: RefuseIn, study: Study) -> StudyPage:
    with study_errors():
        return study.refuse(lecture_id, i=body.i, j=body.j, right=body.right)


@router.post("/{lecture_id}/title")
def edit_heading(lecture_id: int, body: TitleIn, study: Study) -> StudyPage:
    with study_errors():
        return study.retitle(lecture_id, i=body.i, title=body.title)


@router.get("/{lecture_id}/matn")
def get_matn(lecture_id: int, study: Study) -> MatnIn:
    with study_errors():
        return MatnIn(text=study.matn(lecture_id))


@router.put("/{lecture_id}/matn")
def paste_matn(lecture_id: int, body: MatnIn, study: Study) -> StudyPage:
    with study_errors():
        return study.set_matn(lecture_id, body.text)


@router.post("/{lecture_id}/quotes")
def recheck_quotes(lecture_id: int, study: Study) -> StudyPage:
    """Look for ayat and hadiths again, in the corrected text."""
    with study_errors():
        return study.recheck_quotes(lecture_id)


@router.post("/{lecture_id}/redo", status_code=202)
def redo_step(lecture_id: int, body: RedoIn, study: Study) -> StudyStarted:
    with study_errors():
        return study.redo(lecture_id, body.step)


@router.get("/{lecture_id}/export/{form}")
def export_study(lecture_id: int, form: Literal["pdf", "html", "print", "txt", "doc"], study: Study) -> Response:
    """pdf: an A4 file · html: one page to keep, with the sound when it is next to it · print: the A4 page in the
    browser · txt: plain text · doc: opens in Word."""
    with study_errors():
        page = study.page(lecture_id)
        if form == "print":
            return HTMLResponse(export.html(page.doc, printing=True))
        body, mime = export.make(page.doc, form)
    name = quote(f"{page.study.title}.{form}")
    return Response(body, media_type=mime, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{name}"})
