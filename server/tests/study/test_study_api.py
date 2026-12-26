"""The whole way through the API with stand-ins for Gemini, Whisper, YouTube and the engine: link in, page out, the
owner's corrections, and going on after a stop."""

from __future__ import annotations

import json
import re

import pytest
from fakes import FakeAsr, FakeEngine, FakeYoutube, make_audio

from wahy.core.ai.gemini import GeminiText
from wahy.core.ai.types import AiError
from wahy.features.transcription.backends import RawWord

SPEECH = ("قال رحمه الله ويجب صوم رمضان على كل مسلم بالغ عاقل قادر. أي أن الصوم واجب على هؤلاء ولا يجوز تركه. "
          "وفي الحديث ليس من البر الصيام في السفر. والله أعلم.")


class FakeGemini:
    """Answers each step from the request itself: hears SPEECH, puts one heading, and marks the matn and the hadith."""

    def __init__(self):
        self.calls: list[str] = []
        self.down: set[str] = set()

    def write(self, *, prompt, call, system=None, audio=None, options=None, json_reply=False, max_output_tokens=0):
        kind = "listen" if audio else "reader" if "MISHEARD" in system else "outline" if "table of contents" in system \
            else "layout"
        self.calls.append(kind)
        call.check()
        if kind in self.down:
            raise AiError("used up", status=429)
        if kind == "listen":
            text = SPEECH if "3.1" in options.model else SPEECH.replace("ولا يجوز", "ولا يكره")
        elif kind == "outline":
            assert re.search(r"\[0 0:00\] قال", prompt)
            text = json.dumps({"sections": [{"start": 0, "kind": "sharh", "level": 1, "title": "وجوب الصوم", "basis": "machine"}]})
        elif kind == "reader":
            text = '[{"line":0,"word":"عاقل","why":"تجربة"},{"line":0,"word":"غير موجودة","why":"x"},{"line":9'
        else:
            text = prompt.replace("ويجب صوم رمضان على كل مسلم بالغ عاقل قادر", "{{ويجب صوم رمضان على كل مسلم بالغ عاقل قادر}}.\n") \
                .replace("ليس من البر الصيام في السفر", "«ليس من البر الصيام في السفر».\n")
        return GeminiText(text, True, "STOP", options.model, 10, 5)


def finder(words, options):
    text = [w["word"] for w in words]
    i = text.index("ليس")
    return [{"sourceType": "HADITH", "unitId": "AbiDawud:2407", "displayRef": "سنن أبي داود (2407)", "candidateRefs": [],
             "confidenceBand": "CANDIDATE", "wordStartIdx": i, "wordEndIdx": i + 5, "segments": [[i, i + 6]],
             "canonicalSegments": ["ليس من البر الصوم في السفر"], "canonicalText": "ليس من البر الصوم في السفر",
             "confidence": 0.7}]


@pytest.fixture
def studio(client, tmp_path):
    state = client.app.state
    study, gemini = state.study, FakeGemini()
    state.settings.set_key("gemini", "AIza" + "x" * 30)
    study.ai.gemini = gemini
    words = [RawWord(re.sub(r"[.،]", "", w), 0.3 * i, 0.3 * i + 0.25) for i, w in enumerate(SPEECH.replace("ولا يجوز", "ولا يكره").split())]
    fake = FakeAsr("local-turbo-int8", words=words)
    study.transcription.backends = {"local-turbo-int8": fake, "local-small-int8": fake, "groq-whisper-large-v3-turbo": fake}
    engine = FakeEngine(finder)
    engine.units = lambda ids, options=None: {i: {"ref": i, "words": "حدثنا فلان ليس من البر الصوم في السفر".split(), "full": None} for i in ids}
    study.detection.engine = engine
    state.lectures.media.fetcher = FakeYoutube(make_audio(tmp_path / "in" / "a.mp3", 12.0), title="درس الصيام", duration=12.0)
    client.gemini, client.study = gemini, study
    return client


def finish(client, started):
    return client.study.jobs.wait(started["job"]["id"], timeout=30)


def make(client):
    r = client.post("/api/study/link", json={"url": "https://youtu.be/x", "sheikh": "الشيخ فلان"})
    assert r.status_code == 202, r.text
    job = finish(client, r.json())
    assert job.status == "done", job.error
    return r.json()["study"]["lecture_id"]


def test_a_link_becomes_a_page(studio):
    lecture = make(studio)
    page = studio.get(f"/api/study/{lecture}").json()
    doc = page["doc"]
    assert page["study"]["title"] == "درس الصيام" and page["study"]["sheikh"] == "الشيخ فلان"
    assert " ".join(w[0] for w in doc["words"]) == re.sub(r"[.،]", "", SPEECH)          # nothing added, lost or moved
    assert [b["type"] for b in doc["blocks"]] == ["heading", "matn", "para", "para"]
    quote = next(iter(doc["quotes"].values()))
    assert quote["differs"][0]["heard"] == "الصيام" and quote["full"].startswith("حدثنا")
    kinds = {d["kind"]: doc["words"][d["i"]][0] for d in doc["doubts"]}
    assert kinds == {"ruling": "يجوز", "reader": "عاقل"}
    # the lecture got the words too, so the other screens work on it
    assert studio.get(f"/api/lectures/{lecture}").json()["word_count"] == len(doc["words"])
    assert studio.get(f"/api/study/{lecture}/audio", headers={"Range": "bytes=0-99"}).status_code == 206


