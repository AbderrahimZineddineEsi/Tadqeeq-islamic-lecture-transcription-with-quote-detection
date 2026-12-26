# What changed: engine v7, the new Laya and the new look

24 to 26 December 2026, branch `engine-v6`. This page says what is new, what the numbers are, what went wrong on the way
and how each part can be repeated.

## In short

| | before | now |
|---|---|---|
| Engine | v5 | **v7** (default). v5 and v6 stay in Settings, for comparing |
| Verses found in lectures it had never seen | 70% | **87%**, or 93% with the "please check" list |
| Hadiths found in the same lectures | 45% | **80%**, or 83% with the list |
| Hadith texts it knows | 39,700 | **51,949**, cleaned, with gradings and their sources |
| Laya | checked quotes when asked | new training; checks every finding, together with the engine |
| Written lesson (Tafrigh) | a list of tagged sentences | a page to read and print, that follows the sound |
| Look | many boxes and options at once | one calm design, light and dark, Arabic and English |
| Time of the engine for 1,000 words | v5: 573 ms | v7: 352 ms (1,313 before the rework); v5 now 88 ms |

## The final test

Eight lectures by eight speakers, 13,560 words, 122 verses and 83 hadiths. The rule for choosing the default was written
down before any result, and the test was run **once** ([the full output](final-test-2026-12-26.txt)).

| | Verses found | Shown verses that are real | Hadiths found | Shown hadiths that are real |
|---|---|---|---|---|
| v5 with its old books | 69.7% | **93.1%** | 44.6% | **88.5%** |
| v5 with the new books | 68.9% | 94.8% | 50.6% | 90.2% |
| v6 | 82.8% | 79.7% | 77.1% | 75.0% |
| v7 alone | 86.9% | 78.7% | 79.5% | 72.8% |
| **v7 + Laya, sure ones** | **86.9%** | 78.3% | **79.5%** | 80.9% |
| v7 + Laya, with "please check" | **92.6%** | 66.0% | **83.1%** | 68.0% |

How to read it:

- A quote counts as found when at least half of its words are marked. A mark counts as real when at least half of it is a quote.
- **The marks to compare with were made by two AI readers** (Claude Sonnet and Opus) who read the lectures without seeing any
  engine's answers. 21 disputed places were decided one by one, before any engine ran. No person has read them all.
- v7's lead over v5 is clear. Its lead over v6 is small, and with eight lectures it can partly be chance.
- The price: about 1 in 5 quotes shown as sure is not a quote. With v5 it was about 1 in 10. This was a choice: a missed verse
  is the worst mistake, and a wrong mark can be removed with one click.
- Of the 106 verses that v7 found, 93 carried exactly the number in the marks (v5: 78 of 85). Of the other 13, 5 are right (the marks
  name a range such as 33:70-71), 3 are words that stand in several places of the Quran, and 5 were wrong, wholly or in part.
- After the test the numbering was repaired (next section). The table shows the engine as it was tested, without the repair.
- These lectures must not be used to tune anything. A new claim needs new lectures.

## The whole Quran as a test

A test that needs no lecture and no reader: all 114 surahs as plain text go through the engine, and each of the 6,236 ayat must come
back under its own number (`scripts/engine_v6/quran_test.py`).

| | ayat found | under their own number |
|---|---|---|
| v7 as it was in the final test | 6,231 | 6,162 |
| **v7 now** | **6,233** | **6,233** |

The other three are «حم» and «والكتاب المبين» in ad-Dukhan and one the test counts wrongly (at-Tin 1, where the text includes the
basmala). Read this for what it is: clean text, one verse after the other. A lecture with misheard words is harder.

What was repaired: a long verse with gaps no longer beats two short ones recited one after the other; repeated verses (ar-Rahman) get
their own number; one-word verses («الرحمن») are trusted beside their neighbour; and «اهدنا الصراط المستقيم» is no longer lost to
the «صراط» after it. On 179,000 words of practice and training lectures this changed three places, all for the better: al-Fatiha 6
is found twice where it was missed, and «عباد مكرمون» has its right number.

