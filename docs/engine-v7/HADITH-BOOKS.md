# The hadith books of engine v7

`hadiths.json` (release `hadiths-v1`, 82 MB) holds 51,949 hadith texts. Each text names where it comes from (`source`), its book and number
(`ref`) and, for 24,029 of them, its gradings with the name of who gave them (`grades`).

| Source | Texts | Terms |
|---|---|---|
| [Open Hadith Data](https://github.com/Jaguar16/open-hadith-data) | 46,879 | its structured data is CC0 (public domain) |
| the project's own corpus (`corpus.json`, release `corpus-v1`), most of them from Sahih Muslim | 3,712 | already public there |
| [HadeethEnc.com](https://hadeethenc.com), the Encyclopedia of Translated Prophetic Hadiths | 1,358 | may be republished unchanged, with its name and version |

- **HadeethEnc:** the texts are its own words, unchanged; each keeps its number there. They were taken from the data set below, which gives no
  version number in its Arabic rows, so for the newest version look at HadeethEnc.com itself.
- **Gradings** come from [quranlab/hadith](https://huggingface.co/datasets/quranlab/hadith), which names the grader of each one, and from
  HadeethEnc. No model wrote or chose a grading. Four names were left out, because their gradings there look like copies of al-Albani's.
- **Changed:** repeated texts were left out, and compilers' notes were taken out of the text that is searched
  (`scripts/engine_v6/build_hadith_books.py`, `clean_matn.py`). The full text stays beside it.

Found a mistake in a text or a grading? Please open an issue. If you hold rights to a text here, write to us and it will be removed.
