"""python scripts/engine_v6/test_clean_matn.py"""
from clean_matn import clean, cut


def row(book, t, matn=None):
    return {"book": book, "t": t} | ({"matn": matn} if matn is not None else {})


assert cut("Tirmidhi", "الدُّعَاءُ هُوَ الْعِبَادَةُ نعم . قَالَ أَبُو عِيسَى هَذَا حَدِيثٌ حَسَنٌ صَحِيحٌ") == "الدُّعَاءُ هُوَ الْعِبَادَةُ نعم ."
assert cut("Bukhari", "رواه مسلم في كتابه عن أبيه") == "رواه مسلم في كتابه عن أبيه"          # only the books with such notes
two = 'من أحدث في أمرنا هذا فهو رد [رواه البخاري] وفي رواية لمسلم: من عمل عملا ليس عليه أمرنا فهو رد'
assert cut("Nawawi40", two) == two                                                             # a second narration follows
rows, n = clean([row("BulughMaram", "عن فلان { الماء طهور لا ينجسه شيء } أخرجه الثلاثة 1", "عن فلان { الماء طهور لا ينجسه شيء } أخرجه الثلاثة"),
                 row("BulughMaram", "وأصله في مسلم 1 .1 - مسلم (376)"), row("BulughMaram", "ولمسلم: واحدة أو دع 1 .1 - مسلم"),
                 row("RiyadSalihin", "إنما الأعمال بالنيات وإنما لكل امرئ ما نوى ((متفق عليه))")])
assert [r.get("matn") or r["body"] for r in rows] == ["الماء طهور لا ينجسه شيء", "واحدة أو دع", "إنما الأعمال بالنيات وإنما لكل امرئ ما نوى"], rows
assert n["only a note, left out"] == 1 and rows[0]["t"].endswith("الثلاثة 1")
print("ok")
