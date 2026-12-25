// Runs an engine over lectures and writes its findings, one JSON line per lecture, for score.py and the Laya test.
//   node --max-old-space-size=3500 scripts/engine_v6/findings.ts --books data/v6/hadiths.json --lectures L.jsonl \
//        --out F.jsonl [--engine v7:loose] [--oof oof.json] [--envelopes] [--part 0/2]
// --oof: probabilities from train.py --save-oof, so each lecture is judged by a model that never saw it.
// --oof2: the same for the second stage (train.py second --save-oof).
// --pool P.jsonl: instead of findings, what the second stage must learn from: every finding of the first stage's low bars.
// --check 0.03: also findings the engine doubts more than usual (to label them for training).
// --envelopes: also what Laya reads for each finding (envelope 3, passages).
import fs from "node:fs";
import { parseArgs } from "node:util";
import { detect, matcherFor, parseEngineChoice } from "../../engine/src/detect.ts";
import { envelopes } from "../../engine/src/envelopes.ts";
import { tokenizeText } from "../../engine/src/v3.js";
import { SECOND_FEATURES, type Judged } from "../../engine/src/v6.ts";

const { values: a } = parseArgs({ options: {
  corpus: { type: "string", default: "data/corpus.json" }, books: { type: "string" }, lectures: { type: "string" }, out: { type: "string" },
  engine: { type: "string", default: "v7:loose" }, oof: { type: "string" }, oof2: { type: "string" }, pool: { type: "string" }, envelopes: { type: "boolean" }, part: { type: "string", default: "0/1" },
  check: { type: "string" },
} });
const read = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const corpus = JSON.parse(fs.readFileSync(a.corpus!, "utf8"));
if (a.books) corpus.hadiths = JSON.parse(fs.readFileSync(a.books, "utf8")).hadiths;
const options = { corpus, ...parseEngineChoice(a.engine!) };
const engine = matcherFor(options);
const oof = a.oof ? JSON.parse(fs.readFileSync(a.oof, "utf8")) : null, oof2 = a.oof2 ? JSON.parse(fs.readFileSync(a.oof2, "utf8")) : null;
let second: number[] = [], judged = 0;
let current: { p: number; s: number; e: number; id: string }[] = [], at = 0;
if (oof) {
  // the model is asked once per candidate, in order: answer with the cross-validated probability
  const model = engine.model ?? (engine.loadModel(), engine.model);
  model.probability = () => current[at++].p;
  Object.defineProperty(model, "hasSecond", { value: Boolean(oof2) });
  if (oof2) model.second = () => second[judged++];
}
if (a.check) {
  const model = engine.model ?? (engine.loadModel(), engine.model);
  for (const kind of ["QURAN", "HADITH"]) model.bars[kind] = { ...model.bars[kind], check: Number(a.check) };
}
/** The second stage's rows for one lecture, measured by the engine itself. */
function pool(text: string) {
  engine.loadModel();
  const tokens = tokenizeText(text), words = tokens.map((t: any) => t.norm), all = engine.candidates(text, words);
  for (const c of all) c.p = engine.keepSure(c, engine.model.probability(c.kind, c.features), engine.model.firstBar);
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  return engine.pool(all, tokens, words).map((j: Judged) => ({
    kind: j.kind, p: round(j.first), id: j.finding.unitId, round: j.round, segments: j.finding.segments, x: j.features.map(round),
  }));
}
if (a.pool) fs.writeFileSync(a.pool, "");
const [k, n] = a.part!.split("/").map(Number);
let words = 0, ms = 0;
if (a.out) fs.writeFileSync(a.out, "");
read(a.lectures!).forEach((d, i) => {
  if (i % n !== k) return;
  current = oof?.[d.id] ?? []; at = 0;
  if (oof && !oof[d.id]) return;
  second = oof2?.[d.id] ?? []; judged = 0;
  if (a.pool) return void fs.appendFileSync(a.pool, JSON.stringify({ id: d.id, features: SECOND_FEATURES, f: pool(d.r.join(" ")) }) + "\n");
  const w = d.r.map((word: string, j: number) => ({ word, start: j, end: j + 1 }));
  const t = Date.now(), found = detect(w, options);
  ms += Date.now() - t; words += w.length;
  if (oof2 && judged !== second.length) throw new Error(`${d.id}: ${judged} findings judged, the cross-validation had ${second.length}`);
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
