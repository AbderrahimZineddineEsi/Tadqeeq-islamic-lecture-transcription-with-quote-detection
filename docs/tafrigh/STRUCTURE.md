# How a good tafrigh is laid out

Rules for the study tafrigh (`server/wahy/features/study/`). They come from reading human tafrighs side by side:
Sulayman al-Ruhayli (Kitab al-Tawhid, 1751 pages; Siyam al-Muwatta, 170), Abd al-Razzaq al-Badr (Kitab al-Tawhid, 677;
Nuniyyat al-Busti; «أم القرآن وأم السنة»), Abd al-Salam al-Shuway'ir (Usul Ibn al-Lahham; Furu Ibn Abd al-Hadi),
Muhammad al-Mukhtar al-Shinqiti (Zad al-Mustaqni, 2910) and Ibn Uthaymeen's lessons.

## What the good ones share

| Part | How humans write it | How we write it |
|---|---|---|
| Matn read aloud | Its own colour, on its own lines, after «قال رحمه الله:» | `matn` block. With a pasted copy of the book: the printed wording, and what was heard one tap away. Without: «كما قُرئ، غير مقابل على نسخة» |
| Matn phrase inside the sharh | Same colour, in brackets | `matn` span |
| Paragraph | 2 to 4 lines, one point | `para`, 20 to 60 words |
| Opening of a point | Bold run-in ending with a colon: «الحالة الأولى:», «مثال ذلك:» | `bold` span, only on words the sheikh said |
| Question that opens a mas'ala | A bold line | `lead` block |
| Heading added by the editor | Other colour, in [square brackets] | `heading` block, always tagged «عنوان آلي» |
| What the sheikh counts | List, one item a line | `item` block |
| Ayah | Mushaf script in ﴿ ﴾ with [surah: number] | Corpus text, only if the Quran check succeeded |
| Hadith | «  », bold or green | The sheikh's words, tap for the book's text, the differences and the grading |
| Questions at the end | «الأسئلة», then السؤال: … الجواب: … | `question` and `answer` blocks |
| Poem | Two halves on one line | `poem` block |

What nobody gives, and we do: a time on every paragraph, the place in the book, the differences from the book's text, and
the list of places the machine is unsure about.

The counter-example is al-Shinqiti's Zad: accurate, but page-long paragraphs with no headings. It is hard to study from.

After a review for note-taking and screenshots (2026-12-25): a heading stands only where a sentence ends; a few read lines
of the book and their explanation share one heading, so one screenshot holds both; a passage that comes back without
punctuation is laid out again by another model.

## Rules that never bend

1. The words are the sheikh's. A model may place marks, never words: code copies the marks and throws the model's
   words away. A test checks that every heard word appears once, in order.
2. Everything a machine wrote (headings, labels such as «السؤال:») looks different and says so.
3. Ayah and book text come from the corpus only. A quote we did not find is shown as «لم نجده في كتبنا».
4. A grading appears with the scholar and the book, or as «لم نجد حكمًا». No model grades a hadith.
5. A self-correction by the sheikh stays whole.
6. Doubt is shown, and the page also says that unmarked words can be wrong.
