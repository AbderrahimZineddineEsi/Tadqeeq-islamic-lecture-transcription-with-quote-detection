"""What the study API sends and receives (the web app's types are generated from these)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from wahy.core.jobs import JobSnapshot


class StudyOptions(BaseModel):
    title: str | None = None
    sheikh: str | None = None
    whisper: Literal["auto", "groq", "local", "none"] = Field(
        "auto", description="who gives the word times: Groq when a key is set, else this computer")


class StudyFromLink(StudyOptions):
    url: str = Field(min_length=8)


class StudySummary(BaseModel):
    lecture_id: int
    title: str
    sheikh: str
    source_url: str | None
    has_video: bool
    duration_s: float | None
    ready: bool                       # the page can be opened
    job: JobSnapshot | None           # the newest job that made it (or is making it)
    counts: dict[str, Any]
    created_at: datetime


class StudyStarted(BaseModel):
    study: StudySummary
    job: JobSnapshot


class StudyPage(BaseModel):
    """The page: see server/wahy/features/study/document.py for what is inside `doc`."""

    study: StudySummary
    doc: dict[str, Any]
    has_matn: bool


class Fix(BaseModel):
    """The owner's correction of the words [i, j). An empty text takes the correction back."""

    i: int = Field(ge=0)
    j: int = Field(gt=0)
    text: str = Field(max_length=400)


class CheckedIn(BaseModel):
    i: int = Field(ge=0)
    right: bool = True


class RefuseIn(BaseModel):
    """The quote on the words [i, j) is not one: they are the sheikh's own. `right`: it is one after all."""

    i: int = Field(ge=0)
    j: int = Field(gt=0)
    right: bool = False


class TitleIn(BaseModel):
    i: int = Field(ge=0, description="the first word of the section")
    title: str | None = Field(None, max_length=160, description="null: the machine's title again")


class MatnIn(BaseModel):
    text: str = Field(max_length=3_000_000)


class DetailsIn(BaseModel):
    title: str | None = Field(None, max_length=300)
    sheikh: str | None = Field(None, max_length=200)


class RedoIn(BaseModel):
    step: Literal["listen", "compare", "outline", "layout", "quotes"]
