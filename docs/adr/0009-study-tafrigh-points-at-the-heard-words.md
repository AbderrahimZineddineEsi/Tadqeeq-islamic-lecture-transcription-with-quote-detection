# A study tafrigh is marks over the heard words, kept as files

The study tafrigh (features/study) stores each heard word once, and everything else (paragraphs, headings, matn,
quotes, corrections) points at word numbers. A model may only propose marks: its copy of the text is compared with the
heard words, the marks are carried over and the copy is thrown away. Before a page is saved, a check proves that no
word was lost, added or moved. Reason: the text is the sheikh's words, and a model that "tidies" a text changes rulings
without a sign.

Each step saves a file in `data/study/<lecture id>/`, so a stopped lesson goes on where it was, and the page can be
built again without a model or the engine. The owner's corrections are a separate file: the heard word stays.

## Considered Options

- Let the model write the arranged text and compare it afterwards: shorter, but a changed word is only noticed, and
  then somebody must decide which copy is right.
- Tables in SQLite: the document is always read and written whole, by one user. A table would add a schema change and
  give nothing back.
- Extend the older Tafrigh runs: they start from an existing transcript and compare model settings. This starts from
  the sound. The older feature stays until the owner decides.

## Consequences

- Another engine only needs a new adapter in `quotes.judge`; the page does not change.
- Hearing a lesson again changes the word numbers, so it also forgets the corrections. The page has no button for it yet; one
  that is added must ask first.
