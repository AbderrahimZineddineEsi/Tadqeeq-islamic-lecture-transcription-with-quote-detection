"""The engine's and Laya's judgements of one finding, joined into one probability.

    judged = joint.judge(finding_data, engine="v7:loose", model="laya-wahy-r7-r2_base", probabilities={...})
    judged.verdict       # CORRECT (sure) | NOT_SURE ("please check") | FALSE (ordinary speech)

The rule (joint.json) is fitted on the practice lectures by scripts/engine_v6/laya_joint.py for one engine and
one Laya model. With any other pair `judge` returns None, and Laya's own verdict is saved as it is.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

RULE_FILE = Path(__file__).with_name("joint.json")


@dataclass(frozen=True)
class Judged:
    probability: float  # that the finding is a real quote
    verdict: str


@lru_cache
def rule() -> dict[str, Any]:
    return json.loads(RULE_FILE.read_text(encoding="utf-8"))


def _log_odds(p: float) -> float:
    p = min(max(p, 1e-3), 1 - 1e-3)
    return math.log(p / (1 - p))


def judge(
    data: dict[str, Any], *, engine: str, model: str | None, probabilities: dict[str, Any] | None
) -> Judged | None:
    r = rule()
    own, laya = data.get("probability"), probabilities or {}
    fits = engine.partition(":")[0] == r["engine"] and model == r["model"]
    if not fits or not isinstance(own, int | float) or not {"CORRECT", "FALSE"} <= laya.keys():
        return None
    k = r["kinds"]["QURAN" if data.get("sourceType") == "QURAN" else "HADITH"]
    marked = len({t for a, b in data.get("segments") or [] for t in range(a, b)})
    long = min(marked, 10) / 10
    e, c, f = (_log_odds(float(v)) for v in (own, laya["CORRECT"], laya["FALSE"]))
    inputs = (e, long, e * long, c, f, c * long, f * long)
    z = k["b"] + sum(w * x for w, x in zip(k["w"], inputs, strict=True))
    p = 1 / (1 + math.exp(-z))
    verdict = "CORRECT" if p >= k["accept"] else "NOT_SURE" if p >= k["check"] else "FALSE"
    return Judged(round(p, 4), verdict)
