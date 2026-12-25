"""Builds Laya's fourth data set: engine findings with soft answers made from several independent judgements.

    python scripts/laya_v4/build.py --out DIR --findings P.jsonl --cards A_sonnet.jsonl A_helium.jsonl --reads R.jsonl[:map] ... \
        --old laya_v3/v3_mixed --keep-out ids.txt

A finding's answer is the mean of: each labeller that judged it beside the book's text (weight 1), and each labeller
that read the whole lecture without seeing the engine (weight 1/2). The owner's own labels from the earlier set stay
as they are. Lectures of the earlier test set and of the final test never enter training.
"""
import argparse, collections, json, os, random

V = ["CORRECT", "FALSE", "NOT_SURE"]
CARD = {"QUOTE": (0.97, 0.02, 0.01), "OTHER_TEXT": (0.10, 0.45, 0.45), "MEANING": (0.10, 0.40, 0.50), "FORMULA": (0.03, 0.89, 0.08),
        "ORDINARY": (0.01, 0.97, 0.02), "UNSURE": (0.33, 0.33, 0.34)}
READ = {True: (0.93, 0.04, 0.03), False: (0.08, 0.87, 0.05)}
KINDS = {"QURAN": {"QURAN"}, "HADITH": {"HADITH", "DHIKR", "SAYING"}, "ADHKAR": {"HADITH", "DHIKR", "SAYING", "FORMULA"}}
read = lambda f: [json.loads(l) for l in open(f, encoding="utf-8")] if os.path.exists(f) else []


def quotes_by_text(spec):
    """Whole-lecture marks per text id; short texts that travelled together are taken apart again with the .map file."""
    f, _, where = spec.partition(":")
    marks, seen, home = collections.defaultdict(list), set(), {}
    for i, (p, at) in (json.load(open(where)) if where else {}).items():
        home.setdefault(p, []).append((at, i))
    for v in home.values():
        v.sort()
    for d in read(f):
        ids = [i for _, i in home.get(d["id"], [])] or [d["id"]]
        seen.update(ids)
        for q in d["quotes"]:
            i, s, e = d["id"], q["s"], q["e"]
            if d["id"] in home:
                at, i = max((x for x in home[d["id"]] if x[0] <= s), key=lambda x: x[0]); s, e = s - at, e - at
            marks[i].append({**q, "s": s, "e": e})
    return marks, seen


def words_of(f):
    return [t for a, b in f["segments"] for t in range(a, b)] or list(range(f["s"], f["e"] + 1))


def mean(votes):
    w = sum(x for x, _ in votes)
    return [sum(x * p[k] for x, p in votes) / w for k in range(3)]


def main():
    p = argparse.ArgumentParser(); p.add_argument("--out", required=True); p.add_argument("--findings", nargs="+", required=True)
    p.add_argument("--cards", nargs="+", default=[]); p.add_argument("--reads", nargs="+", default=[]); p.add_argument("--old", required=True)
    p.add_argument("--keep-out"); p.add_argument("--val", type=float, default=0.08)
    a = p.parse_args(); os.makedirs(a.out, exist_ok=True)
    cards = [{(d["lecture"], int(m)): x["verdict"] for d in read(f) for m, x in d["answers"].items()} for f in a.cards]
    reads = [quotes_by_text(f) for f in a.reads]
    old = {s: read(f"{a.old}/{s}.jsonl") for s in ("train", "val", "test")}
    name = lambda i: i if i.startswith(("yt_", "binbaz")) else "yt_" + i
    out_of_training = {name(r["meta"]["doc_id"]) for r in old["test"]} | ({name(l.strip()) for l in open(a.keep_out)} if a.keep_out else set())
    rows, count = [], collections.Counter()
    for f in a.findings:
        for d in read(f):
            if name(d["id"]) in out_of_training:
                count["lecture kept out"] += 1; continue
            for n, e in enumerate(d["envelopes"]):
                target = []
                for m in e["members"]:
                    x = d["f"][m]; w = words_of(x)
                    votes = [(1.0, CARD[c[d["id"], m]]) for c in cards if (d["id"], m) in c]
                    for marks, seen in reads:
                        if d["id"] in seen:
                            hit = sum(any(q["s"] <= t <= q["e"] and q["form"] != "MEANING" and q["kind"] in KINDS[x["type"]] for q in marks[d["id"]]) for t in w)
                            votes.append((0.5, READ[hit >= 0.5 * len(w)]))
                    if sum(v for v, _ in votes) >= 1:
                        target.append(mean(votes))
                if len(target) < len(e["members"]):
                    count["not judged yet"] += 1; continue
                best = {max(range(3), key=t.__getitem__) for t in target}
                if len(best) > 1:
                    count["passage with different answers"] += 1; continue
                t = [sum(x[k] for x in target) / len(target) for k in range(3)]
                x = d["f"][e["members"][0]]
                rows.append({"id": f"{d['id']}|{n}", "state": e["state"], "questions": {"verdict": e["questions"]["verdict"]},
                             "gold": {"verdict": {"probabilities": dict(zip(V, (round(v, 4) for v in t)))}},
                             "meta": {"doc_id": d["id"], "source": "v4", "verdict": V[max(range(3), key=t.__getitem__)], "source_type": x["type"],
                                      "span_words": len(words_of(x)), "engine_p": x["p"], "members": len(e["members"]), "sure": round(max(t), 3)}})
    docs = sorted({r["meta"]["doc_id"] for r in rows}); random.Random(20261225).shuffle(docs)
    val, n = set(), 0
    size = collections.Counter(r["meta"]["doc_id"] for r in rows)
    for i in docs:   # whole texts, until the wanted share of rows
        if n < a.val * len(rows):
            val.add(i); n += size[i]
    slim = lambda r: {**r, "questions": {"verdict": r["questions"]["verdict"]}, "gold": {"verdict": r["gold"]["verdict"]}}
    keep = lambda r: name(r["meta"]["doc_id"]) not in out_of_training
    parts = {"train": [slim(r) for r in old["train"] if keep(r)] + [r for r in rows if r["meta"]["doc_id"] not in val],
             "val": [slim(r) for r in old["val"] if keep(r)] + [r for r in rows if r["meta"]["doc_id"] in val], "test_old": [slim(r) for r in old["test"]]}
    for s, rs in parts.items():
        with open(f"{a.out}/{s}.jsonl", "w", encoding="utf-8") as f:
            f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in rs)
        c = collections.Counter(r["meta"]["verdict"] for r in rs); short = sum(r["meta"]["span_words"] <= 6 for r in rs)
        print(s, len(rs), dict(c), "six words or less:", short, "texts:", len({r["meta"]["doc_id"] for r in rs}))
    print(dict(count))


if __name__ == "__main__":
    main()
