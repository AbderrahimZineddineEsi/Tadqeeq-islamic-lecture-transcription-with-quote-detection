"""The rule that joins the engine's probability with Laya's (server/wahy/features/verification/joint.json).
One small logistic model for verses, one for hadiths, from the practice lectures:
    x = [e, long, e*long, c, f, c*long, f*long]   e, c, f = log-odds of the engine, of Laya's CORRECT and FALSE;
                                                  long = min(marked words, 10) / 10
    python scripts/engine_v6/laya_joint.py labels.json findings.jsonl practice_MODEL.json ENGINE MODEL_NAME OUT.json
`accept`: shown as sure; between `check` and `accept`: "please check"; under `check`: ordinary speech
(what the engine itself was sure of stays on the list, a verse as "please check").
The printed numbers are cross-validated by lecture; the saved rule is fitted on all of them."""
import json, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
import score as sc

labels, found = json.load(open(sys.argv[1])), sc.load(sys.argv[2])
laya = {}
for key, p in next(iter(json.load(open(sys.argv[3])).values())).items():
    i, n = key.rsplit("|", 1)
    for m in found[i]["envelopes"][int(n)]["members"]:
        laya[i, m] = p
lg = lambda p: float(np.log(np.clip(p, 1e-3, 1 - 1e-3) / (1 - np.clip(p, 1e-3, 1 - 1e-3))))
of_text = {}
for q in labels:
    of_text.setdefault(q["id"], []).append(q)
rows = []
for i, d in found.items():
    for n, x in enumerate(d["f"]):
        m, a, e = sc.marked(x), laya[i, n], lg(x["p"]); long = min(len(m), 10) / 10; c, f = lg(a[0]), lg(a[1])
        rows.append((i, x, [e, long, e * long, c, f, c * long, f * long],
                     sum(any(q["s"] <= t <= q["e"] for q in of_text.get(i, [])) for t in m) >= 0.5 * len(m)))
kind = np.array(["QURAN" if r[1]["type"] == "QURAN" else "HADITH" for r in rows]); X = np.array([r[2] for r in rows])
y = np.array([r[3] for r in rows]); g = np.array([r[0] for r in rows]); hours = sum(max((x["e"] for x in d["f"]), default=0) for d in found.values()) / 8000
fit = lambda a: LogisticRegression(max_iter=3000, C=0.3).fit(X[a] / S, y[a])
S = X.std(0) + 1e-9
mean = {k: np.zeros((len(np.arange(0.05, 0.96, 0.05)), 3)) for k in "QH"}
for seed in range(3):
    ids = np.random.default_rng(seed).permutation(np.unique(g)); fold = {i: v % 5 for v, i in enumerate(ids)}; F = np.array([fold[i] for i in g]); p = np.zeros(len(y))
    for k in ("QURAN", "HADITH"):
        for f in range(5):
            b = (kind == k) & (F == f); p[b] = fit((kind == k) & (F != f)).predict_proba(X[b] / S)[:, 1]
    P = {id(r[1]): v for r, v in zip(rows, p)}
    for j, bar in enumerate(np.arange(0.05, 0.96, 0.05)):
        n = sc.score(labels, found, verdict=lambda i, x: P[id(x)] >= bar)[0]
        for k in "QH":
            mean[k][j] += np.array([n[k, "found"] / n[k, "asked"], n[k, "real"] / n[k, "shown"], n[k, "shown"] / hours]) / 3
for k, t in (("Q", "verses"), ("H", "hadiths")):
    print(t, " | ".join(f"{b:.2f}: {a:.1%} found {r:.0%} real {s:.0f}/h" for b, (a, r, s) in zip(np.arange(0.05, 0.96, 0.05), mean[k])))
bars = {"QURAN": {"accept": 0.4, "check": 0.25}, "HADITH": {"accept": 0.5, "check": 0.38}}
out = {"engine": sys.argv[4], "model": sys.argv[5], "inputs": ["e", "long", "e*long", "c", "f", "c*long", "f*long"], "kinds": {}}
for k in ("QURAN", "HADITH"):
    m = fit(kind == k); out["kinds"][k] = {"w": [round(float(v), 5) for v in m.coef_[0] / S], "b": round(float(m.intercept_[0]), 5), **bars[k]}
json.dump(out, open(sys.argv[6], "w"), indent=1); print(json.dumps(out["kinds"]))
