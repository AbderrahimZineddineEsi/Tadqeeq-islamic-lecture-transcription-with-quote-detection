"""Scores the findings of an engine (findings.ts) against labelled lectures.

    python scripts/engine_v6/score.py labels.json findings.jsonl [--accepted] [--show]

Found = findings of the same kind mark at least half of the words of the quote.
Real  = at least half of the words that the finding marks are inside labelled quotes; touching one is not enough.
Extra = marked words outside every label, as a share of all marked words of real findings (overrun). Quotes by meaning (f = m) and everyday formulas (t = K) are not asked for,
and a finding on one is not counted as wrong. Edges and references are measured on the found quotes.
"""
import argparse, collections, json


def overlap(a, b):
    return min(a["e"], b["e"]) - max(a["s"], b["s"]) + 1


def marked(x):
    """The words that a finding marks: its segments, without the explanations between them."""
    return {t for s, e in (x.get("segments") or [[x["s"], x["e"] + 1]]) for t in range(s, e)}


def load(path):
    return {d["id"]: d for d in map(json.loads, open(path))}


def score(labels, found, accepted=False, verdict=None):
    by = collections.defaultdict(list)
    for q in labels:
        by[q["id"]].append(q)
    n, missed, wrong = collections.Counter(), [], []
    for i, d in found.items():
        fs = [x for x in d["f"] if not (accepted and x["check"])]
        if verdict:
            fs = [x for x in fs if verdict(i, x)]
        every = fs + [q for x in fs for q in x["inside"]]
        for q in by[i]:
            if q["t"] == "K" or q["f"] == "m":
                continue
            k = "Q" if q["t"] == "Q" else "H"
            words = set(range(q["s"], q["e"] + 1))
            hits = [x for x in every if (x["type"] == "QURAN") == (k == "Q") and marked(x) & words]
            if len(words & set().union(*map(marked, hits))) < 0.5 * len(words):
                hits = []
            for key in (k, k + ("w" if q["f"] == "w" else "v")):
                n[key, "asked"] += 1; n[key, "found"] += bool(hits)
            if not hits:
                missed.append((i, q)); continue
            best = max(hits, key=lambda x: overlap(x, q))
            n[k, "edges"] += abs(best["s"] - q["s"]) <= 1 and abs(best["e"] - q["e"]) <= 1
            if k == "Q" and ":" in q.get("note", ""):
                n[k, "ref asked"] += 1
                n[k, "ref"] += any(q["note"].split()[0] in [x["id"], *x.get("refs", [])] for x in hits)
        for x in fs:
            k = "Q" if x["type"] == "QURAN" else "H"
            m = marked(x)
            inside = sum(any(q["s"] <= t <= q["e"] for q in by[i]) for t in m)
            real = inside >= 0.5 * len(m)
            n[k, "shown"] += 1; n[k, "real"] += real
            if real:
                n[k, "marked"] += len(m); n[k, "extra"] += len(m) - inside
            if not real:
                wrong.append((i, x))
    return n, missed, wrong


def line(n):
    out = []
    for k, name in (("Q", "Quran"), ("H", "hadith")):
        a, s = max(1, n[k, "asked"]), max(1, n[k, "shown"])
        out.append(f"{name} found {n[k,'found']}/{n[k,'asked']} = {n[k,'found']/a:.1%} (quoted {n[k+'v','found']}/{n[k+'v','asked']}, woven {n[k+'w','found']}/{n[k+'w','asked']}), "
                   f"real {n[k,'real']}/{n[k,'shown']} = {n[k,'real']/s:.1%}, exact edges {n[k,'edges']/max(1,n[k,'found']):.0%}, extra words {n[k,'extra']/max(1,n[k,'marked']):.0%}"
                   + (f", right verse {n[k,'ref']}/{n[k,'ref asked']}" if n[k, "ref asked"] else ""))
    return "\n  ".join(out)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("labels"); a.add_argument("findings"); a.add_argument("--accepted", action="store_true"); a.add_argument("--show")
    a = a.parse_args()
    n, missed, wrong = score([q for f in a.labels.split(",") for q in json.load(open(f))], load(a.findings), a.accepted)
    print(" ", line(n))
    if a.show:
        W = {d["id"]: d["w"] for d in map(json.loads, open(a.show))}
        for i, q in missed:
            print("MISSED", i, q["t"] + q["f"], " ".join(W[i][q["s"]:q["e"] + 1])[:110], "|", q.get("note", "")[:40])
        for i, x in wrong:
            print("WRONG", i, x["type"][0], x["p"], x["ref"], "|", " ".join(W[i][x["s"]:x["e"] + 1])[:110])
