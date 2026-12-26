"""The study tafrigh's own rules: no word is lost or added, a model can't change the text, and a quote is only claimed
when it is one."""

from __future__ import annotations

import random
from types import SimpleNamespace

import pytest

from wahy.features.study.document import Review, build, check, quiet_words
from wahy.features.study.doubts import Doubt, find_doubts
from wahy.features.study.gradings import arabic_grade, is_weak
from wahy.features.study.layout import cut_pieces, own_marks, project
from wahy.features.study.listen import (
    Clip,
    Heard,
    Place,
    dropped,
    join,
    looks_broken,
    seam,
    splice,
    time_and_vote,
)
from wahy.features.study.matn import MatnBook
from wahy.features.study.outline import Section, read_outline, sentence_lines
from wahy.features.study.quotes import engine_words, judge
from wahy.features.study.text import clock, key, norm


def heard(text: str, step: float = 0.5) -> list[Heard]:
    return [Heard(w, round(i * step, 2), round(i * step + 0.4, 2), a=True, b=True, timed=True)
            for i, w in enumerate(text.split())]


def timed(text: str, step: float = 0.5, start: float = 0.0) -> list[dict]:
    return [{"w": w, "s": round(start + i * step, 2), "e": round(start + i * step + 0.4, 2)} for i, w in enumerate(text.split())]


def clip(start: float, text: str, length: float = 64) -> Clip:
    return Clip(start, length, text, "m", True)


# ---- comparing words --------------------------------------------------------------------------------------------


def test_norm_ignores_spelling_but_never_a_different_word():
    assert norm("الصَّلَاةُ، إلى") == ["الصلاه", "الي"]
    assert key("المني") != key("المذي") and key("الصيام") != key("الصوم")
    assert clock(3725) == "1:02:05" and clock(65) == "1:05"


# ---- clips ------------------------------------------------------------------------------------------------------


def test_join_keeps_the_shared_seconds_once():
    a = clip(0, "الحمد لله رب العالمين والصلاة على رسول الله أما")
    b = clip(60, "رسول الله أما بعد فهذا درس")
    assert " ".join(w for w, _ in join([a, b])) == "الحمد لله رب العالمين والصلاة على رسول الله أما بعد فهذا درس"


def test_join_never_throws_speech_away_for_a_common_phrase():
    """The bug found on a real lesson: «صلى الله عليه وسلم» in both clips, far from the cut, cost 34 words."""
    tail = "قال رسول الله صلى الله عليه وسلم في الحديث المشهور حفظا لألفاظه وفهما لمعانيه وتحقيقا لغاياته".split()
    head = "ونقف وقفة أولا مع سورة الفاتحة وقد قال صلى الله عليه وسلم".split()
    assert seam(tail, head) == (0, 0)
    words = [w for w, _ in join([clip(0, " ".join(tail)), clip(60, " ".join(head))])]
    assert words == tail + head


def test_join_drops_a_half_heard_word_at_the_cut():
    assert seam("من آمن بالله واليوم الآ".split(), "واليوم الآخر فليقل خيرا".split()) == (2, 0)


def test_a_loop_is_noticed():
    assert looks_broken("سبحان الله والحمد لله ولا إله " * 6, 60)
    assert looks_broken("كلمة أخرى " * 200, 60)
    assert not looks_broken("هذا كلام عادي لا تكرار فيه ولا سرعة", 60)


def test_dropped_speech_is_found_and_put_back():
    whole = "بدأ الشيخ الدرس بحمد الله ثم قال إن المسألة فيها خلاف بين العلماء والراجح أنه لا يفطر بذلك والله أعلم وهو الموفق"
    text = whole.replace("والراجح أنه لا يفطر", "").split()
    a, b = timed(whole), whole.split()
    found = dropped(text, a, b)
    assert len(found) == 1 and "لا يفطر" in found[0][2]
    words, gained = splice([(w, 0.0) for w in text], clip(0, whole))
    assert gained == 4 and [w for w, _ in words] == whole.split()


def test_a_second_hearing_that_lost_words_is_refused():
    whole = "واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة عشرة أحد عشر"
    words = [(w, 0.0) for w in whole.split()]
    assert splice(words, clip(0, whole.replace("ستة سبعة ", ""))) == (words, 0)


def test_times_come_from_whisper_and_never_run_backwards():
    out = time_and_vote("قال الشيخ رحمه الله في الدرس".split(), timed("قال الشيخ الله في الدرس", start=10), [])
    assert out[0].s == 10 and out[0].timed and out[0].a and not out[0].b
    assert not out[2].timed and out[1].s <= out[2].s <= out[3].s


# ---- doubts -----------------------------------------------------------------------------------------------------


def test_a_changed_ruling_word_is_marked_and_a_changed_ending_is_not():
    words = "قال الشيخ ولا يجوز للمحرم الصيد في الحرم وهذا قول الجمهور".split()
    a = "قال الشيخ ولا يكره للمحرم الصيد في الحرم وهذه قول الجمهور".split()
    h = time_and_vote(words, timed(" ".join(a)), a)
    marks = find_doubts(h, a, a)
    assert [(d.i, d.kind, d.others) for d in marks] == [(3, "ruling", ["يكره", "يكره"])]