One more repair came from the sample lecture: «الحمد لله رب العالمين» after "in the Opening of the Book" was shown as Yunus 10, which ends
with these words. Now a verse that is recited whole wins over the middle or end of another one. In the same lectures this changed two
places, both to the right number: «من الجنة والناس» is an-Nas 6, not Hud 119.

## Engine v7: how it works

1. **A tolerant search.** Every place in the lecture is compared with all verses and hadiths by words that sound or look alike,
   so misheard and misspelled quotes are found. It also keeps everything v5 finds.
2. **48 measurements** for each place: how much matches, how rare the words are, whether the speaker announced a quote.
3. **A trained decision**, one for verses and one for hadiths (`engine/models/v7/decision.json`). It learned from lectures in
   which every quote was marked, not from single verdicts.
4. **Verses first.** Word-for-word Quran is always taken. A verse inside a hadith keeps its own words when it is five words or
   longer; a shorter one is marked inside the hadith. Two verses that share a word: the surer one gets it.
5. **Laya's opinion.** The engine's certainty and Laya's are joined by a small formula
   (`server/wahy/features/verification/joint.json`). It decides "sure", "please check" or "not a quote". A machine can doubt a
   verse that the engine was sure of, but only a person can hide it.

Not in it: hadiths told only by their meaning. That is a second, separate engine (`scripts/engine_meaning/`), an experiment that
is not connected to the app. In its first test the right hadith was among its first three answers for 18 of 25 places, but it
could not tell right from wrong well enough.

## The hadith books

`data/v6/hadiths.json` joins the books of the app with fuller editions: 3,460 narrations of Sahih Muslim that were missing, 210
of Bulugh al-Maram, 1,358 texts of HadeethEnc. Compilers' notes ("رواه ...", "وفي الباب عن ...") are no longer searched as if
they were hadith. Gradings are copied from the named source, never written by a model, and four doubtful grader names were left
out. 106 texts known to be missing were not added.

## Laya

Laya reads a finding beside the text of the book and answers: a real quote or the speaker's own words, and is its start or end cut
off. The places come from 119,000 words of lectures and from 1,543 fatwas. Sonnet and Gemini Helium read them. An example was
kept when the readers agreed, or when a single reader and the engine agreed. The Laya in use learned from 5,931 examples, the last
trainings from 6,706. Everything ran on Kaggle's free graphics cards.

Two setups were trained, from the base model and on top of the last best model (r6), on the same data and measured on the same practice findings. The table shows the hadiths
that are found while 85, 90 or 95 of 100 shown ones are real:

| First comparison (v7 before its last training) | 85 | 90 | 95 |
|---|---|---|---|
| the engine alone | 66.3% | 60.7% | 44.4% |
| + the Laya before (r6) | 68.9% | 62.6% | 52.9% |
| + trained on from r6 (r2_more) | 68.3% | **66.3%** | 57.7% |
| **+ trained from the base model (r2_base, now used)** | **71.1%** | 65.9% | **59.5%** |

| Second comparison (the final v7) | 85 | 90 | 95 |
|---|---|---|---|
| the engine alone | 66.6% | 62.0% | 53.5% |
| + the Laya before (r6) | 68.7% | 64.7% | 55.2% |
| **+ r2_base, now used** | 70.7% | 66.5% | **61.9%** |
| + from the base model with more data, 4 passes (r3_base) | **72.9%** | **67.3%** | 60.3% |
| + the same with 6 passes (r3_base6) | 71.8% | 67.1% | 61.7% |

The results move by about one point when the lectures are divided differently, so the last three are level.

Starting from the base model was a little better than building on the last one. More data and longer training no longer gave a
clear gain, so training stopped there. Laya helps the hadiths; for the verses it changes little.

