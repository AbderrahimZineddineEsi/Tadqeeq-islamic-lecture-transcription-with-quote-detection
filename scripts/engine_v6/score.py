"""Scores the findings of an engine (findings.ts) against labelled lectures.

    python scripts/engine_v6/score.py labels.json findings.jsonl [--accepted] [--show]

Found = a finding of the same kind that covers the quote (at least half of a short one, 3 words of a long one).
Real  = a finding on a labelled place. Quotes by meaning (f = m) and everyday formulas (t = K) are not asked for,
and a finding on one is not counted as wrong. Edges and references are measured on the found quotes.
"""
import argparse, collections, json


def overlap(a, b):
    return min(a["e"], b["e"]) - max(a["s"], b["s"]) + 1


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
            hits = [x for x in every if (x["type"] == "QURAN") == (k == "Q") and overlap(x, q) >= max(1, min(3, 0.5 * (q["e"] - q["s"] + 1)))]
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
            real = any(overlap(x, q) >= 1 for q in by[i])
            n[k, "shown"] += 1; n[k, "real"] += real
            if not real:
                wrong.append((i, x))
    return n, missed, wrong


def line(n):
    out = []
    for k, name in (("Q", "Quran"), ("H", "hadith")):
        a, s = max(1, n[k, "asked"]), max(1, n[k, "shown"])
        out.append(f"{name} found {n[k,'found']}/{n[k,'asked']} = {n[k,'found']/a:.1%} (quoted {n[k+'v','found']}/{n[k+'v','asked']}, woven {n[k+'w','found']}/{n[k+'w','asked']}), "
                   f"real {n[k,'real']}/{n[k,'shown']} = {n[k,'real']/s:.1%}, exact edges {n[k,'edges']/max(1,n[k,'found']):.0%}"
                   + (f", right verse {n[k,'ref']}/{n[k,'ref asked']}" if n[k, "ref asked"] else ""))
    return "\n  ".join(out)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("labels"); a.add_argument("findings"); a.add_argument("--accepted", action="store_true"); a.add_argument("--show")
    a = a.parse_args()
    n, missed, wrong = score(json.load(open(a.labels)), load(a.findings), a.accepted)
    print(" ", line(n))
    if a.show:
        W = {d["id"]: d["w"] for d in map(json.loads, open(a.show))}
        for i, q in missed:
            print("MISSED", i, q["t"] + q["f"], " ".join(W[i][q["s"]:q["e"] + 1])[:110], "|", q.get("note", "")[:40])
        for i, x in wrong:
            print("WRONG", i, x["type"][0], x["p"], x["ref"], "|", " ".join(W[i][x["s"]:x["e"] + 1])[:110])
