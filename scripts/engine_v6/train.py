"""Trains the decision step of engine v6 and writes engine/models/v6/decision.json.

    python scripts/engine_v6/train.py --out engine/models/v6/decision.json \
        --full labels.json=candidates.jsonl ... --verdicts sonnet.json=candidates.jsonl ... [--save-oof oof.json]

--full      lectures in which every quote is labelled: [{id, s, e, t, f}], s..e are normalised words (inclusive),
            t = Q Quran, H hadith, D dua, A athar, K formula (ignored); f = m by meaning (ignored), else a real quote
--verdicts  lectures where only some findings were judged: {"lecture|start-end|unit": {"answer": {"verdict": ...}}};
            candidates nobody judged are left out
Candidates come from candidates.ts. The table printed at the end is cross-validated: no lecture is scored by a model
that saw it.
"""
import argparse, collections, json
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.preprocessing import StandardScaler


def overlap(a, b):
    return min(a["e"], b["e"]) - max(a["s"], b["s"]) + 1


def kind(c):
    return "Q" if c["type"] == "QURAN" else "H"


def label_full(c, quotes):
    """1 real, 0 not, -1 leave out."""
    n, touched = c["e"] - c["s"] + 1, False
    for q in quotes:
        o = overlap(c, q)
        if o <= 0:
            continue
        if q["t"] == "K" or q["f"] == "m":
            touched = True
            continue
        if ("Q" if q["t"] == "Q" else "H") != kind(c):
            continue
        m = q["e"] - q["s"] + 1
        if o >= 0.5 * n and (o >= 0.4 * m or o >= 4):
            return 1
        touched = True
    return -1 if touched else 0


def label_verdicts(c, judged):
    n, best = c["e"] - c["s"] + 1, -1
    for g in judged:
        o = overlap(c, g)
        if g["q"] == (kind(c) == "Q") and o >= 2 and o >= 0.5 * min(n, g["e"] - g["s"] + 1):
            best = max(best, g["ok"])
    return best


def load(path):
    return [json.loads(l) for l in open(path)]


def read_pairs(pairs, full):
    X, y, group, where, names = [], [], [], [], None
    for pair in pairs:
        labels, cands = pair.split("=")
        raw, by = json.load(open(labels)), collections.defaultdict(list)
        if full:
            for q in raw:
                by[q["id"]].append(q)
        else:
            for key, v in raw.items():
                i, span, unit = key.split("|")
                s, e = map(int, span.split("-"))
                by[i].append({"s": s, "e": e, "q": unit[0].isdigit(), "ok": int(v["answer"]["verdict"] != "FALSE")})
        for d in load(cands):
            names = d["features"]
            for c in d["c"]:
                lab = label_full(c, by[d["id"]]) if full else label_verdicts(c, by[d["id"]])
                if not full and lab < 0:
                    continue
                X.append(c["x"]); y.append(lab); group.append(d["id"]); where.append(c)
    return np.array(X, float), np.array(y), np.array(group), where, names


def boosted():
    return HistGradientBoostingClassifier(max_depth=5, max_iter=300, learning_rate=0.05, min_samples_leaf=20, l2_regularization=3, random_state=0)


def fit(X, y, w):
    scale = StandardScaler().fit(X)
    return boosted().fit(X, y, sample_weight=w), scale, LogisticRegression(C=0.3, max_iter=3000).fit(scale.transform(X), y, sample_weight=w)


def predict(model, X):
    trees, scale, line = model
    return (trees.predict_proba(X)[:, 1] + line.predict_proba(scale.transform(X))[:, 1]) / 2


def places(cands, bar):
    """The findings a bar leaves: overlapping candidates of one kind are one finding."""
    out = []
    for c in sorted((c for c in cands if c["p"] >= bar), key=lambda c: -c["x"][0]):
        if not any(kind(c) == kind(o) and overlap(c, o) > 0.3 * min(c["e"] - c["s"] + 1, o["e"] - o["s"] + 1) for o in out):
            out.append(c)
    return out