def test_skipped_speech_that_stayed_out_comes_first():
    h = heard("كلمة أولى ثم كلمة ثانية")
    marks = find_doubts(h, [x.w for x in h], [x.w for x in h], [{"i": 1, "why": "لا معنى لها"}],
                        [Place(1.0, "لا يفطر بذلك", fixed=False)])
    assert [d.kind for d in marks] == ["skipped", "reader"]


# ---- the outline ------------------------------------------------------------------------------------------------


def test_sections_start_only_where_a_sentence_starts():
    h = heard("هذه جملة أولى فيها ثمان كلمات على الأقل. وهذه الجملة الثانية وفيها أيضا كلمات كثيرة. خاتمة")
    lines = sentence_lines(h)
    sections = read_outline({"sections": [{"start": 1, "kind": "sharh", "level": 3, "title": "ثانية."},
                                          {"start": 1, "title": "مكرر"}, {"start": 99}, {"start": "x"}]}, lines, len(h))
    assert sections == [Section(0, len(h), "sharh", 1, "ثانية", "machine")]
    two = read_outline([{"start": 0, "title": "أ"}, {"start": 1, "title": "ب", "level": 3}], lines, len(h))
    assert [(s.i, s.j, s.level) for s in two] == [(0, 8, 1), (8, len(h), 2)]


# ---- the layout: marks only -------------------------------------------------------------------------------------


def test_the_model_can_mark_but_not_change_words():
    words = "قال وواجب أي أن وجوبه دون ذلك قال النبي من نذر أن يطيع الله فليطعه".split()
    copy = "قال: {{وواجب}}، أي أن وجوبه أقل من ذلك.\nقال النبي ﷺ: «من نذر أن يطيع الله فليطعه».\nوالله أعلم"
    marks, match, changed = project(words, copy)
    assert match > 0.85 and changed
    assert marks[1] == [":", "{{"] and marks[2] == ["}}", "،"]
    assert "«" in marks[9] and marks[15][:2] == ["»", "."]


def test_layout_without_a_model_still_has_paragraphs():
    text = ("كلمة " * 50 + "نهاية. ") * 2
    marks = own_marks(text.split())
    assert marks[51] == [".", "\n"]


def _page(text: str, marked: str, **kw):
    h = heard(text)
    sections = kw.pop("sections", [Section(0, len(h), "sharh", 1, "عنوان", "machine")])
    pieces = cut_pieces(h, sections)
    marks, _, _ = project(text.split(), marked)
    layouts = [{"marks": {str(k): v for k, v in marks.items()}}]
    args = dict(quotes=[], maybe=[], doubts=[]) | kw
    return build(h, sections, pieces, layouts, **args)


def test_the_page_holds_every_word_once_whatever_the_marks_are():
    rng = random.Random(7)
    tokens = ["\n", "- ", "# ", "س: ", "ج: ", "{{", "}}", "«", "»", "﴿", "﴾", "**", "//", ".", "،", ":", "؟"]
    for _ in range(150):
        n = rng.randint(1, 700)
        h = heard(" ".join(rng.choice(["قال", "في", "الصيام", "لا", "و", "ااا"]) for _ in range(n)))
        cuts = sorted(rng.sample(range(1, n), min(n - 1, rng.randint(0, 4)))) if n > 1 else []
        edges = [0, *cuts, n]
        sections = [Section(i, j, rng.choice(["matn", "sharh", "question"]), 1, "ع", "machine")
                    for i, j in zip(edges, edges[1:], strict=False)]
        pieces = cut_pieces(h, sections)
        layouts = [{"marks": {str(rng.randint(0, p.j - p.i)): rng.choices(tokens, k=rng.randint(1, 3))
                              for _ in range(rng.randint(0, 40))}} for p in pieces]
        doc = build(h, sections, pieces, layouts, quotes=[], maybe=[], doubts=[])
        assert check(doc) == []
        assert [w[0] for w in doc["words"]] == [x.w for x in h]


def test_blocks_and_spans():
    text = "المسألة الأولى هل يجوز الصيام القول الثاني لا يصح والدليل قال النبي من نذر أن يطيع الله فليطعه"
    doc = _page(text, "# المسألة الأولى: هل يجوز الصيام؟\n**القول الثاني**: لا يصح. والدليل قال النبي: "
                      "«من نذر أن يطيع الله فليطعه».")
    kinds = [b["type"] for b in doc["blocks"]]
    assert kinds == ["heading", "lead", "para"]
    assert [s["kind"] for s in doc["blocks"][2]["spans"]] == ["bold", "unmatched"]
    assert doc["counts"]["unmatched"] == 1 and doc["words"][5 - 1][2] == "؟"


