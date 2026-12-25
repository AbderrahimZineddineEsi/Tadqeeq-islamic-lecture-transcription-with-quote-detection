"""Asks Laya about the findings of findings.ts (--envelopes) and keeps its probabilities. Resumable.

    python scripts/engine_v6/laya_judge.py findings.jsonl judged.jsonl [--limit 500] [--below 0.9]

Laya never sees the engine's own score, as in the app. Run it on the GPU through run_heavy.sh.
"""
import argparse, json, os, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))
from wahy.core.ai.laya_local import DEFAULT_CHECKPOINT, _answers_of, load_laya, visible_state  # noqa: E402

a = argparse.ArgumentParser()
a.add_argument("findings"); a.add_argument("out"); a.add_argument("--limit", type=int, default=10**9)
a.add_argument("--below", type=float, default=2, help="only findings the engine is less sure of than this")
a.add_argument("--checkpoint", default=DEFAULT_CHECKPOINT, help="a folder or a Hugging Face name"); a = a.parse_args()
done = {json.loads(l)["id"] for l in open(a.out)} if os.path.exists(a.out) else set()
model = load_laya(a.checkpoint, "auto")
print("device", model.device, flush=True)
n, t = 0, time.time()
with open(a.out, "a") as out:
    for l in open(a.findings):
        d = json.loads(l)
        if d["id"] in done or n >= a.limit:
            continue
        judged = []
        for e in d["envelopes"]:
            if all(d["f"][m]["p"] >= a.below for m in e["members"]):
                continue
            r = _answers_of(model.agent.predict(visible_state(e["state"]), e["questions"], max_len=int(model.config.get("max_len") or 1024)))
            judged.append({"members": e["members"], "answers": r}); n += 1
        out.write(json.dumps({"id": d["id"], "judged": judged}, ensure_ascii=False) + "\n"); out.flush()
        if n % 200 < len(d["envelopes"]):
            print(n, "envelopes", round((time.time() - t) / max(1, n), 3), "s each", flush=True)
print("done" if n < a.limit else "more", n, round((time.time() - t) / max(1, n), 3), "s each")
