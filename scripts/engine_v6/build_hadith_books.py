"""Merges the hadith sources into one file for engine v6: every text once per book, with gradings by named scholars.

    python -I scripts/engine_v6/build_hadith_books.py --ohd data/corpora/hadith_open_hadith_data.json \
        --corpus data/corpus.json --graded <folder with the quranlab/hadith parquet files> --out data/v6/hadiths.json

- Open Hadith Data is the base: its texts and its isnad / matn split are kept as they are.
- A text of corpus.json is added when its book in the base does not have it (most of Sahih Muslim). Damaged copies of a
  text the base has (Bulugh al-Maram rows that lost their bracketed words) are therefore left out.
- HadeethEnc texts are added the same way, compared with every book.
- A grading is copied only when the source names the scholar who gave it, in the source's own words. Nothing is
  guessed: a hadith without one has no `grades`. Four editors are left out (see NOT_USED).
"""
import argparse, collections, json, re
import pyarrow.parquet as pq
import os, sys
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from clean_matn import clean

# their gradings in this source are 95 to 97% identical to al-Albani's, so they are probably copies under another name
NOT_USED = {"Ahmad Muhammad Shakir", "Muhammad Muhyi Al-Din Abdul Hamid", "Muhammad Fouad Abd al-Baqi", "Abu Ghuddah"}
NAMES = {"Al-Albani": "الألباني", "Zubair Ali Zai": "زبير علي زئي", "Shuaib Al Arnaut": "شعيب الأرنؤوط", "Salim al-Hilali": "سليم الهلالي",
         "Bashar Awad Maarouf": "بشار عواد معروف"}
ORDER = ["Al-Albani", "Shuaib Al Arnaut", "Zubair Ali Zai", "Salim al-Hilali", "Bashar Awad Maarouf"]
FILES = {"abudawud": "AbiDawud", "tirmidhi": "Tirmidhi", "nasai": "Nasai", "ibnmajah": "IbnMajah", "malik": "Muwatta"}
# rows of Muslim, Tirmidhi and others that only say "the same, by another chain"
ONLY_CHAIN = re.compile("(نحوه|مثله|معناه|الاسناد|باسناده|الاسنادين|حديثهم|حديثه|روايه)")
MARKS = re.compile(r"[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]")


def words(text):
    s = MARKS.sub("", text)
    s = re.sub("[أإآٱ]", "ا", s).replace("ى", "ي").replace("ة", "ه").replace("ؤ", "ء").replace("ئ", "ء")
    return re.findall("[ء-ي]+", s)


def grams(text, n=3):
    w = words(text)
    return {tuple(w[i:i + n]) for i in range(max(1, len(w) - n + 1))}


class Texts:
    """Finds the stored text that holds most of another text."""

    def __init__(self):
        self.at, self.rows = collections.defaultdict(list), []

    def add(self, row, text):
        for g in grams(text):
            self.at[g].append(len(self.rows))
        self.rows.append(row)

    def best(self, text):
        hits, looked = collections.Counter(), 0
        for g in grams(text):
            at = self.at.get(g, ())
            if len(at) <= 300:   # phrases of the chains of narrators say nothing about the text
                hits.update(at); looked += 1
        if not hits:
            return 0.0, None
        k, n = hits.most_common(1)[0]
        return n / looked, self.rows[k]


def main():
    a = argparse.ArgumentParser()
    for x in ("ohd", "corpus", "graded", "out"):
        a.add_argument("--" + x, required=True)
    a = a.parse_args()
    rows = [dict(h) for h in json.load(open(a.ohd))["hadiths"]]
    book, everything = collections.defaultdict(Texts), Texts()
    for h in rows:
        h["source"] = "Open Hadith Data"
        book[h["book"]].add(h, h["t"])
        everything.add(h, h.get("matn") or h["t"])
    ids, added, same = {h["id"] for h in rows}, collections.Counter(), collections.Counter()
    old = {}
    for h in json.load(open(a.corpus))["hadiths"]:
        share, twin = book[h["book"]].best(h["t"])
        if share >= 0.8:
            old[h["id"]] = twin["id"]; same[h["book"]] += 1
            continue
        inside = re.findall(r"\{([^}]+)\}", h["t"]) if h["book"] == "BulughMaram" else []
        if not inside and not re.search(r'["«]', h["t"]) and ONLY_CHAIN.search(" ".join(words(h["t"])[-7:])):
            added["only a chain, left out"] += 1
            continue
        n = {"id": h["id"], "book": h["book"], "ref": h["ref"], "t": h["t"], "source": "corpus.json"}
        if inside:   # the rest of the row is the editor's footnotes
            n["matn"] = " ".join(inside)
        if h.get("matn"):
            n["matn"] = h["matn"]
        assert n["id"] not in ids, n["id"]
        ids.add(n["id"]); rows.append(n); book[h["book"]].add(n, h["t"]); everything.add(n, h["t"]); added[h["book"]] += 1
    for r in pq.read_table(f"{a.graded}/hadeethenc.parquet").to_pylist():
        quoted = re.findall(r"«([^»]+)»", r["text"])
        matn = " ".join(quoted) if quoted and len(words(" ".join(quoted))) >= 4 else r["text"]
        if len(words(matn)) < 3:
            continue
        grade = [{"by": "موسوعة الأحاديث النبوية (HadeethEnc)", "grade": r["grade"]}] if r["grade"] else []
        share, twin = everything.best(matn)
        if share >= 0.85:
            same["HadeethEnc"] += 1
            if grade:
                twin.setdefault("grades", []).extend(grade if not twin.get("grades") else [])
            continue
        n = {"id": f"HadeethEnc:{r['hadeethenc_id']}", "book": "HadeethEnc", "ref": f"موسوعة الأحاديث النبوية ({r['hadeethenc_id']})", "t": r["text"], "matn": matn,
             "source": "HadeethEnc", "takhrij": r["attribution_text"] or ""}
        if grade:
            n["grades"] = grade
        rows.append(n); everything.add(n, matn); added["HadeethEnc"] += 1
    graded = collections.Counter()
    for f, b in FILES.items():
        texts = Texts()
        for r in pq.read_table(f"{a.graded}/{f}.parquet", columns=["text", "grades"]).to_pylist():
            texts.add(r["grades"] or [], r["text"])
        for h in rows:
            if h["book"] != b:
                continue
            share, grades = texts.best(h["t"])
            if share < 0.8:
                continue
            named = [g for g in grades if g["grader"] not in NOT_USED and g["grade"]]
            named.sort(key=lambda g: ORDER.index(g["grader"]) if g["grader"] in ORDER else 99)
            if named:
                h["grades"] = [{"by": NAMES.get(g["grader"], g["grader"]), "grade": g["grade"]} for g in named] + [g for g in h.get("grades", []) if "HadeethEnc" in g["by"]]
                graded[b] += 1
    rows, cleaned = clean(rows)   # the compilers' notes out of the matn
    summary = {"cleaned": cleaned, "count": len(rows), "by_book": collections.Counter(h["book"] for h in rows), "added": added, "already_there": same, "graded": graded}
    json.dump({"summary": summary, "hadiths": rows, "replaced_ids": old}, open(a.out, "w"), ensure_ascii=False)
    print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