def test_the_books_words_get_their_own_line():
    text = "قال رحمه الله وجماع في قبل أو دبر ولو ناسيا أو مكرها أي أن الجماع يفطر"
    doc = _page(text, "قال رحمه الله: {{وجماع في قبل أو دبر ولو ناسيا أو مكرها}}، أي أن الجماع يفطر.")
    matn = doc["blocks"][1]
    assert (matn["type"], matn["intro"], matn["j"] - matn["i"]) == ("matn", 3, 12)
    assert doc["blocks"][2]["type"] == "para"


def test_corrections_and_checked_places_close_a_doubt():
    review = Review(fixes=[{"i": 1, "j": 2, "text": "جديدة", "old": "قديمة", "at": ""}], checked=[3], titles={"0": "بعد التعديل"})
    doc = _page("كلمة قديمة ثم أخرى هنا", "كلمة قديمة ثم أخرى هنا.", review=review,
                doubts=[Doubt(1, "two", ["س", "س"]), Doubt(3, "two", ["ص", "ص"]), Doubt(4, "two", ["ع", "ع"])])
    assert doc["counts"]["doubts"] == 1 and doc["words"][1][0] == "قديمة"
    assert doc["blocks"][0]["title"] == "بعد التعديل" and doc["blocks"][0]["basis"] == "owner"


def test_quiet_words_are_only_stammers():
    h = heard("في في الدرس ااا قال قال رسول الله لا حول")
    assert quiet_words(h, set()) == [0, 3]
    assert quiet_words(h, {0, 1, 2, 3}) == []


# ---- the matn ---------------------------------------------------------------------------------------------------

BOOK = """1- فَيَا سَائِلًا عَنْ مَنْهَجِ الْحَقِّ يَبْتَغِي    سُلُوكَ طَرِيقِ الْقَوْمِ حَقًّا وَيَسْعَدُ
2- تَأَمَّلْ هَدَاكَ اللهُ مَا قَدْ نَظَمْتُهُ    تَأَمُّلَ مَنْ قَدْ كَانَ لِلْحَقِّ يَقْصِدُ"""


def test_a_read_verse_gets_the_printed_wording():
    book = MatnBook(BOOK)
    hit = book.find("قال تأمل هداك الله ما قد نظمته تأمل من كان للحق يقصد".split())
    assert hit and hit.lines == [["تَأَمَّلْ هَدَاكَ اللهُ مَا قَدْ نَظَمْتُهُ", "تَأَمُّلَ مَنْ قَدْ كَانَ لِلْحَقِّ يَقْصِدُ"]]
    assert hit.differs == [{"book": "قَدْ", "heard": ""}]
    assert book.find("وهذا كلام الشيخ في الشرح وليس من المتن".split()) is None


# ---- quotes -----------------------------------------------------------------------------------------------------


class NoGradings:
    def of(self, unit_id, text):
        return [{"grade": "ضعيف", "raw": "Da'if", "by": "الألباني", "work": "سنن أبي داود", "number": "1", "source": "x"}]


def finding(i, j, book, *, type="HADITH", band="CANDIDATE", ref="سنن أبي داود (1)", segments=None):
    return {"sourceType": type, "unitId": "AbiDawud:1", "displayRef": ref, "candidateRefs": [ref], "confidenceBand": band,
            "wordStartIdx": i, "wordEndIdx": j - 1, "segments": segments or [[i, j]], "canonicalSegments": [book],
            "canonicalText": book, "confidence": 0.8}


def test_a_match_the_layout_did_not_see_is_only_a_maybe():
    said = engine_words(heard("قال ليس من البر الصيام في السفر والله أعلم"))
    f = [finding(1, 7, "لَيْسَ مِنَ الْبِرِّ الصَّوْمُ فِي السَّفَرِ")]
    quotes, maybe = judge(f, said, set(), {}, NoGradings())
    assert not quotes and len(maybe) == 1
    quotes, maybe = judge(f, said, set(range(1, 7)), {}, NoGradings())
    assert not maybe and quotes[0].weak
    assert [(d["heard"], d["book"]) for d in quotes[0].differs] == [("الصيام", "الصَّوْمُ")]


def test_the_mushafs_spelling_is_not_a_difference():
    said = engine_words(heard("يا أيها الذين آمنوا كتب عليكم الصيام"))
    f = [finding(0, 7, "يَٰٓأَيُّهَا ٱلَّذِينَ ءَامَنُوا۟ كُتِبَ عَلَيْكُمُ ٱلصِّيَامُ", type="QURAN", band="VERIFIED", ref="البقرة: 183")]
    quotes, _ = judge(f, said, set(), {}, NoGradings())
    assert quotes[0].differs == [] and quotes[0].gradings == []


def test_corrected_text_goes_to_the_engine_and_points_back():
    h = heard("من صام رمضان ايمانا […] غفر له")
    said = engine_words(h, [{"i": 3, "j": 4, "text": "إيمانا واحتسابا", "old": "ايمانا", "at": ""}])
    assert [w["word"] for w in said.words] == ["من", "صام", "رمضان", "إيمانا", "واحتسابا", "غفر", "له"]
    assert said.owner == [0, 1, 2, 3, 3, 5, 6]


