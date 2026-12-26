import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { DecisionModel } from "./v6-model.ts";
import { FEATURES, WahyEngineV6 } from "./v6.ts";
import { detect, matcherFor, parseEngineChoice } from "./detect.ts";
import { Finder } from "./v6-finder.ts";
import { Speech } from "./v6-speech.ts";
import { introductions, letterDistance, soundKey, withoutHonorifics } from "./v6-words.ts";
import { tokenizeText } from "./v3.js";
import type { Corpus, Word } from "./types.ts";

const AYAT = [
  { s: 17, a: 33, t: "وَلَا تَقْتُلُوا النَّفْسَ الَّتِي حَرَّمَ اللَّهُ إِلَّا بِالْحَقِّ وَمَن قُتِلَ مَظْلُومًا فَقَدْ جَعَلْنَا لِوَلِيِّهِ سُلْطَانًا" },
  { s: 25, a: 58, t: "وَتَوَكَّلْ عَلَى الْحَيِّ الَّذِي لَا يَمُوتُ وَسَبِّحْ بِحَمْدِهِ وَكَفَىٰ بِهِ بِذُنُوبِ عِبَادِهِ خَبِيرًا" },
  { s: 50, a: 33, t: "مَّنْ خَشِيَ الرَّحْمَٰنَ بِالْغَيْبِ وَجَاءَ بِقَلْبٍ مُّنِيبٍ" },
  { s: 50, a: 34, t: "ادْخُلُوهَا بِسَلَامٍ ذَٰلِكَ يَوْمُ الْخُلُودِ" },
];
const HADITHS = [
  { id: "Muslim:1", book: "Muslim", ref: "صحيح مسلم (1)", t: "", matn: "مَنْ غَشَّنَا فَلَيْسَ مِنَّا" },
  { id: "Tirmidhi:2", book: "Tirmidhi", ref: "سنن الترمذي (2)", t: "", matn: "كُلُّ بَنِي آدَمَ خَطَّاءٌ وَخَيْرُ الْخَطَّائِينَ التَّوَّابُونَ" },
  { id: "AbiDawud:4", book: "AbiDawud", ref: "سنن أبي داود (4)", t: "", matn: "إِنَّ الْحَمْدَ لِلَّهِ نَسْتَعِينُهُ وَنَسْتَغْفِرُهُ وَنَعُوذُ بِاللَّهِ مِنْ شُرُورِ أَنْفُسِنَا وَلَا تَقْتُلُوا النَّفْسَ الَّتِي حَرَّمَ اللَّهُ إِلَّا بِالْحَقِّ ثُمَّ يَذْكُرُ حَاجَتَهُ" },
  { id: "Bukhari:3", book: "Bukhari", ref: "صحيح البخاري (3)", t: "", matn: Array.from({ length: 8 }, (_, k) => [
    "نَضَّرَ اللَّهُ امْرَأً سَمِعَ مَقَالَتِي", "فَوَعَاهَا وَحَفِظَهَا وَبَلَّغَهَا", "فَرُبَّ حَامِلِ فِقْهٍ غَيْرُ فَقِيهٍ", "وَرُبَّ مُبَلَّغٍ أَوْعَى مِنْ سَامِعٍ",
    "لِيُبَلِّغِ الشَّاهِدُ الْغَائِبَ", "عَلَيْكُمْ بِالصِّدْقِ فَإِنَّ الصِّدْقَ يَهْدِي", "إِلَى الْبِرِّ وَإِنَّ الْبِرَّ يَهْدِي", "إِلَى الْجَنَّةِ وَإِيَّاكُمْ وَالْكَذِبَ",
  ][k]).join(" ") },
] as any[];
const FATIHA = [{ s: 1, a: 1, t: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ" }, { s: 1, a: 2, t: "الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ" }];
const READING = [{ id: "AbiDawud:4001", book: "AbiDawud", ref: "سنن أبي داود (4001)", t: "", matn: "بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ الرَّحْمَنِ الرَّحِيمِ مَلِكِ يَوْمِ الدِّينِ" }] as any[];
const corpus: Corpus = { ayat: AYAT, hadiths: HADITHS };
const words = (text: string): Word[] => text.split(" ").map((word, k) => ({ word, start: k, end: k + 1 }));
const FILLER = "نعم هذا الكلام الذي ذكره الشيخ في الدرس السابق يحتاج الى بيان وتوضيح للاخوة الحاضرين".split(" ");
const filler = (n: number) => Array.from({ length: n }, (_, k) => FILLER[k % FILLER.length]).join(" ");

describe("words", () => {
  it("gives a misheard word the key of the right one", () => {
    expect(soundKey("الصلاه")).toBe(soundKey("وبالصلاه".slice(0)));
    expect(soundKey("الطير")).toBe(soundKey("التير"));
  });
  it("counts letters that sound alike as half", () => {
    expect(letterDistance("النفس", "النفص", 2)).toBe(0.5);
    expect(letterDistance("كتاب", "مدرسه", 2)).toBe(3);
  });
  it("takes honorifics out", () => {
    expect(withoutHonorifics("قال النبي صلي الله عليه وسلم من غشنا".split(" "))).toEqual([0, 1, 6, 7]);
  });
});

describe("introductions", () => {
  const marked = (text: string) => { const w = text.split(" "), m = introductions(w); return w.filter((_, i) => m[i]).join(" "); };
  it("marks the words before a quote, not the quote", () => {
    expect(marked("ثم قال الله كم من فءه")).toBe("قال الله");
    expect(marked("وعن ابن عباس قال قال رسول الله من لزم الاستغفار")).toBe("وعن ابن عباس قال قال رسول الله");
    expect(marked("قل هو الله احد")).toBe("");
    expect(marked("انما الاعمال بالنيات")).toBe("");
    expect(marked("رواه ابو داود والترمذي وقال حديث حسن صحيح ثم ذكر")).toBe("رواه ابو داود والترمذي وقال حديث حسن صحيح");
    expect(marked("وعن سهل بن سعد كنا نصلي")).toBe("وعن سهل بن سعد");
  });
});

describe("the finder", () => {
  const units = [...AYAT.map((x) => ["QURAN", x.t]), ...HADITHS.map((x) => ["HADITH", x.matn])]
    .map(([sourceType, t], k) => ({ sourceType, unitId: String(k), normWords: tokenizeText(t).map((w: any) => w.norm) }));
  const finder = new Finder(units, new Speech());
  const norms = (text: string): string[] => tokenizeText(text).map((w: any) => w.norm);

  it("finds a verse in badly recognised words", () => {
    const found = finder.propose(norms(`${filler(12)} ولا تقذ النسى التي حرم الله إلا بالحق ${filler(12)}`));
    const best = found.filter((x) => x.unit === 0).sort((a, b) => b.raw - a.raw)[0];
    expect(best.pairs[0]).toEqual([12, 0]);
    expect(best.pairs.at(-1)).toEqual([19, 7]);
  });
  it("finds verse words woven into speech", () => {
    const found = finder.propose(norms("فالمؤمن يتوكل على الحي الذي لا يموت في كل اموره"));
    expect(found.some((x) => x.unit === 1 && x.run >= 5)).toBe(true);
  });
  it("stops where the sheikh starts to explain", () => {
    const text = `${filler(12)} وتوكل على الحي الذي لا يموت فهذا فيه بيان ان الله وحده هو الذي يعلم عباده وكفى ${filler(12)}`;
    const best = finder.propose(norms(text)).filter((x) => x.unit === 1).sort((a, b) => b.raw - a.raw)[0];
    expect([best.pairs[0][0], best.pairs.at(-1)![0]]).toEqual([12, 17]);
  });
  it("keeps both parts when he quotes, explains and goes on quoting", () => {
    const text = `ولا تقتلوا النفس التي حرم الله الا بالحق ${filler(12)} ومن قتل مظلوما فقد جعلنا لوليه سلطانا`;
    const found = finder.propose(norms(text)).filter((x) => x.unit === 0).map((x) => [x.pairs[0][0], x.pairs.at(-1)![0]]);
    expect(found).toEqual(expect.arrayContaining([[0, 7], [20, 26]]));
  });
  it("finds a quote both times when it is said twice in a row", () => {
    const quote = "كل بني آدم خطاء وخير الخطائين التوابون", found = finder.propose(norms(`${filler(12)} ${quote} يعني ${quote} ${filler(12)}`));
    const at = found.filter((x) => x.unit === AYAT.length + 1 && x.matched === 7).map((x) => x.pairs[0][0]).sort((x, y) => x - y);
    expect(at).toEqual([12, 20]);
  });
  it("finds a quote though something stronger stands beside it", () => {
    const verse = "إنما الصدقات للفقراء والمساكين والعاملين عليها والمؤلفة قلوبهم وفي الرقاب";
    const near = new Finder([{ sourceType: "QURAN", unitId: "9:60", normWords: norms(verse) }], new Speech(), true);
    const found = near.propose(norms("ومنهم يا عباد الله المؤلفة قلوبهم وهم الذين يعطون الزكاة لأجل استمالة قلوبهم إلى دين الإسلام"));
    expect(found.map((x) => [x.pairs[0][0], x.pairs.at(-1)![0]])).toContainEqual([4, 5]);
  });
  it("compares a verse for one rare word", () => {
    const verse = "وهزي إليك بجذع النخلة تساقط عليك رطبا جنيا";
    const near = new Finder([{ sourceType: "QURAN", unitId: "19:25", normWords: norms(verse) }], new Speech(), true);
    const found = near.propose(norms(`${filler(12)} تهزي النخل حتى يساقط عليها الرطب ${filler(12)}`));
    expect(found.some((x) => x.pairs[0][0] >= 12 && x.pairs.at(-1)![0] <= 17 && x.matched >= 2)).toBe(true);
  });
  it("does not let copies of one hadith push another text out", () => {
    const famous = norms("من كان يؤمن بالله واليوم الآخر فليقل خيرا أو ليصمت"), other = norms("فليقل خيرا يغنم أو ليسكت عن شر فيسلم");
    const books = Array.from({ length: 40 }, (_, k) => ({ sourceType: "HADITH", unitId: `copy ${k}`, normWords: famous }));
    const many = new Finder([...books, { sourceType: "HADITH", unitId: "other", normWords: other }], new Speech(), true);
    const found = many.propose(norms(`${filler(12)} من كان يؤمن بالله واليوم الآخر فليقل خيرا أو ليصمت ${filler(12)}`));
    expect(found.some((x) => x.unit === 40)).toBe(true);
    expect(found.filter((x) => x.unit < 40).length).toBe(5);
  });
  it("takes the verse's own words when a rarer one like them follows it", () => {
    const finder = new Finder([{ sourceType: "QURAN", unitId: "1:6", normWords: norms("اهدنا الصراط المستقيم") }], new Speech(), true);
    const said = norms("اياك نعبد واياك نستعين اهدنا الصراط المستقيم صراط الذين انعمت عليهم");
    expect(finder.propose(said).map((x) => x.pairs.map(([t]) => t))).toEqual([[4, 5, 6]]);
  });
  it("keeps one long quote whole across two windows", () => {
    const quote = tokenizeText(HADITHS[3].matn).length;
    const found = finder.propose(norms(`${filler(1585)} ${HADITHS[3].matn} ${filler(300)}`)).filter((x) => x.unit === 7);
    const best = found.sort((a, b) => b.pairs.length - a.pairs.length)[0];
    expect([best.pairs[0][0], best.pairs.at(-1)![0]]).toEqual([1585, 1585 + quote - 1]);
  });
});

describe("engine v6", () => {
  it("builds its index once for both profiles, and keeps one large engine at a time", () => {
    const sure = matcherFor({ corpus, engine: "v7" }) as any;
    expect(sure.withDoubtful).toBe(false);
    const loose = matcherFor({ corpus, engine: "v7", profile: "loose" }) as any;
    expect(loose).toBe(sure);
    expect(loose.withDoubtful).toBe(true);
    expect((matcherFor({ corpus, engine: "v7" }) as any).withDoubtful).toBe(false);
    matcherFor({ corpus, engine: "v6" });
    expect(matcherFor({ corpus, engine: "v7" })).not.toBe(sure);
  });
  it("computes the same probabilities as the trainer", () => {
    const rows = JSON.parse(fs.readFileSync(new URL("../models/v6/decision.check.json", import.meta.url), "utf8"));
    const model = new DecisionModel("v6", FEATURES);
    for (const r of rows) expect(model.probability(r.quran ? "QURAN" : "HADITH", r.x)).toBeCloseTo(r.p, 3);
  });
  it("computes the same probabilities as the trainer, v7", () => {
    const rows = JSON.parse(fs.readFileSync(new URL("../models/v7/decision.check.json", import.meta.url), "utf8"));
    const model = new DecisionModel("v7", FEATURES);
    for (const r of rows.first) expect(model.probability(r.quran ? "QURAN" : "HADITH", r.x)).toBeCloseTo(r.p, 3);
  });
  it("is a choice beside v5", () => {
    expect(parseEngineChoice("v6:loose")).toEqual({ engine: "v6", profile: "loose" });
    expect(parseEngineChoice("v7")).toEqual({ engine: "v7", profile: "normal" });
  });
  it("returns findings of v5's shape, sure ones first class and doubtful ones only when asked", () => {
    const lecture = words(`${filler(20)} قال الله تعالى من خشي الرحمن بالغيب وجاء بقلب منيب ادخلوها بسلام ذلك يوم الخلود ${filler(20)} وقال صلى الله عليه وسلم من غشنا فليس منا رواه مسلم ${filler(20)} وقال صلى الله عليه وسلم كل بني ادم خطاء وخير الخطائين التوابون ${filler(20)}`);
    const found = detect(lecture, { corpus, engine: "v6" });
    expect(found.map((f) => f.unitId)).toEqual(expect.arrayContaining(["50:33", "50:34", "Tirmidhi:2"]));
    for (const f of found) {
      expect(f.needsCheck).toBe(false);
      expect(f.probability).toBeGreaterThan(0);
      expect(f.canonicalText.length).toBeGreaterThan(5);
      expect(lecture[f.wordStartIdx]).toBeDefined();
    }
    const loose = detect(lecture, { corpus, engine: "v6", profile: "loose" });
    expect(loose.length).toBeGreaterThanOrEqual(found.length);
  });
  it("never hides a verse behind a hadith that holds it", () => {
    const said = "ان الحمد لله نستعينه ونستغفره ونعوذ بالله من شرور انفسنا ولا تقتلوا النفس التي حرم الله الا بالحق ثم يذكر حاجته";
    const found = detect(words(`${filler(20)} ${said} ${filler(20)}`), { corpus, engine: "v6" });
    const verses = found.flatMap((f) => [f, ...((f.embeddedQuran as any[]) ?? [])]).map((f) => f.unitId);
    expect(verses).toEqual(expect.arrayContaining(["17:33"]));
  });
  describe("select", () => {
    // two texts and what the decision step would say of them; no search
    const engine: any = new WahyEngineV6(AYAT, HADITHS, { v5Profile: "normal", v7: true }, []);
    engine.loadModel();
    const said = tokenizeText(Array.from({ length: 40 }, (_, k) => `كلمة${"ابتثجحخدذرزسشصضطظعغفقكلمنهوي"[k % 28]}${k}`).join(" "));
    engine._free = null;
    const candidate = (id: string, tokens: number[], raw: number) => ({
      kind: "HADITH", unit: engine.units.get(id), s: tokens[0], e: tokens.at(-1), v5: null, features: [], p: 0.9,
      x: { unit: 0, pairs: tokens.map((t, k) => [t, k]), raw, matched: tokens.length, exact: tokens.length, run: 3, runCost: 20, exactCost: raw, content: 3, fuzzy: 0, gaps: 0, mismatches: 0, top: 9 },
    });
    const id = (n: string) => [...engine.units.keys()].find((k: string) => k.endsWith(n)) as string;
    const spans = (all: any[]) => engine.select(all, said.map((t: any) => ({ ...t })), said.map((t: any) => t.norm)).map((f: any) => [f.unitId, f.tStart, f.tEnd]);
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
    const verse = (id: string, tokens: number[], raw: number) => ({ ...candidate(id, tokens, raw), kind: "QURAN" });
    const kinds = (all: any[]) => engine.select(all, said.map((t: any) => ({ ...t })), said.map((t: any) => t.norm))
      .map((f: any) => [f.sourceType, f.segments, (f.embeddedQuran ?? []).map((q: any) => [q.tStart, q.tEnd])]);
    it("takes a verse out of the hadith that holds it, also when the hadith comes in parts", () => {
      const hadith = candidate(id("Tirmidhi:2"), [...range(0, 5), ...range(12, 30)], 60);
      expect(kinds([hadith, verse(id("17:33"), range(16, 22), 20)])).toEqual([
        ["HADITH", [[0, 6], [12, 16]], []], ["QURAN", [[16, 23]], []], ["HADITH", [[23, 31]], []]]);
    });
    it("gives a word that two verses share to the surer one", () => {
      const [first, second] = [verse(id("17:33"), range(3, 9), 30), { ...verse(id("50:33"), range(9, 15), 30), p: 0.99 }];
      expect(kinds([first, second])).toEqual([["QURAN", [[3, 9]], []], ["QURAN", [[9, 16]], []]]);
      expect(kinds([verse(id("17:33"), [6, 9], 12), second])).toEqual([["QURAN", [[9, 16]], []]]);   // nothing else is left of it
      expect(kinds([{ ...first, p: 0.995 }, second])).toEqual([["QURAN", [[3, 10]], []], ["QURAN", [[10, 16]], []]]);
    });
    it("names verses that are recited one after the other, not a longer one that fits with holes", () => {
      const long = verse(id("17:33"), [...range(3, 9), ...range(12, 16)], 60), size = (n: string) => engine.units.get(n).length;
      const [one, two] = [verse("50:33", range(3, 2 + size("50:33")), 35), verse("50:34", range(3 + size("50:33"), 2 + size("50:33") + size("50:34")), 30)];
      expect(spans([long, one, two]).map((f: any) => f[0])).toEqual(["50:33", "50:34"]);
      expect(spans([long, one]).map((f: any) => f[0])).toContain("17:33");                       // alone it is the weaker one
    });
    it("names the verse that is recited whole, not a longer one that holds the same words", () => {
      const toks = range(3, 2 + engine.units.get("50:33").length), long = verse(id("17:33"), toks, 20);
      const guess = { ...long, v5: { ev: { t0: { unit: long.unit } } } };                       // what v5 would have said
      const middle = { ...guess, x: { ...guess.x, pairs: toks.map((t, k) => [t, k + 1]) } };
      expect(spans([middle, verse("50:33", toks, 20)]).map((f: any) => f[0])).toEqual(["50:33"]);
      expect(spans([guess, verse("50:33", toks, 20)]).map((f: any) => f[0])).toEqual([id("17:33")]);     // it begins with them too
      expect(spans([middle, verse("50:33", toks.slice(1), 20)]).map((f: any) => f[0])).toEqual([id("17:33")]);
    });
    it("believes a doubtful whole verse when the next one follows, and only then", () => {
      const size = engine.units.get("50:33").length, next = verse("50:34", range(3 + size, 2 + size + engine.units.get("50:34").length), 30);
      const doubtful = () => ({ ...verse("50:33", range(3, 2 + size), 12), p: 0.1 });
      expect(spans([doubtful(), next]).map((f: any) => f[0])).toEqual(["50:33", "50:34"]);
      expect(spans([doubtful()])).toEqual([]);
    });
    it("leaves a short verse inside the hadith, and cuts one that only touches it", () => {
      const hadith = candidate(id("Tirmidhi:2"), [...range(0, 5), ...range(12, 30)], 60);
      expect(kinds([hadith, verse(id("17:33"), range(16, 18), 20)])).toEqual([["HADITH", [[0, 6], [12, 31]], [[16, 19]]]]);
      expect(kinds([hadith, verse(id("17:33"), range(28, 33), 20)])).toEqual([["HADITH", [[0, 6], [12, 28]], []], ["QURAN", [[28, 34]], []]]);
    });

    it("keeps a quote that stands inside the explanation of a longer one", () => {
      expect(spans([candidate(id("Bukhari:3"), [...range(2, 7), ...range(20, 26)], 90), candidate(id("Tirmidhi:2"), range(11, 15), 30)]))
        .toEqual([[id("Bukhari:3"), 2, 27], [id("Tirmidhi:2"), 11, 16]]);
    });
    it("keeps the rest of a text that goes on where the stronger one stops", () => {
      expect(spans([candidate(id("Bukhari:3"), range(2, 9), 90), candidate(id("AbiDawud:4"), range(4, 14), 70)]))
        .toEqual([[id("Bukhari:3"), 2, 10], [id("AbiDawud:4"), 10, 15]]);
    });
    it("shows words that both explain once", () => {
      expect(spans([candidate(id("Bukhari:3"), range(2, 9), 90), candidate(id("AbiDawud:4"), range(4, 11), 60)])).toEqual([[id("Bukhari:3"), 2, 10]]);
    });
  });
  it("shows the opening of the Fatiha as verses, not as the hadith that tells of its reading", () => {
    const engine: any = new WahyEngineV6([...AYAT, ...FATIHA], [...HADITHS, ...READING], { v5Profile: "normal", v7: true }, []);
    engine.loadModel();
    const judged = engine.model.probability.bind(engine.model);
    engine.model.probability = (kind: string, x: number[]) => (kind === "HADITH" ? 0.9 : Math.min(0.05, judged(kind, x)));
    const found = engine.detect(`${filler(12)} بسم الله الرحمن الرحيم الحمد لله رب العالمين ${filler(12)}`);
    expect(found.map((f: any) => f.unitId)).toEqual(["1:1", "1:2"]);
  });
  it("finds nothing in plain speech", () => {
    expect(detect(words(filler(300)), { corpus, engine: "v6" })).toEqual([]);
  });
});
