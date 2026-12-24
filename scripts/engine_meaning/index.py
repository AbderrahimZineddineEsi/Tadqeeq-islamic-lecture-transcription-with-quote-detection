"""Engine 2 (by meaning), step 1: a meaning vector for every hadith and verse. Resumable; needs the GPU.

    python scripts/engine_meaning/index.py --corpus data/corpus.json --books data/v6/hadiths.json --out data/v6/meaning

Writes <out>/NNN.npy (float16, 512 numbers per text, length 1) and <out>/ids.json: [[text, [ids that have it]], ...].
Runs --shards files and stops with code 3 while some are missing, so that a loop can give the GPU back between turns.
Long hadiths are cut into parts of 60 words that overlap by 20, because a sheikh usually retells one part.
"""
import argparse, json, re, time
from pathlib import Path
import numpy as np
import torch
from transformers import AutoModel, AutoTokenizer

MODEL, SIZE, SHARD = "Qwen/Qwen3-Embedding-0.6B", 512, 2048
VOWELS = re.compile("[\u064b-\u0652\u0670\u0640]")


def parts(text, size=60, step=40):
    w = VOWELS.sub("", text).split()
    return [" ".join(w[k:k + size]) for k in range(0, max(1, len(w) - (size - step)), step)]


def load_model(device):      # float32: on a GTX 1050 it is 2.8 times faster than float16, with the same vectors
    tok = AutoTokenizer.from_pretrained(MODEL, padding_side="left", local_files_only=True)
    model = AutoModel.from_pretrained(MODEL, dtype=torch.float32, local_files_only=True).to(device).eval()
    return tok, model


@torch.inference_mode()
def embed(texts, tok, model, max_length=192):
    x = tok(texts, padding=True, truncation=True, max_length=max_length, return_tensors="pt").to(model.device)
    v = model(**x).last_hidden_state[:, -1].float()[:, :SIZE]     # the last word carries the meaning; its first numbers suffice
    return torch.nn.functional.normalize(v, dim=1).cpu().numpy()


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--corpus", required=True); a.add_argument("--books", required=True); a.add_argument("--out", required=True)
    a.add_argument("--shards", type=int, default=3); a.add_argument("--batch", type=int, default=8)
    a = a.parse_args()
    texts = [(f"{x['s']}:{x['a']}", p) for x in json.load(open(a.corpus))["ayat"] for p in parts(x["t"])]
    texts += [(h["id"], p) for h in json.load(open(a.books))["hadiths"] for p in parts(h.get("matn") or h["t"])]
    same = {}
    for i, p in texts:
        same.setdefault(p, []).append(i)
    texts = sorted(same.items(), key=lambda x: len(x[0]))      # same lengths together: less padding
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    ids = json.dumps(texts, ensure_ascii=False)
    if (out / "ids.json").exists() and (out / "ids.json").read_text() != ids:
        raise SystemExit(f"{out} holds the vectors of other texts: use a new directory")
    (out / "ids.json").write_text(ids)
    todo = [s for s in range(0, len(texts), SHARD) if not (out / f"{s // SHARD:03d}.npy").exists()]
    if not todo:
        raise SystemExit(0)
    print(len(texts), "parts", flush=True)
    tok, model = load_model("cuda")
    start = time.time(); done = 0
    for s in todo[:a.shards]:
        f = out / f"{s // SHARD:03d}.npy"
        shard = [p for p, _ in texts[s:s + SHARD]]
        v = np.concatenate([embed(shard[k:k + a.batch], tok, model) for k in range(0, len(shard), a.batch)]).astype(np.float16)
        if not np.isfinite(v).all():
            raise SystemExit("numbers overflowed: use float32")
        np.save(out / "tmp.npy", v); (out / "tmp.npy").rename(f)
        done += len(shard)
        print(f"{s + len(shard)}/{len(texts)}, {done / (time.time() - start):.0f} per second", flush=True)
    raise SystemExit(3 if len(todo) > a.shards else 0)
