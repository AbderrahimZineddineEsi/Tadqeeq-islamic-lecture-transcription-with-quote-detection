"""Compares Laya models on the same cards.   python scripts/laya_v4/evaluate.py DATA_DIR pred_a.json pred_b.json ...

A card's truth is its CORRECT share against its FALSE share; cards whose truth is unclear (NOT_SURE leads) are left out.
"keeps real" is what matters most: a real quote that Laya calls false is lost for the reader."""
import json, os, sys


def truth(row):
    p = row["gold"]["verdict"]["probabilities"]
    return None if p["NOT_SURE"] >= max(p["CORRECT"], p["FALSE"]) else p["CORRECT"] > p["FALSE"]


def area(pairs):
    """chance that a real quote gets a higher score than a false one"""
    s = sorted(pairs); rank, i = 0.0, 0
    while i < len(s):
        j = i
        while j < len(s) and s[j][0] == s[i][0]: j += 1
        rank += sum(g for _, g in s[i:j]) * (i + j + 1) / 2; i = j
    n = sum(g for _, g in s); m = len(s) - n
    return (rank - n * (n + 1) / 2) / (n * m) if n and m else float("nan")


def line(rows, pred):
    pairs = [(pred[r["id"]][0] / max(1e-9, pred[r["id"]][0] + pred[r["id"]][1]), truth(r)) for r in rows if truth(r) is not None and r["id"] in pred]
    real, false = [p for p, g in pairs if g], [p for p, g in pairs if not g]
    if not real or not false: return "too few"
    bar = sorted(real)[int(.02 * len(real))]            # the score that keeps 98% of the real quotes
    return (f"{len(pairs):5} cards  right {(sum(p >= .5 for p in real) + sum(p < .5 for p in false)) / len(pairs):.1%}  keeps real {sum(p >= .5 for p in real) / len(real):.1%}"
            f"  removes false {sum(p < .5 for p in false) / len(false):.1%}  area {area(pairs):.3f}  at 98% kept removes {sum(p < bar for p in false) / len(false):.1%}")


if __name__ == "__main__":
    data, *preds = sys.argv[1:]
    for f in json.load(open(preds[0])):
        rows = [json.loads(l) for l in open(os.path.join(data, f), encoding="utf-8")]
        kinds = {"all": lambda r: True, "verses": lambda r: r["meta"].get("source_type") == "QURAN", "hadiths": lambda r: r["meta"].get("source_type") == "HADITH", "6 words or less": lambda r: (r["meta"].get("span_words") or 99) <= 6}
        for k, keep in kinds.items():
            for p in preds:
                print(f"{f:16} {k:16} {os.path.basename(p)[5:-5]:12}", line([r for r in rows if keep(r)], json.load(open(p)).get(f, {})))
