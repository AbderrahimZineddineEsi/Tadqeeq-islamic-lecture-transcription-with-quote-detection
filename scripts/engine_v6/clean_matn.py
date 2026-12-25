"""Takes the editors' notes out of the part of each hadith that the engine compares (its matn).

    python -I scripts/engine_v6/clean_matn.py data/v6/hadiths.json out.json      (build_hadith_books.py calls clean() itself)

«قال أبو عيسى هذا حديث حسن صحيح», «رواه مسلم», «أخرجه الأربعة» and footnotes are the words of the compilers, and a sheikh says
them in every lesson: with them in the matn they are found as if they were a hadith. Only the end of a text is cut, from
the first such note on, and only when at least four words stand before it. `t`, the text people read, is never changed.
A row that has a matn gets a shorter `matn`; one without gets `body`, from which the engine cuts the chain as before.
"""
import collections, json, re, sys

MARK = re.compile(r"[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u200c-\u200f\u202a-\u202e]")
SAME = str.maketrans(dict(zip("أإآٱىة", "اااا" + "ي" + "ه")))
SOURCE = r"(?:ال)?(?:بخاري|شيخان|مسلم|ترمذي|نساءي|نسائي|بيهقي|دارمي|حاكم|طبراني|دارقطني|بزار|اربعه|خمسه|سبعه|ثلاثه|سته|جماعه|ابو داود|ابو داوود|ابن ماجه|ابن حبان|ابن خزيمه|احمد|مالك|في شرح السنه|رزين|شافعي|عبد الرزاق|ابن ابي شيبه|ابو يعلي|بغوي|عبد الله بن احمد)"
TAKHRIJ = rf"(?:و ?)?(?:رواه|رواهما|اخرجه|اخرجاه)(?: اماما المحدثين| الامام)? {SOURCE}\b|متفق عليه|متفق علي صحته"
NOTES = {
    "Tirmidhi": r"قال ابو عيسي|(?:قال )?و ?في الباب عن", "Shamail": r"قال ابو عيسي", "AbiDawud": r"قال ابو داود", "Nasai": r"قال ابو عبد الرحمن",
    **dict.fromkeys(("BulughMaram", "Bulugh", "Mishkat", "RiyadSalihin", "Nawawi40", "Qudsi40", "Nawawi", "ShahWaliullah40"), TAKHRIJ),
}
MORE = re.compile(r"(?<![ء-ي])(?:و ?)?(?:في روايه|في لفظ|زاد|في اخري|عنه قال|عنها قالت)(?![ء-ي])")   # another narration follows: nothing is cut
NOTES = {k: re.compile(r"(?<![ء-ي])(?:" + v + ")") for k, v in NOTES.items()}


def plain(text):
    """The letters alone, one space between words, and where each came from in `text`."""
    out, at = [], []
    for i, c in enumerate(text):
        if MARK.match(c):
            continue
        c = c.translate(SAME)
        if not "ء" <= c <= "ي":
            c = " "
            if not out or out[-1] == " ":
                continue
        out.append(c); at.append(i)
    return "".join(out), at


def cut(book, text):
    """`text` up to the compiler's first note; unchanged when there is none."""
    rule = NOTES.get(book)
    if not rule or not text:
        return text
    s, at = plain(text)
    for m in rule.finditer(s):
        if book not in ("Tirmidhi", "Shamail", "AbiDawud", "Nasai") and MORE.search(s, m.end()):
            continue
        if len(s[:m.start()].split()) >= 4:
            return text[:at[m.start()]].rstrip(" \t\n(-–،,:;[\"")
    return text


def clean(rows):
    """Changes the rows in place; returns them without the ones that hold nothing but notes, and the counts."""
    count, keep = collections.Counter(), []
    for h in rows:
        book, old = h["book"], h.get("matn") or ""
        if book == "BulughMaram":
            said = re.findall(r"\{([^{}]+)\}", old) or re.findall(r"\{([^{}]+)\}", h["t"])
            if said:            # the words of the hadith stand in braces, the rest is the compiler's
                new = " ".join(x.strip() for x in said)
                count[book] += new != old; h["matn"] = new; keep.append(h)
                continue
            own = re.split(r"[0-9]", h["t"])[0]        # the footnotes begin with their number
            if re.match(r"(و ?)?(نحوه|اصله|اخرجه|رواه|صححه|هو في|لمسلم|للبخاري|في روايه|زاد)", plain(own)[0].strip()):
                said = own.partition(":")[2].strip(' "\n«»')
                if len(plain(said)[0].split()) < 3:
                    count["only a note, left out"] += 1
                    continue
                count[book] += 1; h["matn"] = said; keep.append(h)
                continue
        if old:
            new = cut(book, old)
            if new != old:
                h["matn"] = new; count[book] += 1
        else:
            new = cut(book, h["t"])
            if new != h["t"]:
                h["body"] = new; count[book] += 1
        keep.append(h)
    return keep, count


if __name__ == "__main__":
    d = json.load(open(sys.argv[1])); n = len(d["hadiths"])
    d["hadiths"], count = clean(d["hadiths"])
    d["summary"].update(count=len(d["hadiths"]), by_book=collections.Counter(h["book"] for h in d["hadiths"]), cleaned=count)
    for k in ("texts", "books"):
        d["summary"].pop(k, None)
    json.dump({"summary": d["summary"], "hadiths": d["hadiths"], "replaced_ids": d.get("replaced_ids", {})}, open(sys.argv[2], "w"), ensure_ascii=False)
    print(n, "->", len(d["hadiths"]), json.dumps(count, ensure_ascii=False))
