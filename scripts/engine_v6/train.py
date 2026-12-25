"""Trains the two stages of engine v7's decision and writes engine/models/v7/decision.json (engine v6 keeps its own file).

    python scripts/engine_v6/train.py first --out decision.json --save-oof oof.json --full labels.json[,labels2.json]=candidates.jsonl ...
    (findings.ts --oof oof.json --pool pool.jsonl : the findings that stay, measured by the engine itself)
    python scripts/engine_v6/train.py second --out decision.json --save-oof oof2.json --full labels.json[,labels2.json]=pool.jsonl ...

Labels: lectures in which EVERY quote is marked: [{id, s, e, t, f}], s..e are normalised words (inclusive),
t = Q Quran, H hadith, D dua, A athar, K formula (ignored); f = m by meaning (ignored), else a real quote.
--report NAME ... prints and scores only the label files whose name holds NAME; all files are trained on.
--part 0.5 uses half of the lectures for training, for the learning curve.
All tables and saved answers are cross-validated: no lecture is scored by a model that saw it, in either stage: the folds
are cut by the lecture's name, so both commands cut them the same way.
"""
import argparse, collections, hashlib, json, os
import numpy as np
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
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


def load(path):
    with open(path) as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def quotes_of(files):
    by = collections.defaultdict(list)
    for name in files.split(","):
        for q in json.load(open(name)):
            by[q["id"]].append(q)
    return by


def fold_of(lecture, folds, salt="v7"):
    """The same fold for a lecture in every command and whatever else is trained on."""
    return int(hashlib.md5(f"{salt}{lecture}".encode()).hexdigest(), 16) % folds


def keep_part(lecture, part):
    return part >= 1 or int(hashlib.md5(f"part{lecture}".encode()).hexdigest(), 16) % 1000 < 1000 * part


def read_first(pairs):
    X, y, group, where, names, source = [], [], [], [], None, []
    for pair in pairs:
        labels, cands = pair.split("=")
        by = quotes_of(labels)
        for d in load(cands):
            names = d["features"]
            X.append(np.array([c.pop("x") for c in d["c"]], np.float32).reshape(-1, len(names)))
            for c in d["c"]:
                y.append(label_full(c, by[d["id"]])); group.append(d["id"]); where.append(c); source.append(labels)
    return np.vstack(X).astype(float), np.array(y), np.array(group), where, names, np.array(source)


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
# «الحديث» before a verse, or «الآية» before a hadith, may speak against it
FREE = {"QURAN": {"hadithWord", "honorific", "sourceAfter"}, "HADITH": {"quranWord", "verseAfter"}}


def fit_one(X, y, w, names, quran, bags=2):
    # most candidates are plainly wrong: a fifth of those, counted five times, teaches the same
    easy = (y == 0) & (X[:, 0] < np.quantile(X[y == 0][:, 0], 0.7))
    keep = ~easy | (np.random.RandomState(0).rand(len(y)) < 0.2)
    X, y, w = X[keep], y[keep], np.where(easy, 5 * w, w)[keep]
    scale = StandardScaler().fit(X)
    free = FREE["QURAN" if quran else "HADITH"]
    direction = [0 if n in free else DIRECTION.get(n, 0) for n in names]
    trees = [HistGradientBoostingClassifier(max_depth=5, max_iter=120, learning_rate=0.08, min_samples_leaf=20, l2_regularization=3,
                                            max_features=0.5, monotonic_cst=direction, random_state=k).fit(X, y, sample_weight=w) for k in range(bags)]
    # verses: trees alone, held to DIRECTION; hadiths: the average with a straight line did a little better
    line = None if quran else LogisticRegression(C=0.3, max_iter=400).fit(scale.transform(X), y, sample_weight=w)
    return trees, scale, line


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


