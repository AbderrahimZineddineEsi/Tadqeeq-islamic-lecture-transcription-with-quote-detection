# The engine (`engine/src/`)

The engine gets the words of a lecture and answers with **findings**: which words are a quote, of which verse, hadith or dhikr, and how
sure it is. It is the heart of the app. No model on the internet and no GPU: tables, alignment and small decision trees.

## Files

| File | Holds |
|---|---|
| `detect.ts` | `detect(words, options)`, the one way in; `parseEngineChoice("v7:loose")`; keeps up to 4 built engines |
| `worker.ts` | the Node process the server talks to; the list of commands is at its top |
| `types.ts` | the public shapes: `Word`, `Finding`, `DetectOptions` |
| `v3.js`, `v4.js`, `v5.js` | the older engines, moved unchanged. **`v3.js` also holds helpers all others use** (`tokenizeText`, `normalizeArabic`) |
| `books.ts`, `numbers.ts`, `v5-index.ts`, `v6-index.ts` | the books as numbers in typed arrays, and the look-up tables |
| `v6.ts` | engines v6 **and v7** (`params.v7`): candidates → measurements → decision → choice |
| `v6-finder.ts` | the tolerant search: finds a verse although words are misheard |
| `v6-model.ts` | reads `engine/models/v7/decision.json` and answers with a probability |
| `v6-speech.ts` | how common words are in ordinary scholarly speech (`models/v6/speech.bin.gz`) |
| `v6-words.ts` | honorifics, sound keys, which letters a recogniser confuses, introductions like «قال الله» |
| `envelopes.ts`, `envelope-builders.js` | what Laya reads for a finding ([laya.md](laya.md)) |
| `edit.ts`, `expand.ts` | a finding after an edit; a finding grown over its missing words |
| `captions.ts`, `export.ts` | captions and files; also imported by the web app |
| `search.ts`, `browse.ts` | looking things up in the books |
| `training.ts` | writes Laya's training lines for the training screen |

Node runs the `.ts` files directly (22.18 or newer), so there is no build and imports carry the ending: `from "./books.ts"`.
TypeScript that needs compiling (enums, `constructor(private x)`) does not run.

## How v7 finds quotes

1. **Two searches.** v5's search keeps all it finds. The Finder looks up each pair of neighbouring words **by how they sound**, so a
   misheard word still leads to its verse; pairs that point to the same place form a cluster, and each cluster is compared word by word,
   with gaps, wrong words and asides allowed. A matching word earns what it would have *cost* in ordinary speech: rare words prove
   much, everyday words little.
2. **48 measurements** for each candidate (`FEATURES`, `featuresOf` in `v6.ts`): how much matches, the longest run, how rare the words
   are, whether the speaker announced a quote and how near, whether fatwas write these words as a verse or plainly, what v5 thought.
3. **Decision** (`v6-model.ts`): boosted trees, one set for verses, one for hadiths (averaged with a small linear model). The result is
   a `probability`. The file also holds the bars: `accept` and, lower, `check`.
4. **Certainties that no model may overrule**: five words in a row, word for word from the Quran and not everyday speech, are taken
   (`isWordForWordQuran`); a verse v5 accepts is never lost (`keepSure`).
5. **Choice** (`select`): one stretch of speech gets one quote. `settleVerses` chooses the right number when several verses hold the
   same words: neighbours recited one after the other, and a verse recited whole beats a piece of another one. `versesOutside` and
   `versesApart` give a verse beside or inside a hadith its own words (five words or longer).
6. Profile **`loose`** also returns the doubtful ones, marked `needsCheck: true`.

`"v7"` is the app's default (`DetectionSettings` in the server). Called directly, `detect()` without an `engine` still means **v5**:
always pass one.

## A finding

