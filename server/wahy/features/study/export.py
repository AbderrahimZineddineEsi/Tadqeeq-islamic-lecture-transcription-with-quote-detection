"""The study page outside the app: an A4 PDF, one HTML file, a file Word opens, or plain text.

    body, mime = make(doc, "pdf")
    html(doc, printing=True)               # the A4 page itself; the browser's "save as PDF" gives the same file

Paper can't be tapped, so what the app shows on a tap becomes numbered notes at the end: the place of each quote, its
grading with the scholar's name, and where the sheikh's wording differs from the book. The machine-made notice is at the
top of every form.
"""

from __future__ import annotations

import base64
import html as h
import os
import shutil
import subprocess
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from wahy.core.settings import REPO_ROOT
from wahy.features.study.text import clock

NOTICE = ("تفريغ آلي لم يراجعه إنسان. الكلام كلام الشيخ كما سمعته الآلة، والعناوين وعلامات الترقيم وتقسيم الفقرات من عمل "
          "الآلة. المواضع المعلَّمة تحتاج سماعًا، وقد يوجد خطأ لم يُعلَّم.")
TEXT_SIGNS = "(؟) بعد الكلمة: تحتاج سماعًا."
MATN_NOTE = "المتن كما قُرئ في الدرس، غير مقابل على نسخة."
KIND_LABEL = {"question": "السؤال", "answer": "الجواب"}
BROWSERS = ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave", "microsoft-edge", "chrome")


class NoPdf(RuntimeError):
    """No browser on this computer can write the PDF."""


def make(doc: dict[str, Any], form: str) -> tuple[bytes, str]:
    if form == "pdf":
        return pdf(html(doc, printing=True)), "application/pdf"
    if form == "txt":
        return text(doc).encode("utf-8"), "text/plain; charset=utf-8"
    if form == "doc":
        return html(doc, printing=True, word=True).encode("utf-8"), "application/msword"
    return html(doc).encode("utf-8"), "text/html; charset=utf-8"


# ---- the words of a block, with the owner's corrections -----------------------------------------------------------


def runs(block: dict[str, Any]) -> Iterator[tuple[int, int, dict[str, Any] | None]]:
    """The block cut at its spans: (first word, last+1, the span or None)."""
    at = block["i"]
    for s in block["spans"]:
        if s["kind"] == "half":
            continue
        if s["i"] > at:
            yield at, s["i"], None
        yield s["i"], s["j"], s
        at = s["j"]
    if at < block["j"]:
        yield at, block["j"], None


class _Text:
    def __init__(self, doc: dict[str, Any]):
        self.words = doc["words"]
        self.fixes = {f["i"]: f for f in doc["fixes"]}
        self.covered = {k for f in doc["fixes"] for k in range(f["i"] + 1, f["j"])}
        self.quiet = set(doc["quiet"])

    def of(self, i: int, j: int, *, last_mark: bool = True) -> str:
        """The words [i, j) as they should be read. `last_mark=False` leaves out the punctuation after the last one."""
        out = []
        for k in range(i, j):
            if k in self.covered or (k in self.quiet and k not in self.fixes):
                continue
            fix = self.fixes.get(k)
            word = fix["text"] if fix else self.words[k][0]
            end = fix["j"] - 1 if fix else k
            mark = self.words[end][2] if end < j - 1 or last_mark else ""
            out.append(word + mark)
        return " ".join(out)

    def mark(self, j: int) -> str:
        return self.words[j - 1][2]


def reference(q: dict[str, Any]) -> str:
    return q["ref"].strip("[]")


def quote_note(q: dict[str, Any]) -> str:
    """Everything we can say about one quote, in one line."""
    parts = [reference(q)]
    if q["places"]:
        parts.append("ومواضع أخرى: " + "، ".join(q["places"][:5]))
    if q["type"] == "hadith":
        if q["sahihayn"]:
            parts.append("في الصحيحين أو أحدهما")
        elif q["gradings"]:
            parts.append("؛ ".join(dict.fromkeys(f"{g['grade']} ({g['by']}، {g['work']} {g['number']})" for g in q["gradings"])))
        else:
            parts.append("لم نجد له حكمًا في مصادرنا")
    if q["differs"]:
        said = [_difference(d) for d in q["differs"][:6]]
        parts.append("الفروق: " + "، ".join(said))
    return ". ".join(parts) + "."


def _difference(d: dict[str, Any]) -> str:
    if not d["book"]:
        return f"سُمع «{d['heard']}» وليس في الكتاب"
    if not d["heard"]:
        return f"في الكتاب «{d['book']}» ولم يُسمع"
    return f"سُمع «{d['heard']}» وفي الكتاب «{d['book']}»"