def test_the_owner_corrects_and_the_heard_word_is_kept(studio):
    lecture = make(studio)
    doc = studio.get(f"/api/study/{lecture}").json()["doc"]
    k = next(d["i"] for d in doc["doubts"] if d["kind"] == "ruling")
    page = studio.post(f"/api/study/{lecture}/fix", json={"i": k, "j": k + 1, "text": "يحل"}).json()["doc"]
    assert page["words"][k][0] == "يجوز" and page["fixes"][0]["text"] == "يحل" and page["info"]["quotes_stale"]
    text = studio.get(f"/api/study/{lecture}/export/txt").text
    assert "ولا يحل تركه" in text and "يجوز" not in text and "تفريغ آلي" in text
    again = studio.post(f"/api/study/{lecture}/quotes").json()["doc"]
    assert not again["info"]["quotes_stale"] and len(again["quotes"]) == 1
    back = studio.post(f"/api/study/{lecture}/fix", json={"i": k, "j": k + 1, "text": ""}).json()["doc"]
    assert back["fixes"] == []
    assert studio.post(f"/api/study/{lecture}/fix", json={"i": 900, "j": 901, "text": "x"}).status_code == 409


def test_a_quote_the_owner_takes_back_stays_away_until_it_is_put_back(studio):
    lecture = make(studio)
    doc = studio.get(f"/api/study/{lecture}").json()["doc"]
    quote = next(iter(doc["quotes"].values()))
    words = {"i": quote["i"], "j": quote["j"]}
    page = studio.post(f"/api/study/{lecture}/refuse", json=words).json()["doc"]
    assert len(page["quotes"]) == len(doc["quotes"]) - 1 and page["words"] == doc["words"]
    assert page["refused"] == [{**words, "ref": quote["ref"]}]
    assert not any(s["kind"] in ("quote", "unmatched") and s["i"] < quote["j"] and s["j"] > quote["i"] for b in page["blocks"] for s in b["spans"])
    again = studio.post(f"/api/study/{lecture}/quotes").json()["doc"]          # a new search does not bring it back
    assert len(again["quotes"]) == len(page["quotes"])
    assert studio.post(f"/api/study/{lecture}/refuse", json={"i": 0, "j": 900}).status_code == 409
    back = studio.post(f"/api/study/{lecture}/refuse", json={**words, "right": True}).json()["doc"]
    assert back["quotes"].keys() == doc["quotes"].keys() and back["refused"] == []


def test_checked_titles_and_matn(studio):
    lecture = make(studio)
    doc = studio.get(f"/api/study/{lecture}").json()["doc"]
    for d in doc["doubts"]:
        doc = studio.post(f"/api/study/{lecture}/checked", json={"i": d["i"]}).json()["doc"]
    assert doc["counts"]["doubts"] == 0
    doc = studio.post(f"/api/study/{lecture}/title", json={"i": 0, "title": "عنواني"}).json()["doc"]
    assert doc["toc"][0]["title"] == "عنواني" and doc["blocks"][0]["basis"] == "owner"
    matn = "كتاب الصيام: وَيَجِبُ صَوْمُ رَمَضَانَ عَلَى كُلِّ مُسْلِمٍ بَالِغٍ عَاقِلٍ قَادِرٍ"
    doc = studio.put(f"/api/study/{lecture}/matn", json={"text": matn}).json()["doc"]
    printed = next(b for b in doc["blocks"] if b["type"] == "matn")["printed"]
    assert printed["lines"] == [["وَيَجِبُ صَوْمُ رَمَضَانَ عَلَى كُلِّ مُسْلِمٍ بَالِغٍ عَاقِلٍ قَادِرٍ"]]
    assert studio.get(f"/api/study/{lecture}/matn").json()["text"] == matn


def test_it_goes_on_from_where_it_stopped(studio):
    studio.gemini.down = {"layout"}
    r = studio.post("/api/study/link", json={"url": "https://youtu.be/x"}).json()
    lecture = r["study"]["lecture_id"]
    assert finish(studio, r).status == "failed"
    assert studio.get(f"/api/study/{lecture}").status_code == 404
    studio.gemini.down, studio.gemini.calls = set(), []
    assert finish(studio, studio.post(f"/api/study/{lecture}").json()).status == "done"
    assert set(studio.gemini.calls) == {"layout"}                  # nothing already done was asked again
    listed = studio.get("/api/study").json()[0]
    assert listed["ready"] and listed["counts"]["hadith"] == 1 and listed["counts"]["doubts"] == 2


def test_without_whisper_the_page_still_comes(studio):
    studio.study.transcription.backends = {k: FakeAsr(k, error="no GPU") for k in studio.study.transcription.backends}
    doc = studio.get(f"/api/study/{make(studio)}").json()["doc"]
    assert doc["info"]["models"]["witness"] is None
    assert doc["words"][0][1] <= doc["words"][-1][1] <= 13


def test_exports_say_who_wrote_what(studio):
    lecture = make(studio)
    html = studio.get(f"/api/study/{lecture}/export/html").text
    assert "عنوان آلي" in html and "تفريغ آلي لم يراجعه إنسان" in html and "سُمع «الصيام» وفي الكتاب «الصوم»" in html
    assert "<script" not in html
    assert studio.get(f"/api/study/{lecture}/export/doc").headers["content-type"].startswith("application/msword")


def test_what_cannot_be_done_says_why(studio):
    assert studio.get("/api/study/99").status_code == 404
    studio.app.state.settings.set_key("gemini", None)
    r = studio.post("/api/study/link", json={"url": "https://youtu.be/x"})
    assert r.status_code == 409 and "Gemini key" in r.json()["detail"]


def test_deleting_the_tafrigh_keeps_the_lecture(studio):
    lecture = make(studio)
    assert studio.delete(f"/api/study/{lecture}").status_code == 204
    assert studio.get("/api/study").json() == []
    assert studio.get(f"/api/lectures/{lecture}").status_code == 200

