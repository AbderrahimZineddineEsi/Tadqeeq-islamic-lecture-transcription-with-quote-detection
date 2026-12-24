"""What Laya does with the engine's findings: which real quotes she would lose and which wrong ones she removes.

    python scripts/engine_v6/laya_eval.py labels.json findings.jsonl judged.jsonl

`judged` comes from laya_judge.py. For each rule the score is that of score.py after the rule is applied.
"""
import json, sys
import score as sc

labels, found, judged = json.load(open(sys.argv[1])), sc.load(sys.argv[2]), {}
for l in open(sys.argv[3]):
    d = json.loads(l)
    for j in d["judged"]:
        a = j["answers"].get("verdict", {})
        false = (a.get("probabilities") or {}).get("FALSE")
        if false is None:
            false = a.get("confidence", 0.5) if a.get("choice") == "FALSE" else 1 - a.get("confidence", 0.5)
        for m in j["members"]:
            judged[d["id"], m] = false
found = {i: d for i, d in found.items() if any(k[0] == i for k in judged) or not d["f"]}
order = {(i, id(x)): judged.get((i, n)) for i, d in found.items() for n, x in enumerate(d["f"])}
unasked = sum(v is None for v in order.values())
print(len(found), "lectures,", len(order), "findings,", unasked, "not judged")


def p_false(i, x):
    v = order[i, id(x)]
    return 0.5 if v is None else v


RULES = {
    "no Laya, accepted": lambda i, x: not x["check"],
    "no Laya, all": lambda i, x: True,
}
for bar in (0.5, 0.7, 0.9):
    RULES[f"accepted, Laya drops at {bar}"] = lambda i, x, b=bar: not x["check"] and p_false(i, x) < b
    RULES[f"all, Laya drops at {bar}"] = lambda i, x, b=bar: p_false(i, x) < b
RULES["engine sure kept, rest needs Laya"] = lambda i, x: x["p"] >= 0.9 or p_false(i, x) < 0.5
for name, rule in RULES.items():
    print(name); print(" ", sc.line(sc.score(labels, found, verdict=rule)[0]))
