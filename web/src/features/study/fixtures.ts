import type { StudyPageData } from "./api";
import type { Doc } from "./doc";

const text = "قال رحمه الله ويجب الصوم على كل مسلم بالغ والدليل كتب عليكم الصيام وفي الحديث ليس من البر الصوم في السفر ولا يجوز في في ذلك".split(" ");
const words: Doc["words"] = text.map((w, i) => [w, i, i === 8 || i === 12 || i === 20 || i === text.length - 1 ? "." : ""]);

const doc: Doc = {
  info: { title: "درس الصيام", sheikh: "الشيخ فلان", duration: 60 },
  words,
  blocks: [
    { id: "s0", type: "heading", i: 0, j: 0, spans: [], title: "وجوب الصوم", level: 1, kind: "sharh", basis: "machine" },
    { id: "b1", type: "matn", i: 0, j: 9, spans: [{ kind: "matn", i: 3, j: 9 }], intro: 3, last: true },
    { id: "b2", type: "para", i: 9, j: 21, spans: [{ kind: "quote", i: 10, j: 13, ref: "q1" }, { kind: "quote", i: 15, j: 21, ref: "q2" }] },
    { id: "b3", type: "para", i: 21, j: text.length, spans: [] },
  ],
  toc: [{ id: "s0", title: "وجوب الصوم", level: 1, kind: "sharh", t: 0 }],
  quotes: {
    q1: { id: "q1", i: 10, j: 13, type: "quran", unit: "2:183", ref: "[البقرة: 183]", places: [], verified: true, said: "كتب عليكم الصيام", book: "كُتِبَ عَلَيْكُمُ ٱلصِّيَامُ", as_book: true, differs: [], full: "يَٰٓأَيُّهَا ٱلَّذِينَ ءَامَنُوا۟ كُتِبَ عَلَيْكُمُ ٱلصِّيَامُ", matn: null, sahihayn: false, gradings: [], weak: false },
    q2: {
      id: "q2", i: 15, j: 21, type: "hadith", unit: "AbiDawud:2407", ref: "سنن أبي داود (2407)", places: ["سنن النسائي (2255)"], verified: false, said: "ليس من البر الصوم في السفر", book: "ليس من البر الصيام في السفر", as_book: false,
      differs: [{ heard: "الصوم", book: "الصيام", kind: "changed", i: 18, j: 19 }], full: "حدثنا فلان قال ليس من البر الصيام في السفر", matn: [3, 9], sahihayn: false,
      gradings: [{ grade: "ضعيف", raw: "Da'if", by: "الألباني", work: "سنن أبي داود", number: "2407", source: "x" }], weak: true,
    },
  },
  maybe: [{ i: 21, j: 23, type: "hadith", ref: "سنن ابن ماجه (1)", said: "ولا يجوز", book: "لا يجوز" }],
  doubts: [{ i: 22, kind: "ruling", others: ["يكره", "يكره"], why: "", t: 22, state: "open" }],
  fixes: [], quiet: [23],
  counts: { words: text.length, quran: 1, hadith: 1, differs: 1, weak: 1, unmatched: 0, doubts: 1, fixes: 0 },
};

export const page: StudyPageData = {
  study: { lecture_id: 5, title: "درس الصيام", sheikh: "الشيخ فلان", source_url: null, has_video: false, duration_s: 60, ready: true, job: null, counts: { quran: 1, hadith: 1, doubts: 1 }, created_at: "2026-12-24T10:00:00" },
  doc,
  has_matn: false,
};
