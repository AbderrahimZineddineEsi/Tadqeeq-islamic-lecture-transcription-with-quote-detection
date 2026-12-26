# What was tried, what is open

## How it came to this

| When (2026) | What |
|---|---|
| to October | the first app: a browser page with all the work inside it. Engines v3, v4, v5. First Laya trainings (runs 1 to 6) |
| 3 to 8 November | rewrite in 25 phases ([ROADMAP](../rewrite/ROADMAP.md)): server, engine as a package, new web app. The old code is gone; comments with "F-041" or "phase 16" refer to that time ([features.md](../rewrite/features.md)) |
| 15 November | renamed Tadqeeq; the public product is exported from this repo |
| December | Fatwa Farm: playlists to a searchable set for Daleel (`youtube_fatwas/`, [daleel.md](../daleel.md)) |
| 24 to 26 December | engines v6 and v7, the merged hadith books, Laya r7 with the joint rule, the written lesson, the new look |

Old names that remain in the code: `wahy` (the package), `WAHY_…` (settings), `@wahy/engine`. They stay; renaming would break data and links.

## The numbers (eight unseen lectures, one run, 26 December 2026)

| | verses found | real among shown | hadiths found | real among shown |
|---|---|---|---|---|
| v5 with its old books | 69.7% | 93.1% | 44.6% | 88.5% |
| v7 + Laya, sure | 86.9% | 78.3% | 79.5% | 80.9% |
| v7 + Laya, with "please check" | 92.6% | 66.0% | 83.1% | 68.0% |

About 1 in 5 marks shown as sure is wrong (v5: 1 in 10). That was a decision: a missed verse is worse than a mark that one click removes. The
marks to compare with were made by AI readers, and eight lectures are few. All details: [CHANGES.md](../engine-v7/CHANGES.md).

## Tried, and why it isn't there

| Idea | What came out |
|---|---|
| Hadiths told by meaning, in the main engine | marks ordinary speech everywhere. A separate experiment (`scripts/engine_meaning/`): right hadith among 3 answers in 18 of 25, but no way yet to tell right from wrong |
| A second trained decision step in v7 | no gain; removed |
| More data and longer training for Laya | level with r7 within one point; stopped |
| Training on from the last best Laya | a little worse than from the base model |
| Asking a model whether a hadith is authentic | never: gradings only from a named source |
| Four grader names in the gradings data | 95 to 97% the same as al-Albani's, so probably copies; left out |
| 106 hadith texts known to be missing | left out until there is a proper source |
| Retyping a wrong word with a model | never: the speaker's words belong to them. Models may mark a doubt |
| Choosing the Qira'ah | only v3 reads it; v5 to v7 know the other readings' words by themselves, so the choice is hidden for them |
| The Fatwa Farm on engine v7 | not yet: it stays on v5 and Laya r6, so that its published data stays of one kind |

## Known faults

- «أمير المؤمنين عمر بن الخطاب» in the sample lecture is marked as a hadith: common words that a hadith also has.
- Clean text of the whole Quran: three small places don't come back (two verse pieces in ad-Dukhan, and at-Tin 1 through the test's own counting).
- The older Tafrigh tab and the written lesson do similar things. Merging or dropping the older one was not decided.

## Open, in the order I would take them

1. **Labels read by a person.** Everything newer is measured against AI readers. One hour of the owner checking 200 marks tells more than another training.
2. **Fewer wrong hadith marks** (1 in 5): common phrases that many hadiths share.
3. **Publishing Laya r7.** If `DEFAULT_CHECKPOINT` in `laya_local.py` still names r6, r7 isn't on Hugging Face yet, and the automatic check
   only runs where `data/laya/r7` exists.
4. **A new unseen test set** before the next big claim; the present one has been looked at.
5. **The Fatwa Farm on v7**, once its data may change.
6. Older wishes: [review-notes.md](../review-notes.md) (the owner's notes; notes 1 to 4 are partly done by v7), [future_work.md](../../future_work.md).

These are proposals. The owner decides what is next.