@pytest.mark.parametrize(("raw", "arabic"), [
    ("Da’if", "ضعيف"), ("Hasan Sahih", "حسن صحيح"), ("Da'if in chain", "ضعيف الإسناد"), ("Sahih li ghairih", "صحيح لغيره"),
    ("Maudu (fabricated)", "موضوع"), ("Sahih, Sahih", "صحيح"), ("1: Da'if 2: Sahih", "1: Da'if 2: Sahih")])
def test_a_grade_is_translated_only_when_all_of_it_is_known(raw, arabic):
    assert arabic_grade(raw) == arabic


def test_weak():
    assert is_weak([{"grade": "ضعيف الإسناد"}]) and is_weak([{"grade": "1: Da'if 2: Sahih"}])
    assert not is_weak([{"grade": "حسن صحيح"}, {"grade": "صحيح"}])


def test_a_quote_is_never_cut_by_a_paragraph():
    from wahy.features.study.quotes import Quote
    q = Quote("q", 2, 7, "hadith", "u", "r", [], True, 1, "", "", False, [])
    doc = _page("وفي الحديث من صام رمضان إيمانا واحتسابا غفر له", "وفي الحديث: من صام رمضان\nإيمانا واحتسابا\nغفر له", quotes=[q])
    assert [(b["i"], b["j"]) for b in doc["blocks"][1:]] == [(0, 7), (7, 9)]


def test_grammar_alone_is_not_a_place_to_hear_but_a_changed_ruling_is():
    from wahy.features.study.doubts import find_doubts
    from wahy.features.study.listen import Heard
    def marks(text, a, b):
        words, a, b = text.split(), a.split(), b.split()
        heard = [Heard(w, k, k + 1, w == a[k], w == b[k]) for k, w in enumerate(words)]
        return [(words[d.i], d.kind) for d in find_doubts(heard, a, b)]
    assert marks("أوصاني خليلي بثلاث صيام", "أوصاني خليلي بثلاثة صيام", "أوصاني خليلي ثلاثة صيام") == []
    assert marks("وجبت عليه الفدية هنا", "وجبت عليه الفدية هنا", "وجبت عليه فدية هنا") == []
    assert marks("فلا يجوز له ذلك", "فلا يجب له ذلك", "فلا يجوز له ذلك") == [("يجوز", "ruling")]
    assert marks("المذهب ولم يرجع بعد", "المذهب ولم يرجع بعد", "المذهب ولا يرجع بعد") == [("ولم", "ruling")]
    assert marks("تقول لا تنتقب المرأة", "تقول لا تلتثم المرأة", "تقول لا تلتثم المرأة") == [("تنتقب", "two")]


def test_a_guess_never_brings_a_hadith_from_memory():
    from wahy.features.study.doubts import _guess
    assert _guess("لعلها الحاجم، لقوله صلى الله عليه وسلم أفطر الحاجم والمحجوم") == "لعلها الحاجم"
    assert _guess("هذا حديث أبي الدرداء") == ""
    assert _guess("لعلها السقط، وهو الجنين الذي ينزل قبل تمامه").endswith("تمامه")


def test_a_quote_never_swallows_the_sheikhs_own_words():
    from wahy.features.study.quotes import _stretches
    def kept(heard, book, quran=False):
        lo, hi, blo, bhi, whole = _stretches(list(enumerate(heard.split())), book.split(), quran)[0]
        return " ".join(heard.split()[lo:hi]), " ".join(book.split()[blo:bhi]), whole
    # past the end of an ayah he began to explain it
    assert kept("سواء العاكف فيه والبات ولكن لم يرد", "سواء العاكف فيه والباد ومن يرد", True)[0].startswith("سواء العاكف فيه والبات")
    assert kept("حرم ما بين عير إلى ثور من", "حرم ما بين عير إلى ثور فمن")[2]
    # an explanation in the middle: the longer side is the quote
    said, book, _ = kept("شهادة أن لا إله إلا الله وحج بيت الله الحرام فالإسلام هو شعائر الدين الظاهرة قال فالإيمان",
                         "شهادة أن لا إله إلا الله وحج البيت قال صدقت قال فالإيمان")
    assert said.startswith("شهادة") and "شعائر" not in said and book.startswith("شهادة")
    # one of the sheikh's words has no place in the ayah: it is not shown in the book's writing
    assert kept("وأتموا الحج يعني والعمرة لله", "وأتموا الحج والعمرة لله", True) == \
        ("وأتموا الحج يعني والعمرة لله", "وأتموا الحج والعمرة لله", False)
    assert kept("يا أيها الذين آمنوا", "يأيها الذين ءامنوا", True)[2]


