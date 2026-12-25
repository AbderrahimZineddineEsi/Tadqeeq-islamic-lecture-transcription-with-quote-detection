"""The engine and Laya judge together (features/verification/joint.py), and the check after a detection."""

import pytest
import test_verification
from test_verification import WORDS, finding, use_laya, verdicts

from wahy.features.lectures.parsing import TimedWord
from wahy.features.verification import joint

api = test_verification.api
RULE = joint.rule()
SURE, NO = {"CORRECT": 0.97, "FALSE": 0.02, "NOT_SURE": 0.01}, {"CORRECT": 0.01, "FALSE": 0.98, "NOT_SURE": 0.01}
CONFIG = {"wahy_envelope": 3, "wahy_questions": ["verdict"], "model_name": RULE["model"]}


def judge(p: float, laya: dict, kind: str = "HADITH", **kw):
    data = finding(1, 2, 6, sourceType=kind, probability=p)
    return joint.judge(data, **{"engine": f"{RULE['engine']}:loose", "model": RULE["model"], "probabilities": laya} | kw)


def test_each_judge_moves_the_result():
    assert judge(0.9, SURE).verdict == "CORRECT" and judge(0.05, NO).verdict == "FALSE"
    assert judge(0.5, NO).probability < judge(0.5, SURE).probability
    assert judge(0.2, SURE).probability < judge(0.8, SURE).probability


@pytest.mark.parametrize("other", [{"engine": "v5"}, {"model": "another-laya"}, {"model": None}, {"probabilities": None}])
def test_no_rule_for_another_pair(other):
    assert judge(0.9, SURE, **other) is None


def detect(client, laya_answers: dict, config=CONFIG, **request):
    use_laya(client, config, {"verdict": {"choice": max(laya_answers, key=laya_answers.get), "probabilities": laya_answers}})
    lectures, jobs = client.app.state.lectures, client.app.state.jobs
    lecture_id = lectures.create_empty(title="درس", source_kind="text")
    lectures.replace_words(lecture_id, [TimedWord(w, i * 0.5, i * 0.5 + 0.4) for i, w in enumerate(WORDS)])
    found = [finding(1, 2, 4, probability=0.45, needsCheck=False), finding(4, 10, 12, probability=0.13, needsCheck=True),
             finding(2, 20, 25, sourceType="HADITH", unitId="H1", probability=0.2, needsCheck=True),
             finding(3, 40, 46, sourceType="HADITH", unitId="H2", probability=0.55, needsCheck=False)]
    asked = []
    client.engine.finder = lambda w, o: asked.append(o) or [dict(f) for f in found]
    job = client.post(f"/api/lectures/{lecture_id}/detect", json={"engine": RULE["engine"], **request}).json()["job"]
    result = jobs.wait(job["id"], timeout=30).result
    if result["laya_job"]:
        done = jobs.wait(result["laya_job"], timeout=30)
        assert done.status == "done", done.error
    return asked[-1]["profile"], result["laya_job"], list(verdicts(client, lecture_id).values())


def test_laya_drops_only_what_the_engine_doubted(api):
    profile, job, left = detect(api, NO)
    assert profile == "loose" and job
    # the verse and the hadith the engine was sure of stay, marked as doubtful or false; the exact word moves with each refit
    kept = api.get("/api/lectures/1/findings").json()["findings"]
    assert [f["data"]["probability"] for f in kept] == [0.45, 0.55]
    assert all(v["verdict"] in ("FALSE", "NOT_SURE") for v in left)
    assert left[0]["details"]["joint"]["laya"] == "FALSE"


def test_laya_confirms(api):
    assert len(detect(api, SURE)[2]) == 4


@pytest.mark.parametrize("off", [{"laya": False}, {"engine": "v5"}])
def test_the_engine_works_alone(api, off):
    assert detect(api, NO, **off) == ("normal", None, [None] * 4)
    assert detect(api, NO, config={**CONFIG, "model_name": "another-laya"})[1] is None
