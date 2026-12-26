"""The whole Quran as a test: every surah as plain text goes through the engine, and every ayah must come back under its own number.
    python scripts/engine_v6/quran_test.py make  L.jsonl keys.json
    node --max-old-space-size=3000 scripts/engine_v6/findings.ts --books data/v6/hadiths.json --lectures L.jsonl --engine v7 --out F.jsonl
    python scripts/engine_v6/quran_test.py check keys.json F.jsonl"""
import json, re, sys


def plain(text):
    text = re.sub(r"[\u0610-\u061a\u064b-\u065f\u06d6-\u06ed\u0670\u0640]", "", text.replace("ٱ", "ا"))
    return [w for w in text.split() if re.search(r"[\u0621-\u064a]", w)]


def make(lectures, keys, size=2000):
    texts, words, spans = [], [], []
    for v in json.load(open("data/corpus.json"))["ayat"]:
        w = plain(v["t"])
        spans.append([len(words), len(words) + len(w) - 1, f"{v['s']}:{v['a']}"])
        words += w
        if len(words) > size:
            texts.append((words, spans)); words, spans = [], []
    texts.append((words, spans))
    with open(lectures, "w") as f:
        for n, (w, _) in enumerate(texts):
            f.write(json.dumps({"id": f"q{n}", "r": w, "w": " ".join(w)}, ensure_ascii=False) + "\n")
    json.dump({f"q{n}": s for n, (_, s) in enumerate(texts)}, open(keys, "w"))


def check(keys, findings):
    asked = found = numbered = 0
    keys = json.load(open(keys))
    for d in map(json.loads, open(findings)):
        verse = {}   # word -> the verse shown on it
        for x in d["f"]:
            for a, b in x["segments"] if x["type"] == "QURAN" else []:
                verse.update({t: x["id"] for t in range(a, b)})
            verse.update({t: q["id"] for q in x["inside"] for t in range(q["s"], q["e"] + 1)})
        for s, e, ayah in keys[d["id"]]:
            shown = [verse.get(t) for t in range(s, e + 1)]
            ok = sum(v is not None for v in shown) >= len(shown) / 2
            right = shown.count(ayah) >= len(shown) / 2
            asked += 1; found += ok; numbered += right
            if not right:
                print(ayah, "shown as", sorted({v for v in shown if v}) or "nothing")
    print(f"{asked} ayat, found {found}, under their own number {numbered}")


if __name__ == "__main__":
    {"make": make, "check": check}[sys.argv[1]](*sys.argv[2:])