def test_an_ayah_explained_piece_by_piece_is_marked_piece_by_piece():
    from wahy.features.study.quotes import _stretches
    heard = "يبتغون إلى ربهم الوسيلة أي القرب منه جل وعلا ويرجون رحمته وهذا الرجاء ويخافون عذابه".split()
    book = "يبتغون إلى ربهم الوسيلة أيهم أقرب ويرجون رحمته ويخافون عذابه".split()
    got = _stretches(list(enumerate(heard)), book, True)
    assert [" ".join(heard[a:b]) for a, b, *_ in got] == ["يبتغون إلى ربهم الوسيلة", "ويرجون رحمته", "ويخافون عذابه"]
    assert all(x[4] for x in got)


def test_an_ayah_read_aloud_is_not_the_matn_of_a_book():
    from wahy.features.study.document import build
    from wahy.features.study.export import html, text
    from wahy.features.study.layout import cut_pieces
    from wahy.features.study.listen import Heard
    from wahy.features.study.outline import Section
    from wahy.features.study.quotes import Quote
    heard = [Heard(w, k, k + 1) for k, w in enumerate("مالك يوم الدين قال المصنف وجوب الصوم ثابت".split())]
    sections = [Section(0, 8, "matn", 1, "قراءة", "machine")]
    pieces = cut_pieces(heard, sections)
    layout = [{"marks": {"0": ["{{"], "3": ["}}", ".", "\n", "{{"], "8": ["}}", "."]}, "match": 1, "changed": [], "model": "x"}]
    q = Quote("q", 0, 3, "quran", "u", "[الفاتحة: 4]", [], True, 1, "مالك يوم الدين", "مَالِكِ يَوْمِ الدِّينِ", True, [])
    doc = build(heard, sections, pieces, layout, quotes=[q], maybe=[], doubts=[])
    assert [b["type"] for b in doc["blocks"]] == ["heading", "para", "matn"]
    assert "﴿مَالِكِ يَوْمِ الدِّينِ﴾" in html(doc) and "﴿مَالِكِ يَوْمِ الدِّينِ﴾" in text(doc)


def test_a_cut_off_outline_is_asked_again_and_never_becomes_an_empty_one():
    from wahy.core.ai.gemini import GeminiText
    from wahy.core.ai.types import AiError
    from wahy.features.study.listen import Heard
    from wahy.features.study.outline import make_outline
    heard = [Heard(w, k, k + 1) for k, w in enumerate("الحمد لله رب العالمين".split())]
    good = '{"sections":[{"start":0,"kind":"sharh","level":1,"title":"المقدمة"}]}'

    class Models:
        def __init__(self, *replies):
            self.replies, self.avoided = list(replies), []

        def ask(self, role, *, avoid, **_):
            self.avoided.append(set(avoid))
            text, complete = self.replies.pop(0)
            return GeminiText(text, complete, "STOP", f"m{len(self.avoided)}", 1, 1)

    models = Models((good[:40], False), ('{"sections":[]}', True), (good, True))
    assert make_outline(heard, models)[0].title == "المقدمة"
    assert models.avoided == [set(), {"m1"}, {"m1", "m2"}]
    with pytest.raises(AiError, match="continue"):
        make_outline(heard, Models(*[(good[:40], False)] * 3))


def test_a_loose_spelling_alone_does_not_pull_a_word_into_an_ayah():
    from wahy.features.study.quotes import _stretches
    heard, book = "علما فلا يعزب عنه مثقال ذرة".split(), "عالم الغيب لا يعزب عنه مثقال ذرة".split()
    [(lo, hi, blo, bhi, _)] = _stretches(list(enumerate(heard)), book, True)
    assert " ".join(heard[lo:hi]) == "فلا يعزب عنه مثقال ذرة" and " ".join(book[blo:bhi]) == "لا يعزب عنه مثقال ذرة"


def test_a_line_waits_for_its_sentence_to_end_or_is_cut_at_a_comma():
    from wahy.features.study.listen import Heard
    def cut(words):
        return sentence_lines([Heard(w, k, k + 1) for k, w in enumerate(words)])
    assert cut(["كلمة"] * 29 + ["ورحمه."] + ["ثم"] * 9) == [(0, 30), (30, 39)]
    assert cut(["كلمة"] * 19 + ["كذا،"] + ["كلمة"] * 40)[0] == (0, 20)
    long = cut(["كلمة"] * 200)
    assert long[0] == (0, 26) and long[-1][1] == 200 and all(a[1] == b[0] for a, b in zip(long, long[1:], strict=False))


def test_without_whisper_one_listener_is_not_counted_as_two():
    from wahy.features.study.doubts import find_doubts
    from wahy.features.study.listen import Heard
    words, b = "فلا يجوز له ذلك الأمر العظيم".split(), "فلا يجب له ذلك الشيء الكبير".split()
    heard = [Heard(w, k, k + 1, w == b[k], w == b[k]) for k, w in enumerate(words)]
    assert [(words[d.i], d.kind) for d in find_doubts(heard, None, b)] == [("يجوز", "ruling")]
    words, b = "تقول لا تنتقب المرأة".split(), "تقول لا تلتثم المرأة".split()
    heard = [Heard(w, k, k + 1, w == b[k], w == b[k]) for k, w in enumerate(words)]
    assert find_doubts(heard, None, b) == [] and [d.kind for d in find_doubts(heard, b, b)] == ["two"]


