// Runs an engine over lectures and writes its findings, one JSON line per lecture, for score.py and the Laya test.
//   node --max-old-space-size=3500 scripts/engine_v6/findings.ts --books data/v6/hadiths.json --lectures L.jsonl \
//        --out F.jsonl [--engine v7:loose] [--oof oof.json] [--envelopes] [--part 0/2]
// --oof: probabilities from train.py --save-oof, so each lecture is judged by a model that never saw it.
// --check 0.03: also findings the engine doubts more than usual (to label them for training).
// --envelopes: also what Laya reads for each finding (envelope 3, passages).
import fs from "node:fs";
import { parseArgs } from "node:util";
import { detect, matcherFor, parseEngineChoice } from "../../engine/src/detect.ts";
import { envelopes } from "../../engine/src/envelopes.ts";

const { values: a } = parseArgs({ options: {
  corpus: { type: "string", default: "data/corpus.json" }, books: { type: "string" }, lectures: { type: "string" }, out: { type: "string" },
  engine: { type: "string", default: "v7:loose" }, oof: { type: "string" }, envelopes: { type: "boolean" }, part: { type: "string", default: "0/1" },
  check: { type: "string" },
} });
const read = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const corpus = JSON.parse(fs.readFileSync(a.corpus!, "utf8"));
if (a.books) corpus.hadiths = JSON.parse(fs.readFileSync(a.books, "utf8")).hadiths;
const options = { corpus, ...parseEngineChoice(a.engine!) };
const engine = matcherFor(options);
const oof = a.oof ? JSON.parse(fs.readFileSync(a.oof, "utf8")) : null;
let current: { p: number; s: number; e: number; id: string }[] = [], at = 0;
if (oof) {
  // the model is asked once per candidate, in order: answer with the cross-validated probability
  const model = engine.model ?? (engine.loadModel(), engine.model);
  model.probability = () => current[at++].p;
}
if (a.check) {
  const model = engine.model ?? (engine.loadModel(), engine.model);
  for (const kind of ["QURAN", "HADITH"]) model.bars[kind] = { ...model.bars[kind], check: Number(a.check) };
}
const [k, n] = a.part!.split("/").map(Number);
let words = 0, ms = 0;
if (a.out) fs.writeFileSync(a.out, "");
read(a.lectures!).forEach((d, i) => {
  if (i % n !== k) return;
  current = oof?.[d.id] ?? []; at = 0;
  if (oof && !oof[d.id]) return;
  const w = d.r.map((word: string, j: number) => ({ word, start: j, end: j + 1 }));
  const t = Date.now(), found = detect(w, options);
  ms += Date.now() - t; words += w.length;
  if (oof && at !== current.length) throw new Error(`${d.id}: ${at} candidates, the cross-validation had ${current.length}`);
  fs.appendFileSync(a.out!, JSON.stringify({
    id: d.id,
    f: found.map((x) => ({
      s: x.tStart, e: (x.tEnd as number) - 1, type: x.sourceType, id: x.unitId, refs: x.candidateUnitIds, ref: x.displayRef, p: x.probability,
      check: Boolean(x.needsCheck), segments: x.segments,
      inside: ((x.embeddedQuran as any[]) ?? []).map((q) => ({ s: q.tStart, e: q.tEnd - 1, type: "QURAN", id: q.unitId, ref: q.displayRef })),
    })),
    envelopes: a.envelopes ? envelopes(found, w, 3, { ...options, passages: true }) : undefined,
  }) + "\n");
});
console.log(words, "words", Math.round((ms / Math.max(1, words)) * 1000), "ms/1000 words, memory", Math.round(process.memoryUsage().rss / 1e6), "MB");
