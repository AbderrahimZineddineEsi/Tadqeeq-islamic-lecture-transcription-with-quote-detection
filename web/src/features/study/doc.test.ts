import { expect, test } from "vitest";
import { citation, clock, runsOf, shownWords, textOf, wordAt, type Block, type Doc } from "./doc";
import { page } from "./fixtures";

const doc: Doc = page.doc;

test("the runs of a block hold each of its words once, in order", () => {
  for (const block of doc.blocks) {
    const words = runsOf(block).flatMap((r) => Array.from({ length: r.j - r.i }, (_, n) => r.i + n));
    expect(words).toEqual(Array.from({ length: block.j - block.i }, (_, n) => block.i + n));
  }
});

test("a verse mark does not cut the text", () => {
  const block: Block = { id: "b", type: "poem", i: 0, j: 4, spans: [{ kind: "half", i: 2, j: 3 }] };
  expect(runsOf(block)).toEqual([{ i: 0, j: 4, span: null }]);
});

test("a correction stands in place of the words it replaces and keeps their punctuation", () => {
  const words: Doc["words"] = [["قال", 0, ""], ["كلمه", 1, ""], ["غلط", 2, "."], ["ثم", 3, ""]];
  const shown = shownWords({ words, quiet: [3], fixes: [{ i: 1, j: 3, text: "كلمة صحيحة", old: "كلمه غلط", at: "" }] });
  expect(textOf(shown, 0, 4)).toBe("قال كلمة صحيحة.");
});

test("the word being said is the last one that has started", () => {
  const words: Doc["words"] = [["أ", 0, ""], ["ب", 1.5, ""], ["ج", 1.5, ""], ["د", 9, ""]];
  expect([0, 1.4, 1.5, 8, 100].map((s) => wordAt(words, s))).toEqual([0, 0, 2, 2, 3]);
});

test("copied words say where they come from and that a machine wrote them", () => {
  const text = citation(doc, shownWords(doc), 0, 2);
  expect(text).toContain("الشيخ فلان");
  expect(text).toContain("0:00");
  expect(text).toContain("تفريغ آلي");
  expect(clock(3725)).toBe("1:02:05");
});