def test_a_long_part_is_divided_and_keeps_its_title():
    from wahy.core.ai.gemini import GeminiText
    from wahy.features.study.listen import Heard
    from wahy.features.study.outline import make_outline
    heard = [Heard("كلمة." if k % 10 == 9 else "كلمة", k, k + 1) for k in range(2000)]
    whole = '[{"start":0,"kind":"aside","level":1,"title":"المقدمة"},{"start":10,"kind":"sharh","level":1,"title":"الشرح"}]'
    part = '[{"start":0,"title":"الأول"},{"start":50,"title":"الثاني","kind":"matn"},{"start":120,"title":"الثالث","level":3}]'

    class Models:
        def __init__(self, *replies):
            self.replies = list(replies)

        def ask(self, *_a, **_k):
            return GeminiText(*self.replies.pop(0), "STOP", "m", 1, 1)

    got = make_outline(heard, Models((whole, True), (part, True)))
    assert [(s.i, s.j, s.level, s.title) for s in got] == [
        (0, 100, 1, "المقدمة"), (100, 600, 1, "الشرح"), (600, 1300, 2, "الثاني"), (1300, 2000, 2, "الثالث")]
    assert {s.kind for s in got[1:]} == {"sharh"}
    kept = make_outline(heard, Models((whole, True), *[("[", False)] * 3))
    assert [s.title for s in kept] == ["المقدمة", "الشرح"]


def test_the_two_halves_of_a_printed_verse_are_one_line_whatever_the_model_wrote():
    from wahy.features.study.document import build
    from wahy.features.study.layout import cut_pieces
    from wahy.features.study.listen import Heard
    from wahy.features.study.matn import MatnBook
    from wahy.features.study.outline import Section
    heard = [Heard(w, k, k + 1) for k, w in enumerate(
        "فلله كل الحمد والمجد والثناء فمن أجل ذا كل إلى الله يقصد تسبحه الأملاك والأرض والسماء".split())]
    book = MatnBook("فَلِلَّهِ كُلُّ الْحَمْدِ وَالْمَجْدِ وَالثَّنَا *** فَمِنْ أَجْلِ ذَا كُلٌّ إِلَى اللهِ يَقْصِدُ\n"
                    "تُسَبِّحُهُ الْأَمْلَاكُ وَالْأَرْضُ وَالسَّمَا *** وَكُلُّ جَمِيعِ الْخَلْقِ حَقًّا وَتَحْمَدُ")
    n, sections = len(heard), [Section(0, len(heard), "matn", 1, "قراءة", "machine")]
    layout = [{"marks": {"0": ["{{"], "5": ["\n"], "12": ["\n"], str(n): ["}}"]}, "match": 1, "changed": [], "model": "x"}]
    doc = build(heard, sections, cut_pieces(heard, sections), layout, quotes=[], maybe=[], doubts=[], book=book)
    lines = [b["printed"]["lines"] for b in doc["blocks"] if b["type"] == "matn"]
    assert [len(x[0]) for x in lines] == [2, 1]
    assert lines[0][0][0].endswith("وَالثَّنَا") and lines[1][0][0].endswith("وَالسَّمَا")
    # what the pasted book does not have is the sheikh's own talk; without a book it stays marked as read
    other = [Heard(w, 99, 99) for w in "ونبدأ الآن بقراءة هذه المنظومة التي تنشر لأول مرة".split()]
    layout[0]["marks"][str(n)] = ["\n"]
    layout[0]["marks"][str(n + 9)] = ["}}"]
    all_words, sections = heard + other, [Section(0, n + 9, "matn", 1, "قراءة", "machine")]
    for given, last in ((book, "para"), (None, "matn")):
        doc = build(all_words, sections, cut_pieces(all_words, sections), layout, quotes=[], maybe=[], doubts=[], book=given)
        assert doc["blocks"][-1]["type"] == last


def _sections_page(texts, sections, marks):
    from wahy.features.study.document import build
    from wahy.features.study.layout import cut_pieces
    from wahy.features.study.listen import Heard
    heard = [Heard(w, k, k + 1) for k, w in enumerate(texts.split())]
    pieces = cut_pieces(heard, sections)
    layouts = [{"marks": {}, "match": 1, "changed": [], "model": "x", **m} for m in marks]
    return build(heard, sections, pieces, layouts, quotes=[], maybe=[], doubts=[])


def test_a_heading_never_stands_in_the_middle_of_a_sentence():
    from wahy.features.study.outline import Section
    text = "فقراءتها ركن من أركان الصلاة في كل ركعة. ومن الدروس أن فيها أقسام الناس الثلاثة كما سيأتي."
    n = len(text.split())
    doc = _sections_page(text, [Section(0, 7, "sharh", 1, "أ", "machine"), Section(7, n, "sharh", 1, "ب", "machine")],
                [{"marks": {"7": ["."]}}, {}])
    assert [(b["title"], b["i"]) for b in doc["blocks"] if b["type"] == "heading"] == [("أ", 0), ("ب", 8)]
    assert doc["words"][6][2] == ""                       # the false full stop at the old place is gone