# ---- HTML -----------------------------------------------------------------------------------------------------------


def html(doc: dict[str, Any], *, printing: bool = False, word: bool = False) -> str:
    t, notes, body = _Text(doc), [], []
    doubts = {d["i"] for d in doc["doubts"] if d["state"] == "open" and d["kind"] != "skipped"}
    info = doc["info"]

    def words(i: int, j: int, *, last_mark: bool = True) -> str:
        """Escaped text, with the places to hear marked."""
        out, at = [], i
        for d in sorted(k for k in doubts if i <= k < j):
            out += [h.escape(t.of(at, d))] if d > at else []
            out.append(f'<span class="doubt">{h.escape(t.of(d, d + 1, last_mark=d + 1 < j or last_mark))}</span>')
            at = d + 1
        if at < j:
            out.append(h.escape(t.of(at, j, last_mark=last_mark)))
        return " ".join(x for x in out if x)

    def run(i: int, j: int, s: dict[str, Any] | None) -> str:
        end = h.escape(t.mark(j))
        if s is None:
            return words(i, j)
        if s["kind"] == "quote":
            q = doc["quotes"][s["ref"]]
            if (i, j) != (q["i"], q["j"]) and not q["as_book"]:
                sign = f"<sup>{_note(notes, q)}</sup>" if j == q["j"] else ""
                return f'<span class="hadith">{words(i, j, last_mark=False)}</span>{sign}{end}'
            if q["as_book"]:
                if i != q["i"]:                         # the ayah was written whole where it began
                    return ""
                sign = f'<sup>{_note(notes, q)}</sup>' if q["differs"] else ""
                return (f'<span class="ayah">﴿{h.escape(q["book"])}﴾</span> <span class="ref">[{h.escape(reference(q))}]</span>'
                        f"{sign}{end}")
            look = "ayah" if q["type"] == "quran" else "hadith"
            return f'<span class="{look}">«{words(i, j, last_mark=False)}»</span><sup>{_note(notes, q)}</sup>{end}'
        if s["kind"] == "unmatched":
            return f'«{words(i, j, last_mark=False)}»<sup class="un">؟</sup>{end}'
        if s["kind"] == "matn":
            return f'<span class="matn">({words(i, j, last_mark=False)})</span>{end}'
        return f"<b>{words(i, j)}</b>"

    in_list = False
    for b in doc["blocks"]:
        if (b["type"] == "item") != in_list:
            body.append("</ul>" if in_list else "<ul>")
            in_list = not in_list
        if b["type"] == "heading":
            tag = "" if b["basis"] == "owner" else '<small class="auto">عنوان آلي</small>'
            body.append(f'<h{b["level"] + 1} id="{b["id"]}">{h.escape(b["title"])} {tag}</h{b["level"] + 1}>')
            continue
        time = f'<time>{clock(doc["words"][b["i"]][1])}</time>'
        if b["type"] == "matn":
            inner = " ".join(x for x in (run(i, j, s if s and s["kind"] != "matn" else None) for i, j, s in runs(b)) if x)
            body.append(_matn(b, t, time, inner))
            continue
        halves = [s["i"] for s in b["spans"] if s["kind"] == "half"]
        inner = " ".join(x for x in (run(*r) for r in runs(b)) if x)
        if b.get("verse") and halves:
            m = halves[0]
            body.append(f'<p class="verse">{time}<span>{h.escape(t.of(b["i"], m))}</span><span>{h.escape(t.of(m, b["j"]))}</span></p>')
            continue
        label = f'<b class="who">{KIND_LABEL[b["type"]]}:</b> ' if b["type"] in KIND_LABEL else ""
        tag = "li" if b["type"] == "item" else "p"
        body.append(f'<{tag} class="{b["type"]}">{time}{label}{inner}</{tag}>')
    if in_list:
        body.append("</ul>")
    toc = "".join(f'<li class="l{x["level"]}"><a href="#{x["id"]}">{h.escape(x["title"])}</a> <i>{clock(x["t"])}</i></li>'
                  for x in doc["toc"] if x["kind"] != "matn")
    listed = "".join(f"<li>{h.escape(n)}</li>" for n in notes)
    places = "".join(
        f'<li><i>{clock(d["t"])}</i> … {h.escape(t.of(max(0, d["i"] - 5), d["i"]))} <span class="doubt">'
        f'{h.escape(t.of(d["i"], d["i"] + 1))}</span> {h.escape(t.of(d["i"] + 1, min(len(doc["words"]), d["i"] + 5)))} …'
        f'{" (" + h.escape(d["why"]) + ")" if d["why"] else ""}</li>'
        for d in doc["doubts"] if d["state"] == "open")
    source = f'<p class="src">{h.escape(info["url"])}</p>' if info.get("url") else ""
    return f"""<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{h.escape(info.get("title") or "تفريغ")}</title>
<style>{_fonts() if not word else ""}{CSS}{PRINT_CSS if printing else SCREEN_CSS}</style></head><body>
<header><h1>{h.escape(info.get("title") or "تفريغ")}</h1><p class="sheikh">{h.escape(info.get("sheikh") or "")}</p>{source}
<p class="notice">{NOTICE}</p></header>
<nav><h2>المحتويات</h2><ol>{toc}</ol></nav><main>{"".join(body)}</main>
<section class="notes"><h2>تخريج الآيات والأحاديث</h2><ol>{listed}</ol></section>
<section class="notes"><h2>مواضع تحتاج سماعًا</h2><ol>{places or "<li>لا يوجد</li>"}</ol></section></body></html>"""


