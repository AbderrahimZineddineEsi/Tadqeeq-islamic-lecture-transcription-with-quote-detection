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
    return hold(np.array(X, float), names), np.array(y), np.array(group), where, names


def quote_weights(where, group, y):
    """Every quote, and every wrong place, counts about once however many texts share its words."""
    w, by = np.ones(len(y)), collections.defaultdict(list)
    for n, (c, g) in enumerate(zip(where, group)):
        by[g, y[n], kind(c)].append(n)
    for ns in by.values():
        cover = collections.Counter(t for n in ns for t in range(where[n]["s"], where[n]["e"] + 1))
        for n in ns:
            c = where[n]
            w[n] = np.mean([1 / cover[t] for t in range(c["s"], c["e"] + 1)])
    return w


# more of these is never evidence against a quote (1), or never evidence for one (-1)
DIRECTION = dict(raw=1, runCost=1, exactCost=1, rawPerWord=1, matched=1, exact=1, run=1, content=1, fuzzyShare=-1, gaps=-1, mismatches=-1, density=1,
                 coverage=1, rawPerToken=1, runShare=1, exactShare=1, whole=1, verseShare=1, pairShare=1, cue=1, hadithWord=1, honorific=1, said=1,
                 quranWord=1, cueNear=1, verseAfter=1, sourceAfter=1, elsewhere=1, chain=1, v5Pass=1, v5Score=1, v5Ratio=1, v5SameUnit=1,
                 v5Coverage=1, v5Run=1, v5Content=1)


def fit_one(X, y, w, names, quran, bags=2):
    # most candidates are plainly wrong: a fifth of those, counted five times, teaches the same
    easy = (y == 0) & (X[:, 0] < np.quantile(X[y == 0][:, 0], 0.7))
    keep = ~easy | (np.random.RandomState(0).rand(len(y)) < 0.2)
    X, y, w = X[keep], y[keep], np.where(easy, 5 * w, w)[keep]
    scale = StandardScaler().fit(X)
    direction = [DIRECTION.get(n, 0) for n in names]
    trees = [HistGradientBoostingClassifier(max_depth=5, max_iter=120, learning_rate=0.08, min_samples_leaf=20, l2_regularization=3,
                                            max_features=0.5, monotonic_cst=direction, random_state=k).fit(X, y, sample_weight=w) for k in range(bags)]
    # verses: trees alone, held to DIRECTION; hadiths: the average with a straight line did a little better
    line = None if quran else LogisticRegression(C=0.3, max_iter=400).fit(scale.transform(X), y, sample_weight=w)
    return trees, scale, line


def hold(X, names):
    """A hadith piece of three words or less is not trusted because its hadith is quoted nearby: that was half chance."""
    X = X.copy()
    X[(X[:, names.index("matched")] <= 3) & (X[:, names.index("isQuran")] == 0), names.index("elsewhere")] = 0
    return X


def fit(X, y, w, quran, names):
    """One model for verses and one for hadiths."""
    return {k: fit_one(X[quran == k], y[quran == k], w[quran == k], names, k == 1) for k in (0, 1)}


def predict(model, X, quran):
    p = np.zeros(len(X))
    for k, (trees, scale, line) in model.items():
        x = X[quran == k]
        if len(x):
            raw = np.mean([t.decision_function(x) for t in trees], 0)
            p[quran == k] = 1 / (1 + np.exp(-raw))
            if line is not None:
                p[quran == k] = (p[quran == k] + line.predict_proba(scale.transform(x))[:, 1]) / 2
    return p


def stored(model):
    trees, scale, line = model
    out = []
    for t in trees:
        for (one,) in t._predictors:
            out.append([[round(float(n["value"]) / len(trees), 6)] if n["is_leaf"] else [int(n["feature_idx"]), float(n["num_threshold"]), int(n["left"]), int(n["right"])] for n in one.nodes])
    return {"trees": {"base": float(np.mean([t._baseline_prediction.ravel()[0] for t in trees])), "trees": out},
            "linear": None if line is None else {"mean": scale.mean_.tolist(), "scale": scale.scale_.tolist(), "weights": line.coef_[0].tolist(), "bias": float(line.intercept_[0])}}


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
    a.add_argument("--save-oof"); a.add_argument("--bars", default="QURAN:0.5,0.2,0.08;HADITH:0.7,0.3,0.2"); a.add_argument("--folds", type=int, default=5)
    a = a.parse_args()
    X, y, group, where, names = read_pairs(a.full, True)
    V, vy, vgroup, vwhere, _ = read_pairs(a.verdicts, False) if a.verdicts else (np.zeros((0, X.shape[1])), np.zeros(0, int), [], [], None)
    w, vw = quote_weights(where, group, y), quote_weights(vwhere, vgroup, vy)
    isq = names.index("isQuran")
    quran, vquran = X[:, isq].astype(int), V[:, isq].astype(int)
    use = y >= 0
    print("fully labelled:", collections.Counter(y.tolist()), " judged:", collections.Counter(vy.tolist()))

    def model_of(rows):
        return fit(np.vstack([X[rows], V]), np.r_[y[rows], vy], np.r_[w[rows], vw], np.r_[quran[rows], vquran], names)

    p = np.zeros(len(y))
    for tr, te in GroupKFold(a.folds, shuffle=True, random_state=1).split(X, y, group):
        p[te] = predict(model_of(tr[use[tr]]), X[te], quran[te])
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
        models = model_of(np.flatnonzero(use))
        bars = {k: dict(zip(("certain", "accept", "check"), map(float, v.split(",")))) for k, v in (x.split(":") for x in a.bars.split(";"))}
        json.dump({"features": names, "bars": bars, "models": {"HADITH": stored(models[0]), "QURAN": stored(models[1])}}, open(a.out, "w"), separators=(",", ":"))
        # the engine must compute the same numbers: a few rows with their probability, checked by v6.test.ts
        rows = np.random.RandomState(0).choice(len(X), 40, replace=False)
        json.dump([{"x": X[n].tolist(), "quran": int(quran[n]), "p": float(q)} for n, q in zip(rows, predict(models, X[rows], quran[rows]))],
                  open(a.out.replace(".json", ".check.json"), "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
