"""python predict.py MODEL OUT.json rows.jsonl ...  ->  {file: {row id: [P(CORRECT), P(FALSE), P(NOT_SURE)]}}"""
import json, sys, time
import laya

agent, out, t = laya.load(sys.argv[1], device="cuda"), {}, time.time()
cfg = {"max_len": agent.cfg.get("max_len", 2048), "head_max_len": agent.cfg.get("head_max_len", 256)}
for path in sys.argv[3:]:
    rows = sorted((json.loads(l) for l in open(path, encoding="utf-8")), key=lambda r: len(json.dumps(r["state"], ensure_ascii=False)))
    got = {}
    for i in range(0, len(rows), 16):
        part = rows[i:i + 16]
        by_q = {}
        for r in part:
            by_q.setdefault(json.dumps(r["questions"]["verdict"], sort_keys=True), []).append(r)
        for rs in by_q.values():
            for r, x in zip(rs, agent.predict_batch([r["state"] for r in rs], {"verdict": rs[0]["questions"]["verdict"]}, batch_size=16, **cfg)):
                p = x["answers"]["verdict"]["probabilities"]; got[r["id"]] = [round(float(p[k]), 5) for k in ("CORRECT", "FALSE", "NOT_SURE")]
    out[path.split("/")[-1]] = got
    print(path.split("/")[-1], len(got), "rows", round(time.time() - t), "s", flush=True)
json.dump(out, open(sys.argv[2], "w"))