def test_a_few_read_lines_and_their_explanation_share_one_heading():
    from wahy.features.study.outline import Section
    text = "وواجب وهو المنذور ونحوه. طيب بدأ الشيخ بذكر أنواع الصوم."
    n = len(text.split())
    def titles(level):
        doc = _sections_page(text, [Section(0, 4, "matn", level, "قراءة", "machine"), Section(4, n, "sharh", 2, "شرح", "machine")], [{}, {}])
        return [(b["title"], b["i"]) for b in doc["blocks"] if b["type"] == "heading"]
    assert titles(2) == [("شرح", 0)]
    assert titles(1) == [("قراءة", 0), ("شرح", 4)]        # the title of a whole chapter stays


def test_the_reading_check_goes_part_by_part_and_joins_the_same_place():
    from types import SimpleNamespace

    from wahy.features.study.doubts import read_for_suspects
    from wahy.features.study.listen import Heard
    heard = [Heard(f"كلمة{'ابتثجحخدذر'[k % 10]}{'سشصضطظعغفق'[k // 10 % 10]}{'كلمنه'[k // 100 % 5]}", k, k + 1) for k in range(300)]
    asked = []

    class Models:
        def ask(self, role, *, prompt, **_):
            asked.append(role)
            line = next((x for x in prompt.split("\n") if heard[150].w in x), None)
            row = f'[{{"line":{line.split(":")[0]},"word":"{heard[150].w}","why":"لعلها غيرها"}}]' if line else "[]"
            return SimpleNamespace(text=row)

    assert read_for_suspects(heard, Models(), part=100) == [{"i": 150, "why": "لعلها غيرها"}]
    assert sorted(asked) == ["proof", "proof", "proof", "reader"]


def test_a_wall_of_text_is_laid_out_again_by_another_model():
    from types import SimpleNamespace

    from wahy.features.study.layout import Piece, lay_out
    from wahy.features.study.listen import Heard
    words = [f"كلمة{'ابتثجحخدذر'[k % 10]}{'سشصضطظعغفق'[k // 10]}" for k in range(80)]
    used = []

    class Models:
        def ask(self, _role, *, avoid=(), **_):
            used.append(set(avoid))
            text = " ".join(words) if len(used) == 1 else " ".join(w + ("." if k % 20 == 19 else "") for k, w in enumerate(words))
            return SimpleNamespace(text=text, model=f"m{len(used)}")

    out = lay_out(Piece(0, 0, 80), [Heard(w, k, k + 1) for k, w in enumerate(words)], Models())
    assert out["model"] == "m2" and out["wall"] == 20 and used == [set(), {"m1"}]


def test_the_plain_text_marks_what_must_be_heard_and_what_was_not_found():
    from wahy.features.study.export import text
    doc = {"info": {}, "fixes": [], "quiet": [], "quotes": {}, "toc": [], "blocks": [
        {"id": "b0", "type": "para", "i": 0, "j": 6, "spans": [{"kind": "unmatched", "i": 3, "j": 6, "as": "hadith"}]}],
        "words": [[w, 0, "." if k == 5 else ""] for k, w in enumerate("وقد يصوم مكة من قال كذا".split())],
        "doubts": [{"i": 1, "kind": "reader", "state": "open"}, {"i": 5, "kind": "two", "state": "open"},
                   {"i": 0, "kind": "two", "state": "done"}]}
    assert text(doc).strip().endswith("وقد يصوم(؟) مكة «من قال كذا(؟)» [لم نجده في كتبنا].")


def test_exact_words_of_the_quran_are_an_ayah_never_a_hadith_or_a_books_words(tmp_path):
    import json

    from wahy.features.study.mushaf import Mushaf
    ayat = [(1, "الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ"), (4, "مَالِكِ يَوْمِ الدِّينِ"), (6, "اهْدِنَا الصِّرَاطَ الْمُسْتَقِيمَ"),
            (7, "صِرَاطَ الَّذِينَ أَنْعَمْتَ عَلَيْهِمْ")]
    rows = [{"s": 1, "a": a, "t": t, "surahName": "الفاتحة"} for a, t in ayat]
    rows += [{"s": 39, "a": 75, "t": "وَقِيلَ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ", "surahName": "الزمر"}]
    path = tmp_path / "corpus.json"
    path.write_text(json.dumps({"version": "2", "ayat": rows, "hadiths": []}, ensure_ascii=False), "utf-8")
    m = Mushaf(path)
    assert m.find("اهدنا الصراط المستقيم صراط الذين".split()).ref == "الفاتحة: 6-7"
    assert m.find("اهدنا الصراط القويم".split()) is None                       # one other word: not the Quran
    assert m.find("الحمد لله رب العالمين".split()) is None                     # said everywhere, in two places
    assert m.find("الحمد لله رب العالمين".split(), called_ayah=True).places == ["الزمر: 75"]
    assert Mushaf(None).find("مالك يوم الدين".split()) is None

    heard = [Heard(w, k, k + 1) for k, w in enumerate("قال اهدنا الصراط المستقيم صراط الذين أنعمت عليهم ثم مالك يوم الدين".split())]
    text = "اهدنا الصراط المستقيم صراط الذين أنعمت عليهم"
    f = [{"wordStartIdx": 1, "wordEndIdx": 7, "sourceType": "HADITH", "unitId": "Muslim:878", "displayRef": "صحيح مسلم (878)",
          "canonicalText": text, "confidenceBand": "VERIFIED", "confidence": 0.9}]
    marks = [{"kind": "matn", "i": 9, "j": 12}, {"kind": "bold", "i": 0, "j": 1}]
    quotes, _ = judge(f, engine_words(heard), set(), {}, NoGradings(), m, marks)
    assert [(q.type, q.ref, q.i, q.j, q.as_book) for q in quotes] == [
        ("quran", "الفاتحة: 6-7", 1, 8, True), ("quran", "الفاتحة: 4", 9, 12, True)]


