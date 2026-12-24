// Sealed transcripts and their labels, from recognised words to the engine's tokens. No engine is run.
//   node scripts/engine_v6/sealed_lectures.ts <folder with <id>.json> <labels in words.json> <lectures.jsonl> <labels in tokens.json>
import fs from "node:fs";
import path from "node:path";
import { tokenizeText } from "../../engine/src/v3.js";

const [folder, labels, outLectures, outLabels] = process.argv.slice(2);
const quotes = JSON.parse(fs.readFileSync(labels, "utf8")), lines: string[] = [], moved: object[] = [];
for (const id of new Set<string>(quotes.map((q: any) => q.id))) {
  const words = JSON.parse(fs.readFileSync(path.join(folder, `${id}.json`), "utf8"));
  const r: string[] = [], w: string[] = [], first: number[] = [];
  for (const x of words) {
    first.push(r.length);
    for (const t of tokenizeText(x.word) as any[]) { r.push(t.raw); w.push(t.norm); }
  }
  first.push(r.length);
  lines.push(JSON.stringify({ id, r, w }));
  for (const q of quotes) if (q.id === id) moved.push({ ...q, s: first[q.s], e: first[q.e + 1] - 1 });
}
fs.writeFileSync(outLectures, lines.join("\n") + "\n");
fs.writeFileSync(outLabels, JSON.stringify(moved));
console.log(lines.length, "lectures", moved.length, "labels");
