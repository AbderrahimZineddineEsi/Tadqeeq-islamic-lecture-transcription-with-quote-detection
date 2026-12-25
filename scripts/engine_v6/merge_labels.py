"""Merges independent markings of the same texts into one label file for score.py and train.py.

    python scripts/engine_v6/merge_labels.py --out gt_new.json --reads R_sonnet.jsonl[:map] R_opus.jsonl[:map] [--mine gt.json ...] [--ids L.jsonl] [--decided D.json] [--doubt out.jsonl]

A quote is taken when at least two markings agree on its place (half of the shorter one) and its family (Quran, or
hadith / dhikr / saying). With one single marking (--single) every mark is taken. What only one marked is "in doubt": it is
written to --doubt and counted as neither right nor wrong (f = "m") until --decided says yes or no. Sayings of scholars and
plain adhkar that only the readers marked get f = "m" too: they are not in the engine's books.
"""
import argparse, collections, json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../laya_v4"))
from build import quotes_by_text

T = {"QURAN": "Q", "HADITH": "H", "DHIKR": "D", "SAYING": "A", "FORMULA": "K"}
FAMILY = {"Q": "Q", "H": "H", "D": "H", "A": "H", "K": "K"}


def merge(marks, voters):
    """marks: [{s, e, t, f, by}] of one text -> [{s, e, t, f, by: [..]}]"""
    out = []
    for m in sorted(marks, key=lambda m: (m["s"], -m["e"])):
        for c in out:
            o = min(c["e"], m["e"]) - max(c["s"], m["s"]) + 1
            if FAMILY[c["t"]] == FAMILY[m["t"]] and o >= .5 * min(c["e"] - c["s"] + 1, m["e"] - m["s"] + 1):
                c["all"].append(m); break
        else:
            out.append({"all": [m], "s": m["s"], "e": m["e"], "t": m["t"]})
    done = []
    for c in out:
        best = {}
        for m in c["all"]:                       # a voter that cut one quote into pieces: the pieces together
            b = best.setdefault(m["by"], dict(m)); b["s"] = min(b["s"], m["s"]); b["e"] = max(b["e"], m["e"])
        v = list(best.values()); mid = lambda k: sorted(x[k] for x in v)[(len(v) - (k == "s")) // 2 if len(v) % 2 == 0 else len(v) // 2]
        meaning = sum(x["f"] == "m" for x in v) * 2 > len(v)
        done.append({"s": mid("s"), "e": mid("e"), "t": collections.Counter(x["t"] for x in v).most_common(1)[0][0], "f": "m" if meaning else "v",
                     "by": sorted(best), "note": next((x["note"] for x in v if x["note"]), "")})
    return done


def main():
    p = argparse.ArgumentParser(); p.add_argument("--out", required=True); p.add_argument("--reads", nargs="+", required=True); p.add_argument("--mine", nargs="*", default=[])
    p.add_argument("--ids"); p.add_argument("--decided"); p.add_argument("--doubt"); p.add_argument("--single", action="store_true"); a = p.parse_args()
    marks, seen = collections.defaultdict(list), []
    for k, f in enumerate(a.reads):
        got, ids = quotes_by_text(f); seen.append(ids)
        for i, qs in got.items():
            marks[i] += [{"s": q["s"], "e": q["e"], "t": T[q["kind"]], "f": "m" if q["form"] == "MEANING" else "v", "note": q.get("source", ""), "by": f"read{k + 1}"} for q in qs]
    for f in a.mine:
        for q in json.load(open(f)):
            marks[q["id"]].append({**{x: q[x] for x in "setf"}, "note": q.get("note", ""), "by": "mine"})
    texts = {d["id"]: d["r"] for d in map(json.loads, open(a.ids))} if a.ids else None
    ids = set.intersection(*seen) & (set(texts) if texts else set.union(*seen))
    said = {(d["id"], d["s"], d["e"]): d["real"] for d in json.load(open(a.decided))} if a.decided else {}
    need, out, doubt, count = 1 if a.single else 2, [], [], collections.Counter()
    for i in sorted(ids):
        for q in merge(marks[i], None):
            if len(q["by"]) < need and q["t"] != "K" and q["f"] == "v":
                real = said.get((i, q["s"], q["e"]))
                if real is False:
                    count["dropped"] += 1; continue
                if real is None:
                    q["f"] = "m"; doubt.append({"id": i, **q, "text": " ".join(texts[i][q["s"]:q["e"] + 1]) if texts else "", "before": " ".join(texts[i][max(0, q["s"] - 14):q["s"]]) if texts else "",
                                                "after": " ".join(texts[i][q["e"] + 1:q["e"] + 11]) if texts else ""})
            if q["t"] in "AD" and "mine" not in q["by"]:    # sayings of scholars and plain adhkar: real, but not in the engine's books
                q["f"] = "m"
            count[q["t"], q["f"], len(q["by"])] += 1; out.append({"id": i, **q})
    json.dump(out, open(a.out, "w"), ensure_ascii=False)
    if a.doubt:
        open(a.doubt, "w").write("".join(json.dumps(d, ensure_ascii=False) + "\n" for d in doubt))
    print(len(ids), "texts", len(out), "marks;", len(doubt), "in doubt;", dict(sorted(count.items(), key=str)))


if __name__ == "__main__":
    main()
