# Listening: what was measured (2026-12-24)

Each lesson was compared, word by word, with a tafrigh written by people. Spelling-only differences (hamza, ta
marbuta, vowels) are ignored. **Read "added" with care**: the human text leaves out repeated words and side talk that
the machine does write, so most "added" words really were said. "Wrong + missing" is the number that matters.

| Lesson (human words compared) | Listener | Wrong | Missing | Added | Wrong + missing |
|---|---|---|---|---|---|
| al-Badr, lecture (4,652) | C: 3.1 Flash-Lite, 60 s clips | 126 | 83 | 397 | 4.5% |
| | B: 3.5 Flash-Lite, 300 s clips | 214 | 145 | 413 | 7.7% |
| Ibn Baz, questions by phone (2,869) | C | 201 | 66 | 311 | 9.3% |
| | B (2,876) | 345 | 88 | 282 | 15.1% |
| Fiqh book, third sitting, first pages (582) | C | 21 | 6 | 25 | 4.6% |
| | B (578) | 34 | 4 | 26 | 6.6% |

Limits of these numbers:

- The table measures one listener alone. The **finished** text, after the vote and the repair, scored almost the same:
  4.3% wrong + missing on the lecture (122 + 79 of 4,644), 9.2% on the phone questions (200 + 63 of 2,869) and 4.6% on
  the fiqh pages (21 + 6 of 582). The repair guards against a lost sentence; it does not lower the count much.
- The human text is not always what was said: in the lecture it completes a hadith that none of our listeners heard.
- The Ibn Baz human text is edited (it turns "بتعجيل" into "أن يتعجل"), so part of its "wrong" is the editor's work.
- The fiqh sample is short. The poem lesson has no human text, only the poem itself.
- They count words, not harm. One wrong "لا" counts the same as one wrong "و"; that is why words that change a
  ruling are marked first for the reader.

## What follows from them

- **C writes the text**: fewest errors on all three. Clips of one minute, with 4 seconds shared.
- **B only votes**: a different model with a different cut, so it does not repeat C's mistakes.
- **Whisper gives times and a vote**, not text: on the first five minutes of the fiqh lesson it had 18.7% errors
  (wrong + missing + added) against 8.1% for C. It takes about 10 minutes per hour of audio on the laptop's GPU.

## Marking the places to hear (2026-12-25)

A strict review by a bigger model (Gemini Neon) listed 15 errors that matter in each lesson. For the two lessons with a
human tafrigh we counted how many of them have a mark in their paragraph, and how many marks stand on a real difference
from the human text:

| Marks | al-Badr: errors met | on a real difference | Ibn Baz: errors met | on a real difference |
|---|---|---|---|---|
| Before: one big model reads the whole lesson | 7 of 15 | 39% of 23 | 11 of 15 | 58% of 43 |
| Now: a small model also reads it in parts of 700 words | 11 of 15 | 46% of 57 | 12 of 15 | 62% of 56 |

A word picked at random stands on a difference 10% (al-Badr) and 25% (Ibn Baz) of the time. So a mark is worth hearing,
and about a quarter of the errors that matter still have none. "Met" means the same paragraph, not always the same word.

## Two faults found on the way

- The join between two clips once matched a common phrase and cut 34 words of speech. A join may now lose at most
  4 words; there is a test for it.
- A listener can skip a whole sentence with no sign. Places where the two others agree on words C does not have are
  heard again. If they still disagree, the place is shown to the reader and never guessed.
