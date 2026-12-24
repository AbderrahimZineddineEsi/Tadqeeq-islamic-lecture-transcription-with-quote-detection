"""Does Laya's answer add anything to the engine's own probability? Cross-validated by lecture.
    python scripts/engine_v6/laya_stack.py judged.jsonl labels.json=findings.jsonl ..."""
import json, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
import score as sc

J = {(d["id"], m): j["answers"]["verdict"]["probabilities"] for d in map(json.loads, open(sys.argv[1])) for j in d["judged"] for m in j["members"]}
logit = lambda p: float(np.log(np.clip(p, 1e-3, 1 - 1e-3) / (1 - np.clip(p, 1e-3, 1 - 1e-3))))
for pair in sys.argv[2:]:
    lab, fnd = pair.split("="); labels, found = json.load(open(lab)), sc.load(fnd)
    X, y, g, key = [], [], [], []
    for i, d in found.items():
        qs = [q for q in labels if q["id"] == i]
        for n, x in enumerate(d["f"]):
            m = sc.marked(x); a = J[i, n]
            X.append([logit(x["p"]), logit(a["FALSE"]), logit(a["CORRECT"]), x["type"] == "QURAN", (x["type"] == "QURAN") * logit(x["p"])])
            y.append(sum(any(q["s"] <= t <= q["e"] for q in qs) for t in m) >= 0.5 * len(m)); g.append(i); key.append((i, n))
    X, y = np.array(X, float), np.array(y)
    for name, cols in (("engine alone", [0, 3, 4]), ("engine + Laya", [0, 1, 2, 3, 4])):
        p = np.zeros(len(y))
        for a, b in GroupKFold(5).split(X, y, g):
            p[b] = LogisticRegression(max_iter=1000).fit(X[a][:, cols], y[a]).predict_proba(X[b][:, cols])[:, 1]
        P = dict(zip(key, p)); at = {(i, id(x)): P[i, n] for i, d in found.items() for n, x in enumerate(d["f"])}
        for k in "QH":
            out = []
            for want in (0.80, 0.85, 0.90):
                best = 0
                for bar in np.arange(0.02, 0.98, 0.02):
                    n = sc.score(labels, found, verdict=lambda i, x: at[i, id(x)] >= bar)[0]
                    if n[k, "real"] >= want * max(1, n[k, "shown"]): best = max(best, n[k, "found"] / n[k, "asked"])
                out.append(f"{best:.1%} at {want:.0%} real")
            print(lab.split("/")[-1], name, k, " | ".join(out))
