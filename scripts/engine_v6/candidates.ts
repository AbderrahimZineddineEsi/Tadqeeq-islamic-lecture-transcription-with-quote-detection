// Writes every candidate of engine v7 with its measurements, one JSON line per lecture: the input of train.py.
//   node --max-old-space-size=3500 scripts/engine_v6/candidates.ts <corpus.json>[,<hadiths.json>] <lectures.jsonl> <out.jsonl> [part/parts]
// A lecture line is {"id": ..., "r": [raw words], "w": [normalised words]}. Lectures already in <out> are skipped.
import fs from "node:fs";
import { BUILTIN_ADHKAR_DATA } from "../../engine/src/shared.js";
import { FEATURES, WahyEngineV6 } from "../../engine/src/v6.ts";

const [corpusFile, lectures, out, part = "0/1"] = process.argv.slice(2);
const [k, n] = part.split("/").map(Number);
const [main, books] = corpusFile.split(",");
const corpus = JSON.parse(fs.readFileSync(main, "utf8"));
if (books) corpus.hadiths = JSON.parse(fs.readFileSync(books, "utf8")).hadiths;
let t = Date.now();
const engine = new WahyEngineV6(corpus.ayat, corpus.hadiths, { maxTranscriptGap: 10, maxVerseGap: 2, v7: true }, BUILTIN_ADHKAR_DATA as any);
console.log("built in", Date.now() - t, "ms,", engine.unitList.length, "units");
const read = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const done = new Set(fs.existsSync(out) ? read(out).map((d) => d.id) : []);
let words = 0, ms = 0;
read(lectures).forEach((d, i) => {
  if (i % n !== k || done.has(d.id)) return;
  t = Date.now();
  const all = engine.candidates(d.r.join(" "), d.w);
  ms += Date.now() - t; words += d.w.length;
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  fs.appendFileSync(out, JSON.stringify({
    id: d.id, features: FEATURES,
    c: all.map((c) => ({ s: c.s, e: c.e, type: c.unit.sourceType, id: c.unit.unitId, ref: c.unit.displayRef, x: c.features.map(round) })),
  }) + "\n");
});
console.log(words, "words", Math.round((ms / words) * 1000), "ms/1000 words, memory", Math.round(process.memoryUsage().rss / 1e6), "MB");