def table(title, docs, quotes, k, bars):
    rows = []
    for bar in bars:
        found = total = real = shown = 0
        for i, cands in docs.items():
            got = [c for c in places(cands, bar) if kind(c) == k]
            mine = [q for q in quotes[i] if ("Q" if q["t"] == "Q" else "H") == k and q["t"] != "K" and q["f"] != "m"]
            total += len(mine); shown += len(got)
            for q in mine:
                found += any(overlap(c, q) >= max(1, min(3, 0.5 * (q["e"] - q["s"] + 1))) for c in got)
            real += sum(any(overlap(c, q) >= 1 for q in quotes[i]) for c in got)
        rows.append(f"{bar:.2f}: {found}/{total}={found/max(1,total):.3f} P {real/max(1,shown):.3f}")
    print(f"{title:16}{k}  " + "  ".join(rows))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--out"); a.add_argument("--full", nargs="+", default=[]); a.add_argument("--verdicts", nargs="*", default=[])
    a.add_argument("--save-oof"); a.add_argument("--bars", default="QURAN:0.85,0.5,0.1;HADITH:0.85,0.5,0.1"); a.add_argument("--folds", type=int, default=5)
    a.add_argument("--drop", nargs="*", default=[]); a.add_argument("--verdict-weight", type=float, default=1)
    a = a.parse_args()
    X, y, group, where, names = read_pairs(a.full, True)
    V, vy, _, _, _ = read_pairs(a.verdicts, False) if a.verdicts else (np.zeros((0, X.shape[1])), np.zeros(0, int), None, None, None)
    for n in a.drop:
        X[:, names.index(n)] = 0; V[:, names.index(n)] = 0
    use = y >= 0
    print("fully labelled:", collections.Counter(y.tolist()), " judged:", collections.Counter(vy.tolist()))
    p = np.zeros(len(y))
    for tr, te in GroupKFold(a.folds, shuffle=True, random_state=1).split(X, y, group):
        tr = tr[use[tr]]
        p[te] = predict(fit(np.vstack([X[tr], V]), np.r_[y[tr], vy], np.r_[np.ones(len(tr)), np.full(len(V), a.verdict_weight)]), X[te])
    for c, q in zip(where, p):
        c["p"] = float(q)
    bars = (0.03, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6)
    for pair in a.full:
        labels, cands = pair.split("=")
        quotes = collections.defaultdict(list)
        for q in json.load(open(labels)):
            quotes[q["id"]].append(q)
        ids = {d["id"] for d in load(cands)}
        if len(a.full) > 1 and labels:   # the same candidate file may serve two label files
            ids &= set(quotes) | (ids if "dev" in labels else set())
        docs = collections.defaultdict(list)
        for c, i in zip(where, group):
            if i in ids:
                docs[i].append(c)
        for k in "QH":
            table(labels.split("/")[-1][:15], docs, quotes, k, bars)
    if a.save_oof:
        out = collections.defaultdict(list)
        for i, c in zip(group, where):
            out[i].append({n: c[n] for n in ("s", "e", "type", "id", "ref", "p", "x")})
        json.dump(out, open(a.save_oof, "w"), ensure_ascii=False)
    if a.out:
        trees, scale, line = fit(np.vstack([X[use], V]), np.r_[y[use], vy], np.r_[np.ones(use.sum()), np.full(len(V), a.verdict_weight)])
        stored = []
        for (t,) in trees._predictors:
            stored.append([[round(float(n["value"]), 6)] if n["is_leaf"] else [int(n["feature_idx"]), float(n["num_threshold"]), int(n["left"]), int(n["right"])] for n in t.nodes])
        b = {k: dict(zip(("certain", "accept", "check"), map(float, v.split(",")))) for k, v in (x.split(":") for x in a.bars.split(";"))}
        json.dump({"features": names, "bars": b, "trees": {"base": float(trees._baseline_prediction.ravel()[0]), "trees": stored},
                   "linear": {"mean": scale.mean_.tolist(), "scale": scale.scale_.tolist(), "weights": line.coef_[0].tolist(), "bias": float(line.intercept_[0])}},
                  open(a.out, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
