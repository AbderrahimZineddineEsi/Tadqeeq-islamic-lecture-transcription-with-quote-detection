// Plain transcripts to the engine's words.  node scripts/laya_v4/tokens.ts <in.jsonl {id,text}|folder of <id>.json words> <out.jsonl>
import fs from "node:fs";
import path from "node:path";
import { tokenizeText } from "../../engine/src/v3.js";

const [from, out] = process.argv.slice(2);
const texts: { id: string; text: string }[] = fs.statSync(from).isDirectory()
  ? fs.readdirSync(from).filter((f) => f.endsWith(".json")).map((f) => ({ id: f.slice(0, -5), text: JSON.parse(fs.readFileSync(path.join(from, f), "utf8")).map((w: any) => w.word).join(" ") }))
  : fs.readFileSync(from, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
let n = 0;
fs.writeFileSync(out, texts.map(({ id, text }) => {
  const t = tokenizeText(text) as any[]; n += t.length;
  return JSON.stringify({ id, r: t.map((x) => x.raw), w: t.map((x) => x.norm) });
}).join("\n") + "\n");
console.log(texts.length, "texts", n, "words");