def test_engine_v7s_answers_on_the_page():
    said = engine_words(heard("وما على الرسول إلا البلاغ يا إخوة المبين"))
    book = "وَمَا عَلَى الرَّسُولِ إِلَّا الْبَلَاغُ الْمُبِينُ"
    f = finding(0, 5, book, type="QURAN", band="AMBIGUOUS", ref="النور: 54", segments=[[0, 5], [7, 8]])
    f["canonicalSegments"] = ["وَمَا عَلَى الرَّسُولِ إِلَّا الْبَلَاغُ", "الْمُبِينُ"]
    assert judge([f], said, set(), {}, NoGradings())[0] == []                       # an older engine cannot tell the places apart
    quotes, _ = judge([{**f, "probability": 0.9}], said, set(), {}, NoGradings())   # the same words stand in several places
    assert [(q.i, q.j, q.verified) for q in quotes] == [(0, 5, True)]               # and one word alone is not a quote
    assert judge([{**f, "probability": 0.2, "needsCheck": True}], said, set(), {}, NoGradings())[0] == []


def test_gradings_that_came_with_the_merged_books():
    said = engine_words(heard("ليس من البر الصيام في السفر"))
    f = [finding(0, 6, "لَيْسَ مِنَ الْبِرِّ الصِّيَامُ فِي السَّفَرِ", band="VERIFIED", ref="سنن أبي داود (2407)")]
    units = {"AbiDawud:1": {"words": ["ليس"], "full": None, "grades": [{"by": "الألباني", "grade": "Sahih"}]}}
    none = SimpleNamespace(of=lambda unit, text: [])
    grade = judge(f, said, set(), units, none)[0][0].gradings[0]
    assert (grade["grade"], grade["by"], grade["work"], grade["number"]) == ("صحيح", "الألباني", "سنن أبي داود", "2407")


def test_a_verse_inside_a_hadith_is_a_verse():
    said = engine_words(heard("إن الحمد لله نحمده ونستعينه ونستغفره يا أيها الناس اتقوا ربكم أما بعد فإن أصدق الحديث كتاب الله"))
    hadith = "إن الحمد لله نحمده ونستعينه ونستغفره يا أيها الناس اتقوا ربكم أما بعد فإن أصدق الحديث كتاب الله"
    around = finding(0, len(said.words), hadith, band="VERIFIED")
    verse = finding(6, 11, "يَا أَيُّهَا النَّاسُ اتَّقُوا رَبَّكُمُ", type="QURAN", band="VERIFIED", ref="النساء: 1")
    quotes, _ = judge([around, verse], said, set(), {}, NoGradings())
    assert [(q.type, q.i, q.j) for q in quotes] == [("hadith", 0, 6), ("quran", 6, 11), ("hadith", 11, len(said.words))]
    assert quotes[2].book.startswith("أما بعد") and len({q.id for q in quotes}) == 3


def test_a_short_verse_the_engine_left_inside_its_hadith(tmp_path):
    import json

    from wahy.features.study.mushaf import Mushaf
    path = tmp_path / "corpus.json"
    rows = [{"s": 1, "a": 4, "t": "مَالِكِ يَوْمِ الدِّينِ", "surahName": "الفاتحة"}]
    path.write_text(json.dumps({"version": "2", "ayat": rows, "hadiths": []}, ensure_ascii=False), "utf-8")
    text = "قسمت الصلاة بيني فإذا قال العبد مالك يوم الدين قال مجدني عبدي وفوض"
    f = finding(0, 13, text, band="VERIFIED", ref="صحيح مسلم (878)")
    f["embeddedQuran"] = [{"tStart": 6, "tEnd": 9, "displayRef": "الفاتحة: 4"}]
    quotes, _ = judge([f], engine_words(heard(text)), set(), {}, NoGradings(), Mushaf(path))
    assert [(q.type, q.i, q.j) for q in quotes] == [("hadith", 0, 6), ("quran", 6, 9), ("hadith", 9, 13)]
