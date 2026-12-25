"""How many quotes are found at a given share of real marks: the engine alone, and with Laya as a second judge.
Cross-validated by lecture, mean of several cuts.
    python scripts/engine_v6/laya_curve.py labels.json findings.jsonl practice_MODEL.json ..."""
import json, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
import score as sc

labels, found = json.load(open(sys.argv[1])), sc.load(sys.argv[2])
members = {d["id"]: [e["members"] for e in d["envelopes"]] for d in map(json.loads, open(sys.argv[2]))}
lg = lambda p: float(np.log(np.clip(p, 1e-3, 1 - 1e-3) / (1 - np.clip(p, 1e-3, 1 - 1e-3))))
of_text = {}
for q in labels:
    of_text.setdefault(q["id"], []).append(q)
SHARES = (0.75, 0.80, 0.85, 0.90, 0.95)


def curve(name, laya):
    rows = []
    for i, d in found.items():
        for n, x in enumerate(d["f"]):
            m, e = sc.marked(x), lg(x["p"])
            a = laya.get((i, n), (0.5, 0.3, 0.2)) if laya else None
            long = min(len(m), 10) / 10
            f = [e, long, e * long] + ([lg(a[0]), lg(a[1]), lg(a[0]) * long, lg(a[1]) * long] if a else [])
            rows.append((i, x, f, sum(any(q["s"] <= t <= q["e"] for q in of_text.get(i, [])) for t in m) >= 0.5 * len(m)))
    kinds = np.array([r[1]["type"] == "QURAN" for r in rows]); X = np.array([r[2] for r in rows]); y = np.array([r[3] for r in rows]); g = np.array([r[0] for r in rows])
    got = {k: [] for k in "QH"}
    for seed in range(3):
        order = {i: v for v, i in enumerate(np.random.default_rng(seed).permutation(np.unique(g)))}
        fold = np.array([order[i] % 5 for i in g]); p = np.zeros(len(y))
        for kind in (True, False):
            for k in range(5):
                a, b = (kinds == kind) & (fold != k), (kinds == kind) & (fold == k)
                s = X[a].std(0) + 1e-9
                p[b] = LogisticRegression(max_iter=2000, C=0.3).fit(X[a] / s, y[a]).predict_proba(X[b] / s)[:, 1]
        P = {id(r[1]): v for r, v in zip(rows, p)}
        best = {k: [0.0] * len(SHARES) for k in "QH"}
        for bar in np.arange(0.04, 0.985, 0.02):
            n = sc.score(labels, found, verdict=lambda i, x: P.get(id(x), 1) >= bar)[0]
            for k in "QH":
                real, hit = n[k, "real"] / max(1, n[k, "shown"]), n[k, "found"] / max(1, n[k, "asked"])
                for j, want in enumerate(SHARES):
                    if real >= want:
                        best[k][j] = max(best[k][j], hit)
        for k in "QH":
            got[k].append(best[k])
    for k, title in (("Q", "verses "), ("H", "hadiths")):
        m, sd = np.mean(got[k], 0), np.std(got[k], 0)
        print(f"{title} {name:12}", "  ".join(f"{v:.1%}" for v in m), f"  (cuts differ by {sd.max():.1%})", flush=True)


print("found when this share is real:", "  ".join(f"{s:.0%}" for s in SHARES))
curve("engine alone", None)
for f in sys.argv[3:]:
    got = next(iter(json.load(open(f)).values())); laya = {}
    for key, p in got.items():
        i, n = key.rsplit("|", 1)
        for m in members[i][int(n)]:
            laya[i, m] = p
    curve("+ " + f.rsplit("practice_", 1)[-1][:-5], laya)