## The app

- **Reading page:** like a printed page. Sources in the margin, a line of all quotes under the video, the spoken word marked.
- **One field** for a link, a text or a file. Expert options are folded away; nothing was removed.
- **Settings:** the choice of Qira'ah is only shown for the oldest engine, v3. The later engines never read it; they know the words of the
  other readings by themselves.
- **Quote cards** with the book's text, its gradings, and the verses inside a hadith.
- **Tafrigh** (from the `tafrigh-v2` branch): lesson link in, finished page out, with corrections, print, PDF and Word.
- **"Not a quote"** on the card of a lesson's quote: the words become the speaker's own again, also after a new search. The quotes list can
  put it back.
- **Laya's check** runs by itself after each detection and shows its progress.
- **YouTube:** a refused download waits and tries again instead of failing the lecture.
- **Phone, light and dark, Arabic and English** checked page by page.

### Faults that only showed in the real app

| Fault | Now |
|---|---|
| Verses inside خطبة الحاجة were found but drawn as part of a hadith (21 of 450 verses in the practice lectures) | they keep their own words |
| In the English app the words of a verse stood in reverse order on the editor's board | Arabic always runs right to left; a browser test guards it |
| Each search and each new quote in the editor took almost 3 s | 0.3 s and 0.03 s: both forms of the engine share one index |
| In the dark, the word being spoken could not be read inside a quote | dark ink on the yellow mark |
| The source search started once per typed letter and lagged behind | one search when the typing pauses |
| A source opened in a playing lesson slid out of view | the page stays with it until you go back |

## Checked with real recordings

An 18-minute sermon by link: 101 s to a checked lecture, about 7 minutes to a written lesson, on free keys. A 2.5-minute
upload, four older lessons, Gemini's check, adding and undoing a quote, all seven export formats, search, both languages, both
themes and a phone.

## What is not done

- Laya is not part of a plain install, because it needs torch (a few GB): start once with `WAHY_EXTRAS="laya" ./run.sh`. The hadith books
  download by themselves ([their sources](HADITH-BOOKS.md)); the new Laya is
  [on Hugging Face](https://huggingface.co/ZenoAbderrahim/laya-wahy-r7-r2_base).
- The final test is small, and its marks were made by AI readers.

## How it was made

1. Practice lectures and training lectures were kept apart from the test lectures, which stayed closed until the end.
2. Reviews: two Claude sessions (accuracy, training), one at maximum effort (speed) and Gemini Neon. Neon found the mistake that
   made v7 worth training: the distance to an introduction («قال تعالى») was used the wrong way round.
3. Every change was measured on the practice lectures, by a model that had not seen the lecture it was judging.
4. The engine, Laya and the formula were frozen, then the final test was run once.

5. The pictures and clips of the README are recordings of the real app (Playwright). The one-minute film was written by Gemini Neon
   as a web page over those recordings; its claims were corrected by hand. Its only sound is the sheikh reciting Al 'Imran 102, whole.
   No music and no drawings of living beings. For the film one wrong mark in the written lesson («العلماء إن الله» shown as Fatir 28)
   was taken out with the "Not a quote" button.

| To do again | Command |
|---|---|
| train the engine and score it | `scripts/engine_v6/round.sh <folder> name=labels.json=lectures.jsonl ...` |
| build Laya's data | `scripts/laya_v4/build.py`, `scripts/laya_v4/label.py` |
| train Laya | the notebook of `scripts/laya_v4/` on Kaggle, two T4 |
| fit the formula | `scripts/engine_v6/laya_joint.py` |
| the whole Quran | `scripts/engine_v6/quran_test.py` (the three commands stand at its top) |
| the final test | `scripts/engine_v6/final_test.sh LECTURES LABELS LAYA OUT` |
| the hadith books | `scripts/engine_v6/build_hadith_books.py` |