def fit_second(X, y, quran, trees=300):
    """One forest for verses and one for hadiths, on the findings themselves: about one row per mark, as the score counts."""
    return {k: ExtraTreesClassifier(trees, min_samples_leaf=max(3, (quran == k).sum() // 1500), max_features=0.3, n_jobs=3, random_state=0).fit(X[quran == k], y[quran == k])
            for k in (0, 1)}


def predict_second(model, X, quran):
    p = np.zeros(len(X))
    for k, forest in model.items():
        if (quran == k).any():
            p[quran == k] = forest.predict_proba(X[quran == k])[:, 1]
    return p


def stored_second(forest):
    """All trees in flat lists; read by DecisionModel.second()."""
    out = {"roots": [], "feature": [], "value": [], "left": [], "right": []}
    for one in forest.estimators_:
        t, base = one.tree_, len(out["feature"])
        real = t.value[:, 0, 1] / t.value[:, 0].sum(1)
        leaf = t.children_left < 0
        out["roots"].append(base)
        out["feature"] += np.where(leaf, -1, t.feature).tolist()
        out["value"] += [round(float(r), 4) if l else round(float(h), 6) for l, r, h in zip(leaf, real, t.threshold)]
        out["left"] += np.where(leaf, 0, t.children_left + base).tolist()
        out["right"] += np.where(leaf, 0, t.children_right + base).tolist()
    return out


def label_finding(marked, quotes):
    """As score.py counts: real when half of the marked words are a quote; left out when only formulas or retellings make the half."""
    words = {t for s, e in marked for t in range(s, e)}
    real, other = set(), set()
    for q in quotes:
        (other if q["t"] == "K" or q["f"] == "m" else real).update(range(q["s"], q["e"] + 1))
    if len(words & real) >= 0.5 * len(words):
        return 1
    return -1 if len(words & (real | other)) >= 0.5 * len(words) else 0


def read_second(pairs):
    X, y, group, quran, first, names, source = [], [], [], [], [], None, []
    for pair in pairs:
        labels, pool = pair.split("=")
        by = quotes_of(labels)
        for d in load(pool):
            names = d["features"]
            for f in d["f"]:
                X.append(f["x"]); y.append(label_finding(f["segments"], by[d["id"]])); group.append(d["id"])
                quran.append(int(f["kind"] == "QURAN")); first.append(f["p"]); source.append(labels)
    return np.array(X, float), np.array(y), np.array(group), np.array(quran), np.array(first), names, np.array(source)


def table(title, y, p, quran, w=None):
    """Share of the marks that are real, and of the real ones that stay, over the bars. For looking; score.py decides."""
    w = np.ones(len(y)) if w is None else w
    for k, name in ((1, "Q"), (0, "H")):
        m = (quran == k) & (y >= 0)
        total, cells = max(1e-9, w[m & (y == 1)].sum()), []
        for bar in (0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7):
            kept = m & (p >= bar)
            cells.append(f"{bar:.2f}: {w[kept & (y == 1)].sum() / total:.3f} P {w[kept & (y == 1)].sum() / max(1e-9, w[kept].sum()):.3f}")
        print(f"{title:28}{name}  " + "  ".join(cells))


def bars_of(text):
    return {k: dict(zip(("certain", "accept", "check"), map(float, v.split(",")))) for k, v in (x.split(":") for x in text.split(";"))}


def report(names, source, wanted):
    return [n for n in dict.fromkeys(source) if not wanted or any(w in n for w in wanted)]


def first(a):
    X, y, group, where, names, source = read_first(a.full)
    w, quran, use = quote_weights(where, group, y), X[:, names.index("isQuran")].astype(int), y >= 0
    print("candidates:", collections.Counter(y.tolist()), "in", len(set(group)), "lectures")
    fold = np.array([fold_of(i, a.folds) for i in group])
    part = np.array([keep_part(i, a.part) for i in group])
    model_of = lambda rows: fit(X[rows], y[rows], w[rows], quran[rows], names)
    p = np.zeros(len(y))
    for k in range(a.folds):
        test = fold == k
        if test.any():
            p[test] = predict(model_of(~test & use & part), X[test], quran[test])
    for n in report(names, source, a.report):
        table(os.path.basename(n), *(v[source == n] for v in (y, p, quran, w)))
    if a.save_oof:
        out = collections.defaultdict(list)
        for i, c, q in zip(group, where, p):
            out[i].append({"p": float(q), "s": c["s"], "e": c["e"], "id": c["id"]})
        json.dump(out, open(a.save_oof, "w"), ensure_ascii=False)
    if a.out:
        models = model_of(use & part)
        json.dump({"features": names, "bars": bars_of(a.bars), "models": {"HADITH": stored(models[0]), "QURAN": stored(models[1])}}, open(a.out, "w"), separators=(",", ":"))
        # the engine must compute the same numbers: a few rows with their probability, checked by v6.test.ts
        rows = np.random.RandomState(0).choice(len(X), 40, replace=False)
        check(a.out, "first", X[rows], quran[rows], predict(models, X[rows], quran[rows]))


def second(a):
    X, y, group, quran, p1, names, source = read_second(a.full)
    print("findings:", collections.Counter(zip(quran.tolist(), y.tolist())), "in", len(set(group)), "lectures")
    fold, use = np.array([fold_of(i, a.folds) for i in group]), (y >= 0) & np.array([keep_part(i, a.part) for i in group])
    p = np.zeros(len(y))
    for k in range(a.folds):
        test = fold == k
        if test.any():
            p[test] = predict_second(fit_second(X[~test & use], y[~test & use], quran[~test & use]), X[test], quran[test])
    for n in report(names, source, a.report):
        m = source == n
        table(os.path.basename(n) + " first", y[m], p1[m], quran[m]); table(os.path.basename(n) + " second", y[m], p[m], quran[m])
    if a.save_oof:
        out = collections.defaultdict(list)
        for i, q in zip(group, p):
            out[i].append(round(float(q), 5))
        json.dump(out, open(a.save_oof, "w"))
    if a.out:
        model, whole = fit_second(X[use], y[use], quran[use]), json.load(open(a.out))
        whole["second"] = {"features": names, "pool": {"QURAN": 0.03, "HADITH": 0.05}, "bars": bars_of(a.bars2),
                           "models": {"HADITH": stored_second(model[0]), "QURAN": stored_second(model[1])}}
        json.dump(whole, open(a.out, "w"), separators=(",", ":"))
        rows = np.random.RandomState(0).choice(len(X), 40, replace=False)
        check(a.out, "second", X[rows], quran[rows], predict_second(model, X[rows], quran[rows]))


def check(out, stage, X, quran, p):
    name = out.replace(".json", ".check.json")
    old = json.load(open(name)) if stage == "second" and os.path.exists(name) else {}
    old = old if isinstance(old, dict) else {}
    old[stage] = [{"x": x.tolist(), "quran": int(k), "p": float(q)} for x, k, q in zip(X, quran, p)]
    json.dump(old, open(name, "w"), separators=(",", ":"))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("stage", choices=("first", "second")); a.add_argument("--full", nargs="+", required=True); a.add_argument("--out"); a.add_argument("--save-oof")
    a.add_argument("--report", nargs="*"); a.add_argument("--part", type=float, default=1); a.add_argument("--folds", type=int, default=5)
    a.add_argument("--bars", default="QURAN:0.5,0.4,0.12;HADITH:0.7,0.5,0.25"); a.add_argument("--bars2", default="QURAN:0.7,0.35,0.15;HADITH:0.75,0.4,0.2")
    a = a.parse_args()
    {"first": first, "second": second}[a.stage](a)


if __name__ == "__main__":
    main()
