"""What a combined opinion (engine + Laya) does to the automatic findings and to the please-check list.
Cross-validated by lecture. Findings Laya was not asked about keep the engine's own opinion.
    python scripts/engine_v6/laya_list.py judged.jsonl labels.json=findings.jsonl ..."""
import json, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
import score as sc

J = {(d["id"], m): j["answers"]["verdict"]["probabilities"] for d in map(json.loads, open(sys.argv[1])) for j in d["judged"] for m in j["members"]}
lg = lambda p: float(np.log(np.clip(p, 1e-3, 1 - 1e-3) / (1 - np.clip(p, 1e-3, 1 - 1e-3))))
sets = [(json.load(open(a)), sc.load(b), a) for a, b in (x.split("=") for x in sys.argv[2:])]
X, y, g, key = [], [], [], []
for labels, found, _ in sets:
    for i, d in found.items():
        qs = [q for q in labels if q["id"] == i]
        for n, x in enumerate(d["f"]):
            if (i, n) not in J:
                continue
            m, a, q, e = sc.marked(x), J[i, n], float(x["type"] == "QURAN"), lg(x["p"])
            f, c, long = lg(a["FALSE"]), lg(a["CORRECT"]), min(len(m), 10) / 10
            X.append([e, q, e * q, long, f, c, f * long, c * long, f * q, c * q])
            y.append(sum(any(q["s"] <= t <= q["e"] for q in qs) for t in m) >= 0.5 * len(m)); g.append(i); key.append(id(x))
X, y = np.array(X), np.array(y)
print(len(y), "doubtful findings,", y.mean().round(2), "real")
for name, cols in (("engine alone", [0, 1, 2, 3]), ("engine + Laya", list(range(10)))):
    p = np.zeros(len(y))
    for a, b in GroupKFold(5).split(X, y, g):
        s = X[a][:, cols].std(0) + 1e-9
        p[b] = LogisticRegression(max_iter=2000, C=0.3).fit(X[a][:, cols] / s, y[a]).predict_proba(X[b][:, cols] / s)[:, 1]
    P = dict(zip(key, p)); of = lambda x: P.get(id(x), x["p"])
    for labels, found, title in sets:
        hours = sum(max((x["e"] for x in d["f"]), default=0) for d in found.values()) / 8000
        for hi, lo in ((0.5, 0.25), (0.45, 0.2), (0.4, 0.2), (0.35, 0.15), (0.3, 0.1)):
            n, l = (sc.score(labels, found, verdict=lambda i, x: of(x) >= bar)[0] for bar in (hi, lo))
            pct = lambda m, k, a, b: m[k, a] / max(1, m[k, b])
            print(f"{name:14} {title[-9:-5]} {hi}/{lo} verses {pct(n,'Q','found','asked'):.1%} ({pct(l,'Q','found','asked'):.1%}) real {pct(n,'Q','real','shown'):.0%} | hadiths {pct(n,'H','found','asked'):.1%} ({pct(l,'H','found','asked'):.1%}) real {pct(n,'H','real','shown'):.0%} | list {(l['Q','shown'] + l['H','shown'] - n['Q','shown'] - n['H','shown']) / hours:.0f} per hour")
