// Builds engine/models/v6/speech.bin.gz: what ordinary scholarly speech looks like (read by engine/src/v6-speech.ts).
//   node --max-old-space-size=3500 scripts/engine_v6/build_speech_stats.ts <fatwas.csv> <corpus.json> <open_hadith_data.json> <out.bin.gz>
// The csv is Daleel's data/multi_scholar_clean.csv (columns question, answer). Two things are counted:
//   - words and word pairs of the fatwas after their quotes are taken out (marked quotes, heavily vocalised words,
//     and any five words in a row that a verse or a hadith has);
//   - for two and three neighbouring words of the Quran: how often the fatwas write them as a verse, or plainly.
// Only counts are stored, no text of the fatwas.
import fs from "node:fs";
import { gzipSync } from "node:zlib";
import { tokenizeText } from "../../engine/src/v3.js";
import { withoutHonorifics } from "../../engine/src/v6-words.ts";

const [csv, corpusFile, hadithFile, out] = process.argv.slice(2);
const MARKED = /«[^»]{0,900}»|"[^"]{0,900}"|“[^”]{0,900}”|\{[^}]{0,1500}\}|﴿[^﴾]{0,1500}﴾|\(\([^)]{0,900}\)\)|\[[^\]]{0,80}\]/g;
const vowels = (w: string) => (w.match(/[\u064B-\u0652\u0670]/g) ?? []).length;
const norms = (text: string): string[] => (tokenizeText(text) as any[]).map((t) => t.norm);

/** Rows of a csv file; quoted fields may hold commas, line breaks and doubled quotes. */
function* rows(text: string): Generator<string[]> {
  let row: string[] = [], i = 0;
  while (i < text.length) {
    let field = "";
    if (text[i] === '"') {
      for (i++; ; ) {
        const q = text.indexOf('"', i);
        field += text.slice(i, q);
        if (text[q + 1] !== '"') { i = q + 1; break; }
        field += '"'; i = q + 2;
      }
    } else {
      const from = i;
      while (i < text.length && text[i] !== "," && text[i] !== "\n") i++;
      field = text.slice(from, i).replace(/\r$/, "");
    }
    row.push(field);
    if (text[i] === "\r") i++;
    if (text[i] === ",") { i++; continue; }
    i++; yield row; row = [];
  }
}

const corpus = JSON.parse(fs.readFileSync(corpusFile, "utf8")), hadiths = JSON.parse(fs.readFileSync(hadithFile, "utf8")).hadiths;
const ayat: string[][] = corpus.ayat.map((a: any) => norms(a.t));

// five words in a row of a verse or hadith, unless so common that they are ordinary speech
const ids = new Map<string, number>(), fives = new Uint8Array(1 << 25);
const five = (a: number[], i: number) => { let h = 0; for (let k = 0; k < 5; k++) { h = Math.imul(h ^ a[i + k], 0x9E3779B1); h ^= h >>> 13; } return (h >>> 0) & (fives.length - 1); };
for (const w of [...ayat, ...hadiths.map((h: any) => norms(h.matn || h.t))]) {
  const a = withoutHonorifics(w).map((i) => { let id = ids.get(w[i]); if (id === undefined) ids.set(w[i], (id = ids.size + 1)); return id; });
  for (let i = 0; i + 5 <= a.length; i++) { const h = five(a, i); if (fives[h] < 255) fives[h]++; }
}
const phrases = new Map<string, [number, number]>();
const ofQuran = new Set<string>();
for (const w of ayat) for (const n of [2, 3]) for (let i = 0; i + n <= w.length; i++) ofQuran.add(w.slice(i, i + n).join(" "));

const words = new Map<string, number>(), count: number[] = [], followers: number[] = [], pairs = new Map<number, number>();
const PAIR = 4194304;
let total = 0;
function speech(text: string): void {
  // heavily vocalised words are unmarked scripture on these sites
  const clean = text.replace(MARKED, " | ").split(/\s+/).map((w) => (vowels(w) >= 3 ? "|" : w)).join(" ");
  for (const part of clean.split("|")) {
    const all = norms(part), w = withoutHonorifics(all).map((i) => all[i]), a = w.map((x) => ids.get(x) ?? 0), hide = new Uint8Array(w.length);
    for (let i = 0; i + 5 <= a.length; i++) { const d = fives[five(a, i)]; if (d > 0 && d <= 60) hide.fill(1, i, i + 5); }
    let previous = -1;
    w.forEach((x, i) => {
      if (hide[i]) { previous = -1; return; }
      let id = words.get(x);
      if (id === undefined) { words.set(x, (id = words.size)); count.push(0); followers.push(0); }
      count[id]++; total++;
      if (previous >= 0) {
        const key = previous * PAIR + id, seen = pairs.get(key) ?? 0;
        if (!seen) followers[previous]++;
        pairs.set(key, seen + 1);
      }
      previous = id;
    });
  }
}
function verses(answer: string): void {
  let inside = false;
  const w: string[] = [], marked: number[] = [];
  for (const x of answer.replace(/[{﴿}﴾]/g, " $& ").split(/\s+/)) {
    if (x === "{" || x === "﴿") inside = true;
    else if (x === "}" || x === "﴾") inside = false;
    else for (const t of norms(x)) { w.push(t); marked.push(inside || vowels(x) >= 2 ? 1 : 0); }
  }
  for (const n of [2, 3]) for (let i = 0; i + n <= w.length; i++) {
    const key = w.slice(i, i + n).join(" ");
    if (!ofQuran.has(key)) continue;
    let seen = phrases.get(key);
    if (!seen) phrases.set(key, (seen = [0, 0]));
    let m = 0;
    for (let k = i; k < i + n; k++) m += marked[k];
    seen[m >= 2 ? 0 : 1]++;
  }
}
let head: string[] | null = null, fatwas = 0;
for (const row of rows(fs.readFileSync(csv, "utf8").replace(/^\uFEFF/, ""))) {
  if (!head) { head = row; continue; }
  const question = row[head.indexOf("question")] ?? "", answer = row[head.indexOf("answer")] ?? "";
  speech(`${question} . ${answer}`.replace(/\n/g, " ")); verses(answer); fatwas++;
}

const kept = [...pairs].filter(([, c]) => c >= 3).map(([k, c]) => [Math.floor(k / PAIR), k % PAIR, c]);
const used = new Set(kept.flatMap(([a, b]) => [a, b])), names = [...words.keys()];
const order = names.map((_, i) => i).filter((i) => count[i] >= 2 || used.has(i)).sort((a, b) => count[b] - count[a] || a - b);
const at = new Map(order.map((old, i) => [old, i]));
const P = kept.map(([a, b, c]) => [at.get(a)!, at.get(b)!, c]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
let json = Buffer.from(JSON.stringify({ words: order.map((i) => names[i]), pairs: P.length, tokens: total, verses: [...phrases].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, [m, n]]) => [k, m, n]) }));
json = Buffer.concat([json, Buffer.alloc((4 - ((json.length + 4) % 4)) % 4, " ")]);
const size = Buffer.alloc(4);
size.writeUInt32LE(json.length);
const numbers = (x: number[]) => Buffer.from(Uint32Array.from(x).buffer);
fs.writeFileSync(out, gzipSync(Buffer.concat([
  size, json, numbers(order.map((i) => count[i])), numbers(order.map((i) => followers[i])), ...[0, 1, 2].map((k) => numbers(P.map((p) => p[k]))),
]), { level: 9 }));
console.log(fatwas, "fatwas,", total, "words of speech,", order.length, "different words,", P.length, "pairs,", phrases.size, "verse phrases");