def _note(notes: list[str], q: dict[str, Any]) -> int:
    note = quote_note(q)
    if note not in notes:
        notes.append(note)
    return notes.index(note) + 1


def _matn(b: dict[str, Any], t: _Text, time: str, marked: str) -> str:
    """`marked`: the block's words with its quotes and marks, as HTML."""
    intro = t.of(b["i"], b["i"] + b.get("intro", 0)) + " " if b.get("intro") else ""
    printed = b.get("printed")
    if printed:
        lines = "".join(
            f'<div class="verse"><span>{h.escape(x[0])}</span><span>{h.escape(x[1])}</span></div>' if len(x) == 2
            else f"<div>{h.escape(x[0])}</div>" for x in printed["lines"])
        return f'<div class="matnblock">{time}{h.escape(intro)}{lines}</div>'
    halves = [s["i"] for s in b["spans"] if s["kind"] == "half"]
    start = b["i"] + b.get("intro", 0)
    if len(halves) == 1:
        inner = (f'<div class="verse"><span>{h.escape(t.of(start, halves[0]))}</span>'
                 f'<span>{h.escape(t.of(halves[0], b["j"]))}</span></div>')
    else:
        intro, inner = "", marked
    note = f"<small>{MATN_NOTE}</small>" if b.get("last") else ""
    return f'<div class="matnblock">{time}{h.escape(intro)}{inner}{note}</div>'


CSS = """
:root{--ink:#1d1b16;--soft:#6b6558;--matn:#8a2b1d;--ayah:#1b6b3a;--hadith:#1f4e8c;--line:#d9d3c4}
*{box-sizing:border-box}
body{font-family:Amiri,'Noto Naskh Arabic','Traditional Arabic',serif;color:var(--ink);line-height:1.9;margin:0;font-size:15pt}
h1{text-align:center;font-size:1.5em;margin:.2em 0}.sheikh{text-align:center;margin:0}.src{text-align:center;direction:ltr;font-size:.7em}
.notice{border:1px solid var(--line);border-radius:6px;padding:.4em .8em;font-size:.8em;color:var(--soft)}
h2,h3,h4{line-height:1.5;margin:1.1em 0 .3em;break-after:avoid}h2{font-size:1.25em;border-bottom:1px solid var(--line)}h3{font-size:1.12em}h4{font-size:1em}
.auto{font-size:.55em;font-weight:normal;color:var(--soft);border:1px solid var(--line);border-radius:4px;padding:0 .4em}
p,li{margin:.35em 0;text-align:justify;orphans:2;widows:2}time,i{font-style:normal;font-size:.62em;color:var(--soft);font-family:sans-serif}
time{margin-inline-end:.7em}.matn,.matnblock{color:var(--matn)}
.matnblock{font-weight:bold;border-inline-start:3px solid var(--matn);padding:.2em .8em;margin:.7em 0;break-inside:avoid-page}
.matnblock+.matnblock{margin-top:-.7em}
.matnblock small{display:block;font-weight:normal;font-size:.62em;color:var(--soft)}
.verse{display:flex;gap:2em;justify-content:center}.verse span{flex:1;text-align:center}
.ayah{color:var(--ayah)}.hadith{color:var(--hadith)}.ref{white-space:nowrap;font-size:.75em;color:var(--soft)}sup{font-size:.6em;color:var(--soft)}
.lead,.who{font-weight:bold}.doubt{border-bottom:1.5px dotted #b8860b}
nav ol{list-style:none}nav .l1{font-weight:600}nav ol,.notes ol{padding-inline-start:1.4em}nav li{margin:.1em 0}nav a{color:inherit;text-decoration:none}
nav .l2{margin-inline-start:1.2em}nav .l3{margin-inline-start:2.4em}.notes{font-size:.8em}
"""
PRINT_CSS = """
@page{size:A4;margin:18mm 17mm 18mm;@bottom-center{content:counter(page);font-size:9pt}}
body{font-size:13.5pt}nav{break-after:page}
"""
SCREEN_CSS = "body{max-width:46rem;margin:auto;padding:1.2rem}"


