import { describe, expect, it } from "vitest";
import { Books } from "./books.ts";
import { WordTable } from "./numbers.ts";
import { Finder } from "./v6-finder.ts";
import { Speech } from "./v6-speech.ts";
import { letterDistance, letterPairs, letterSet } from "./v6-words.ts";
import { expandHonorificLigatures, tokenizeText } from "./v3.js";

const LETTERS = "ابتثجحخدذرزسشصضطظعغفقكلمنهويء";
/** The same numbers every time, between 0 and n - 1. */
const dice = (seed: number) => (n: number) => (seed = Math.imul(seed ^ (seed >>> 15), 0x2C1B3C6D) + 0x9E3779B1 | 0, (seed >>> 0) % n);
const word = (pick: (n: number) => number, length: number) => Array.from({ length }, () => LETTERS[pick(LETTERS.length)]).join("");
const ones = (x: number) => (x >>> 0).toString(2).replaceAll("0", "").length;

describe("words as numbers", () => {
  it("gives every word one number and finds it again, also when the table has grown or was saved", () => {
    const pick = dice(1), words = [...new Set(Array.from({ length: 5000 }, () => word(pick, 1 + pick(8))))], table = new WordTable();
    words.forEach((w, k) => expect(table.add(w)).toBe(k));
    for (const t of [table, new WordTable(table.arrays("w"), "w")]) {
      expect(t.size).toBe(words.length);
      words.forEach((w, k) => { expect(t.find(w)).toBe(k); expect(t.at(k)).toBe(w); expect(t.length(k)).toBe(w.length); });
      expect(t.find("كلمه لا توجد")).toBe(-1);
      expect(t.add(words[7])).toBe(7);
    }
  });

  it("reads the words of the books as tokenizeText does", () => {
    const texts = [
      "قَالَ رَسُولُ اللَّهِ ﷺ: «يَـٰٓأَيُّهَا النَّاسُ، تُوبُوا إِلَى اللَّهِ»", "وَيَا أَيَّتُهَا النَّفْسُ ٱلْمُطْمَئِنَّةُ ٱرْجِعِىٓ", "ءَامَنَ الرَّسُولُ بِمَا أُنزِلَ إِلَيْهِ وَالْمُؤْمِنُونَ ۚ كُلٌّ ءَامَنَ",
      "كلمة، ثانية؛ وثالثة... 12 (رقم) ــ مدينةٌ ة ى ئ ؤ", "لَآ إِلَـٰهَ إِلَّا ٱللَّهُ ۩ وَحْدَهُۥ",
    ];
    const books = new Books({ ayat: texts.map((t, k) => ({ s: 2, a: k + 2, t })), hadiths: texts.map((matn, k) => ({ id: `B:${k}`, book: "B", ref: `B ${k}`, t: "", matn })), adhkar: [], outside: [] } as any);
    expect(books.count).toBe(2 * texts.length);
    for (let i = 0; i < books.count; i++) {
      const tokens = tokenizeText(books.type[i] === 0 ? books.raw(i).t : expandHonorificLigatures(books.raw(i).matn)) as { raw: string; norm: string }[];
      expect(books.unit(i).normWords).toEqual(tokens.map((t) => t.norm));
      expect(books.unit(i).length).toBe(tokens.length);
    }
    expect(books.byId.get("B:3")?.vocalizedWords).toEqual((tokenizeText(texts[3]) as { raw: string }[]).map((t) => t.raw));
    expect(books.byId.get("B:9")).toBeUndefined();
  });
});

describe("the first look at two words", () => {
  it("never refuses words that the letter distance accepts", () => {
    const pick = dice(2);
    let accepted = 0;
    for (let k = 0; k < 40000; k++) {
      // a word and the same word with one to three letters changed, dropped or added
      const a = word(pick, 3 + pick(8)), b = a.split("");
      for (let n = 1 + pick(3); n > 0; n--) { const at = pick(b.length); [() => b[at] = word(pick, 1), () => b.splice(at, 1), () => b.splice(at, 0, word(pick, 1))][pick(3)](); }
      const c = b.join(""), short = Math.min(a.length, c.length), max = short >= 7 ? 2.5 : short >= 5 ? 2 : 1;      // as in Finder.compareLetters()
      if (short < 3 || letterDistance(a, c, max) > max) continue;
      accepted++;
      const limit = short < 5 ? 2 : 4;      // as in Finder.align()
      expect(ones(letterSet(a) ^ letterSet(c)) + Math.abs(a.length - c.length)).toBeLessThanOrEqual(limit);
      expect(ones(letterPairs(a) ^ letterPairs(c))).toBeLessThanOrEqual(2 * limit);
    }
    expect(accepted).toBeGreaterThan(10000);
  });

  it("gives two words the same cost the first and the second time", () => {
    const finder: any = new Finder([{ sourceType: "QURAN", unitId: "1", normWords: ["المساخد", "مكتوب"] }], new Speech());
    const a = finder.wordId("المساجد"), b = finder.wordId("المساخد"), cost = finder.misheard(a, b);
    expect(cost).toBeGreaterThan(0);
    expect(finder.misheard(a, b)).toBe(cost);
  });
});
