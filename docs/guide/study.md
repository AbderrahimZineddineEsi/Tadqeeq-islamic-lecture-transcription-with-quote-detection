# The written lesson (Tafrigh)

A link or a file goes in, a page to study from comes out: contents, the explained book (matn) and its explanation (sharh), quotes with
source and grading, a time on each paragraph, and the places that a person should hear again. In the app it is **Tafrigh** (`/study`); in
the code it is `features/study` on the server and in the web app.

Don't confuse it with `features/tafrigh`, the older one: it classifies the sentences of a finished transcript and is a tab of the lecture.
New work belongs in `study`.

It needs a Gemini key; the free plan is enough (an hour of lesson takes about 65 to 90 requests of each small model).

## The idea that makes it safe

**The page is marks over the heard words, never a text written by a model** ([ADR 0009](../adr/0009-study-tafrigh-points-at-the-heard-words.md)).
`doc.words` holds every heard word once, in order. A block says "words 40 to 95 are a paragraph", a span says "words 50 to 57 are a quote".
When a model lays out the text it copies it with marks between the words; code lines the copy up with the heard words, **keeps the marks and throws the
model's words away** (`layout.py`, `project`). `document.check` proves that nothing was lost, added or moved.
Keep to this in every change: a model may point, only a person may write.

## The steps (`pipeline.py`)

| Step | Does | File |
|---|---|---|
| audio | small mono sound | `audio.mp3` |
| listen | three listeners write down the same sound: Gemini on 1-minute clips (its text is used), another Gemini on 5-minute clips and Whisper (they vote; Whisper gives the times) | `clips/`, `a.json` |
| compare | votes; hears skipped places again; collects doubts | `heard.json`, `doubts.json` |
| outline | contents, one request over the whole lesson; titles are marked as machine-made | `outline.json` |
| layout | paragraphs, lists, matn, punctuation | `layout.json` |
| quotes | the app's engine finds quotes; `quotes.py` accepts only those with a second sign | `findings.json` |
| page | puts it together, no model | `doc.json` |

All in `data/study/<lecture id>/`. Each step saves its result, so a stopped lesson goes on where it was. "Do again" forgets one step and
those after it (`Pipeline.forget`). The user's work is separate: `review.json` (corrections, checked places, refused quotes, titles)
and `matn.txt` (a pasted book).

**The page is rebuilt from these files after every action** (`StudyService._review` → `Pipeline.build`), in well under a second. So a new
kind of user action is: a field in `Review`, a rule in `document.build`, a service method, a route. The commit `91da336` ("Not a quote")
does exactly this and is the best example to copy. Note that old `review.json` files lack your new field: give it a default.

## What the page may claim

- A verse is shown in the script of the mushaf only when it was found; differences from what was heard are listed.
- A hadith stays in the **sheikh's wording**, with the book's text beside it on a tap.
- A grading appears with the scholar and the book, or as "no grading found" (`gradings.py` leaves out four names whose data were copies).
- A mark "listen here" means doubt; an unmarked word can still be wrong, and the page says so.

How good human tafrighs are laid out, and the rules taken from them: [tafrigh/STRUCTURE.md](../tafrigh/STRUCTURE.md). Which listener makes
which errors (4 to 9 of 100 words, by lesson): [tafrigh/LISTENING.md](../tafrigh/LISTENING.md).

## Export

`export.py` makes one HTML page and from it the A4 PDF (with an installed Chromium or Chrome), a file that Word opens, and plain text.
What the app shows on a tap becomes numbered notes on paper.

## The web side

`doc.ts` (the page as types and pure functions), `Blocks.tsx` (draws blocks), `QuoteCard.tsx`, `SidePanels.tsx` (contents, quotes, places to
hear), `SelectionBar.tsx` (correct a word), `follow.ts` (the page follows the sound), `study.css`. Tests: `server/tests/study/` runs the whole
way with stand-ins for Gemini, Whisper and the engine; `StudyPage.test.tsx` on the web side.