def _fonts() -> str:
    """Amiri from the built web app, inside the file, so the page looks the same on every computer."""
    out = []
    for weight in (400, 700):
        for subset in ("arabic",):
            found = sorted((REPO_ROOT / "web" / "dist" / "assets").glob(f"amiri-{subset}-{weight}-normal-*.woff2"))
            if found:
                data = base64.b64encode(found[0].read_bytes()).decode()
                out.append(f"@font-face{{font-family:Amiri;font-weight:{weight};"
                           f"src:url(data:font/woff2;base64,{data}) format('woff2')}}")
    return "".join(out)


# ---- PDF -----------------------------------------------------------------------------------------------------------


def find_browser() -> str | None:
    """A Chromium-family browser that can print without a window: WAHY_BROWSER, an installed one, or Playwright's."""
    chosen = os.environ.get("WAHY_BROWSER")
    if chosen:
        return chosen if Path(chosen).exists() else None
    for name in BROWSERS:
        path = shutil.which(name)
        if path:
            return path
    cache = Path.home() / ".cache" / "ms-playwright"
    for pattern in ("chromium_headless_shell-*/*/*headless*shell*", "chromium-*/chrome-linux*/chrome"):
        for path in sorted(cache.glob(pattern), reverse=True):
            if path.is_file() and os.access(path, os.X_OK):
                return str(path)
    return None


def pdf(page: str) -> bytes:
    browser = find_browser()
    if browser is None:
        raise NoPdf("no browser on the server can write the PDF: open the print page and choose “Save as PDF”")
    with tempfile.TemporaryDirectory() as tmp:
        source, out = Path(tmp) / "page.html", Path(tmp) / "page.pdf"
        source.write_text(page, "utf-8")
        run = subprocess.run([browser, "--headless", "--disable-gpu", "--no-sandbox", "--no-pdf-header-footer",
                              f"--user-data-dir={tmp}/profile", f"--print-to-pdf={out}", source.as_uri()],
                             capture_output=True, timeout=180, check=False)
        if not out.exists():
            raise NoPdf(f"the browser could not write the PDF: {run.stderr.decode(errors='replace')[-200:]}")
        return out.read_bytes()


# ---- plain text ----------------------------------------------------------------------------------------------------


def text(doc: dict[str, Any]) -> str:
    t = _Text(doc)
    info = doc["info"]
    doubts = sorted(d["i"] for d in doc["doubts"] if d["state"] == "open" and d["kind"] != "skipped")

    def words(i: int, j: int, *, last_mark: bool = True) -> str:
        """The words with (؟) after each one that should be heard again."""
        out, at = [], i
        for d in (k for k in doubts if i <= k < j):
            out.append(f"{t.of(at, d + 1, last_mark=False)}(؟){t.mark(d + 1) if d + 1 < j or last_mark else ''}")
            at = d + 1
        return " ".join(x for x in [*out, t.of(at, j, last_mark=last_mark) if at < j else ""] if x)

    out = [info.get("title") or "تفريغ", info.get("sheikh") or "", NOTICE, TEXT_SIGNS, ""]
    for b in doc["blocks"]:
        if b["type"] == "heading":
            out += ["", f"{'#' * b['level']} [{b['title']}]"]
            continue
        line = []
        for i, j, s in runs(b):
            kind = s["kind"] if s else ""
            q = doc["quotes"][s["ref"]] if s and kind == "quote" else None
            if q and q["as_book"]:
                if i == q["i"]:
                    line.append(f"﴿{q['book']}﴾ [{reference(q)}]{t.mark(j)}")
            elif q:
                whole = f" [{reference(q)}]" if j == q["j"] else ""
                line.append(f"«{words(i, j, last_mark=False)}»{whole}{t.mark(j)}")
            elif kind == "unmatched":
                line.append(f"«{words(i, j, last_mark=False)}» [لم نجده في كتبنا]{t.mark(j)}")
            elif kind == "matn":
                line.append(f"({words(i, j, last_mark=False)}){t.mark(j)}")
            else:
                line.append(words(i, j))
        start = {"matn": "المتن: ", "item": "- ", "question": "السؤال: ", "answer": "الجواب: "}.get(b["type"], "")
        out.append(f"[{clock(doc['words'][b['i']][1])}] {start}{' '.join(x for x in line if x)}")
    return "\n".join(out) + "\n"
