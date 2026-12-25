"""The final test: engines and Laya on lectures nobody trained or tuned on. Run once (final_test.sh); fixed before any result was seen.

    python scripts/engine_v6/final_test.py labels.json DIR LAYA_NAME

DIR has v5_old.jsonl, v5.jsonl, v6.jsonl, v7.jsonl, v7l.jsonl (findings.ts) and laya.json (predict.py on v7l's passages).
"sure" = shown without "please check"; "with check" = everything on the list. The ranges are 90% bootstrap over the lectures.
The rule for the default: v7 (with Laya when installed) unless it finds over 3 points fewer verses or hadiths than v5 or v6
at a share of real ones that is not better, both counted with the check list."""
import json, sys
import numpy as np
import score as sc
sys.path.insert(0, "server")
from wahy.features.verification import joint

labels, D, name = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
runs = {}
for f, title in (("v5_old", "v5, old books (the app before)"), ("v5", "v5, merged books"), ("v6", "v6"), ("v7", "v7")):
    found = sc.load(f"{D}/{f}.jsonl")
    runs[f"{title} | sure"] = (found, lambda i, x: not x["check"])
    runs[f"{title} | with check"] = (found, lambda i, x: True)
loose, laya = sc.load(f"{D}/v7l.jsonl"), {}
for key, p in next(iter(json.load(open(f"{D}/laya.json")).values())).items():
    i, n = key.rsplit("|", 1)
    for m in loose[i]["envelopes"][int(n)]["members"]:
        laya[i, m] = dict(zip(("CORRECT", "FALSE", "NOT_SURE"), p))
said = {}
for i, d in loose.items():
    for n, x in enumerate(d["f"]):
        j = joint.judge({"probability": x["p"], "sourceType": x["type"], "segments": x["segments"]}, engine="v7:loose", model=name, probabilities=laya[i, n])
        # the engine was sure of it: it stays on the list; both doubt it: it is left out (verification/service.py)
        said[id(x)] = "sure" if j.verdict == "CORRECT" else "check" if j.verdict == "NOT_SURE" or not x["check"] else "out"
runs["v7 + Laya | sure"] = (loose, lambda i, x: said[id(x)] == "sure")
runs["v7 + Laya | with check"] = (loose, lambda i, x: said[id(x)] != "out")

ids = sorted(loose)
of = lambda n, k: (n[k, "found"], n[k, "asked"], n[k, "real"], n[k, "shown"])
pick = np.random.default_rng(1).integers(0, len(ids), (4000, len(ids)))
for title, (found, shown) in runs.items():
    parts = [sc.score([q for q in labels if q["id"] == i], {i: found[i]}, verdict=shown)[0] for i in ids]
    print(f"\n== {title}\n  {sc.line(sc.score(labels, found, verdict=shown)[0])}")
    for k in "QH":
        t = np.array([of(n, k) for n in parts])[pick].sum(1)
        a, b = (np.percentile(t[:, c] / np.maximum(1, t[:, c + 1]), [5, 95]) for c in (0, 2))
        print(f"  {k}: found {a[0]:.0%} to {a[1]:.0%}, real {b[0]:.0%} to {b[1]:.0%}")