```ts
{ sourceType: "QURAN" | "HADITH" | "ADHKAR", unitId: "2:255", displayRef: "...", candidateUnitIds: [...],
  wordStartIdx: 40, wordEndIdx: 47,       // words of the transcript, both included
  segments: [[41, 45], [46, 49]],         // TOKENS, the end not included; two parts = the speaker spoke in between
  qSegments: [[0, 4], [4, 7]],            // the same parts in the words of the book
  canonicalText: "...", matchedText: "...", probability: 0.97, needsCheck?: true, embeddedQuran?: ... }
```

The type is open: engines add fields. The server saves the object whole in `findings.data`, so a new field arrives in the browser
without a migration (add it to `web/src/features/lectures/view/model.ts` if a screen needs it).
A `unitId` is `surah:ayah` for a verse, else the book's own id (`AbiDawud:2407`). `engine.units([id])` gives its text and gradings.

## Changing the engine

**Rules.** A missed verse is the worst mistake; the engine leans to finding too much, and Laya and the "please check" list sort it out.
v3, v4 and v5 must keep their exact answers (`golden.test.ts` compares them with files of the first app; those files are never made
again; an intended difference is written by hand in `golden-differences.ts`). v6 without `v7` must stay exactly v6: put new behaviour
behind `this.v7`, or make a v8 beside it.

**A rule in code** (for example a tie between two verses):

1. Write a failing test in `v6.test.ts` with a few invented surroundings and real verses from the books.
2. Change `v6.ts`; run `npx vitest run src/v6.test.ts` and then the whole engine suite.
3. Run the whole Quran (`scripts/engine_v6/quran_test.py`; the three commands stand at its top): 6,233 of 6,236 verses must keep their number.
4. Compare the findings on many real words before and after with `scripts/engine_v6/findings.ts`, and read **every** difference.
   A rule that sounds right often breaks other places: the first version of "a verse recited whole wins" turned the opening of Ayat
   al-Kursi into Al 'Imran 2, and only this step showed it.

**New training data** needs only a new training (below). **A new measurement** needs more care: v6 and v7 share the list `FEATURES`, and
`DecisionModel` refuses a `decision.json` that was trained on another list. So give v7 a list of its own (the old names first, the new
one at the end, the value at the same place in `featuresOf`) and leave v6's as it is. Then train:

```bash
scripts/engine_v6/round.sh <work folder> name=labels.json=lectures.jsonl ...
```

It measures all candidates, trains (`train.py`), and scores (`score.py`) with a model that never saw the lecture being judged. Labels
must mark **every** quote of a lecture; single judged findings are not enough. The labelled lectures are kept by the owner outside git
(`tadqeeq-engine-files/v7/`, ask for them). After a new `decision.json` the **joint rule must be fitted again** (`laya_joint.py`),
because it was made for the old probabilities.

**Measuring.** *Found*: at least half the words of a quote are marked. *Real*: at least half of a mark lies in a quote. Give both numbers,
for verses and hadiths, always. The eight lectures of the final test are for one last look at a finished engine, never for choosing.

**Time and memory.** 1,000 spoken words take about 0.35 s. One loaded engine is 1.5 to 3 GB: one at a time on a 15 GB laptop. The arrays
in `v6-finder.ts` are kept and reused on purpose; keep it that way in the inner loops.

## A new command for the server

1. The function in its own file, with a test beside it. 2. One line in `handlers` of `worker.ts`, and in the list at its top.
3. A method in `server/wahy/core/engine.py`. 4. If the service is tested with `FakeEngine` (`server/tests/fakes.py`), teach it the answer.

## The second engine: hadiths told by meaning

Sheikhs often tell a hadith in their own words. That is **not** a job for this engine (it would mark ordinary speech everywhere).
`scripts/engine_meaning/` is a separate experiment that searches by meaning; it isn't connected to the app. In its first test the right
hadith was among the first three answers in 18 of 25 places, but it couldn't tell right from wrong well enough. If it ever reaches the
app: as a suggestion to a person, never as a mark, and never by touching the speaker's words.
