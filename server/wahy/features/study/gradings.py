"""What scholars said about a hadith: only gradings printed with a scholar's name and a book, never a model's opinion.

    gradings = Gradings(settings.data_dir / "corpora" / "downloads" / "open_hadith_data_v1.1.0.zip")
    gradings.of("AbiDawud:2407", full_text)       # [{"grade": "صحيح", "by": "الألباني", "work": "سنن أبي داود", …}]

A grade is attached only when the row's own text holds this hadith (numbers differ between printings), and only from
graders whose rows can be trusted: a check of the data found four names whose grades were copies of al-Albani's, so those
are not shown. No file, no row, no match: an empty list, which the page shows as "لم نجد حكمًا".
"""

from __future__ import annotations

import json
import logging
import re
import threading
import zipfile
from pathlib import Path
from typing import Any

from wahy.features.study.text import matcher, norm

log = logging.getLogger("wahy.study")

SAHIHAYN = {"Bukhari": "صحيح البخاري", "Muslim": "صحيح مسلم"}
BOOKS = {"AbiDawud": ("abudawud", "سنن أبي داود"), "AbuDawud": ("abudawud", "سنن أبي داود"),
         "Tirmidhi": ("tirmidhi", "جامع الترمذي"), "Nasai": ("nasai", "سنن النسائي"),
         "IbnMajah": ("ibnmajah", "سنن ابن ماجه")}
GRADERS = {"Al-Albani": "الألباني", "Darussalam": "طبعة دار السلام"}
# the wordings of the data, word by word; a wording with any other word is shown exactly as it is printed
_TERMS = {"sahih": "صحيح", "hasan": "حسن", "da'if": "ضعيف", "maudu'": "موضوع", "munkar": "منكر", "shadh": "شاذ",
          "jiddan": "جدا", "mutawatir": "متواتر", "maqtu'": "مقطوع", "mauquf": "موقوف", "marfu'": "مرفوع",
          "mursal": "مرسل"}
_SPELLINGS = (("in chain", "isnad"), ("li ghairih", "lighairih"), ("da if", "da'if"), ("da,if", "da'if"),
              ("daif", "da'if"), ("maudu (fabricated)", "maudu'"), ("mawdu' (fabricated)", "maudu'"),
              ("mawdu'", "maudu'"), ("da'if (weak)", "da'if"))
# the spellings of the second source of gradings (data/v6/hadiths.json), whole wordings and then parts of them
_WHOLE = {"sahih - agreed upon": "صحيح، متفق عليه", "sahih - bukhari and muslim": "صحيح، متفق عليه",
          "sahih muslim": "في صحيح مسلم", "sahih bukhari": "في صحيح البخاري"}
_PARTS = ((r"\bvery (da'if( isnad)?)", r"\1 jiddan"), (r"\b(isnaad|sanad)\b", "isnad"), (r"\blighairihi\b", "lighairih"),
          (r"\bmawdu\b(?!')", "maudu'"), (r"\bmaqtu\b(?!')", "maqtu'"), (r"\bmuquf\b", "mauquf"),
          (r"^(sahih|hasan) hadith$", r"\1"))
_WEAK = re.compile("ضعيف|موضوع|منكر|شاذ|باطل|da'if|maudu|mawdu|munkar|shadh", re.I)


def arabic_grade(raw: str) -> str:
    """The grade in Arabic when every word of it is known, else the printed wording."""
    text = re.sub("[’`‘]", "'", raw).strip(" .,").lower()
    for old, new in _SPELLINGS:
        text = text.replace(old, new)
    text = re.sub(r"\bmaudu(?!')", "maudu'", text)
    if text in _WHOLE:
        return _WHOLE[text]
    numbered = re.fullmatch(r"(?:sahih bukhari \((\d+)\))?,? ?(?:sahih muslim \((\d+)\))?", text)
    if text and numbered:
        books = zip(SAHIHAYN.values(), numbered.groups(), strict=True)
        return "في " + " و".join(f"{name} ({n})" for name, n in books if n)
    for old, new in _PARTS[1:] + _PARTS[:1]:
        text = re.sub(old, new, text)
    chain, other = "isnad" in text, "lighairih" in text
    words = [w for w in re.split(r"[\s,]+", text.replace("isnad", "").replace("lighairih", "")) if w]
    if not words or any(w not in _TERMS for w in words):
        return raw.strip()
    out = " ".join(_TERMS[w] for w in dict.fromkeys(words))
    if out == "حسن صحيح" or not (chain or other):
        return out
    if chain and out.endswith(" جدا"):
        return f"{out.removesuffix(' جدا')} الإسناد جدا"
    return f"{out} الإسناد" if chain else f"{out} لغيره"


def in_books(grade: dict[str, str], ref: str) -> dict[str, Any]:
    """A grading that came with the hadith's text in the merged books, as `Gradings.of` gives them. `ref`: «سنن أبي داود (6)»."""
    work, _, number = ref.rstrip(")").partition(" (")
    return {"grade": arabic_grade(grade["grade"]), "raw": grade["grade"], "by": grade["by"], "work": work, "number": number,
            "source": "merged books"}


def is_weak(gradings: list[dict[str, Any]]) -> bool:
    """Some named scholar graded it weak (or worse)."""
    return any(_WEAK.search(g["grade"]) for g in gradings)


def in_sahihayn(refs: list[str]) -> bool:
    return any(name in ref for ref in refs for name in SAHIHAYN.values())


class Gradings:
    def __init__(self, path: Path):
        self.path = path
        self._books: dict[str, dict[str, tuple[str, str]]] = {}
        self._lock = threading.Lock()

    def of(self, unit_id: str, text: str) -> list[dict[str, Any]]:
        parts = [p for p in unit_id.split(":") if p != "OHD"]
        if len(parts) < 2 or parts[0] not in BOOKS:
            return []
        file, work = BOOKS[parts[0]]
        raw, row_text = self._book(file).get(parts[1], ("", ""))
        found = re.match(r"\s*(.*?)\s*\(([^)]*)\)\s*$", raw)
        if not found or found[2] not in GRADERS:
            return []
        wanted = norm(text)
        same = sum(m.size for m in matcher(norm(row_text), wanted).get_matching_blocks())
        if not wanted or same / len(wanted) < 0.7:
            return []
        return [{"grade": arabic_grade(found[1]), "raw": raw, "by": GRADERS[found[2]], "work": work, "number": parts[1],
                 "source": "Open Hadith Data"}]

    def _book(self, name: str) -> dict[str, tuple[str, str]]:
        with self._lock:
            if name not in self._books:
                self._books[name] = self._read(name)
            return self._books[name]

    def _read(self, name: str) -> dict[str, tuple[str, str]]:
        try:
            with zipfile.ZipFile(self.path) as z:
                data = json.loads(z.read(f"{name}.json"))
        except (OSError, KeyError, ValueError, zipfile.BadZipFile) as e:
            log.info("no gradings for %s: %s", name, e)
            return {}
        rows = [h for book in data.get("books", []) for h in book.get("hadiths", [])]
        return {str(h.get("hadith_number")): (h.get("grade_en") or "", h.get("text_ar") or "")
                for h in rows if h.get("grade_en")}
