// What ordinary scholarly speech looks like: word and word-pair counts from 40,000 written fatwas with their quotes
// taken out, and, for phrases of two and three words of the Quran, how often the same fatwas write them as a verse or plainly.
// Built by scripts/engine_v6/build_speech_stats.ts; the file holds counts only, no text of the fatwas.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { WordTable, sortedBy, type Arrays } from "./numbers.ts";

export const MODEL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../models/v6");
const MAX_COST = 10.5; // nats: no single word may prove a quote alone

export class Speech {
  private readonly words: WordTable;
  private readonly counts: Uint32Array;
  private readonly followers: Uint32Array;   // how many different words were seen after each word
  private readonly pairAt: Int32Array;       // word -> its pairs; one more at the end
  private readonly pairWord: Int32Array;     // pair -> the second word, sorted within the first
  private readonly pairCount: Uint32Array;
  private readonly total: number;
  private readonly phrases: WordTable;       // «two words» or «three more words» of the Quran
  private readonly phraseCounts: Uint32Array;   // phrase -> written as a verse, written plainly

  /** Reads the model file, or takes the arrays of a saved index. */
  constructor(from: string | Arrays = path.join(MODEL_DIR, "speech.bin.gz")) {
    const a: any = typeof from === "string" ? readModel(from) : from;
    this.words = new WordTable(a, "speech"); this.phrases = new WordTable(a, "phrase");
    this.counts = a.speechCounts; this.followers = a.speechFollowers; this.pairAt = a.speechPairAt; this.pairWord = a.speechPairWord;
    this.pairCount = a.speechPairCount; this.phraseCounts = a.phraseCounts; this.total = a.speechTotal[0];
  }

  arrays(): Arrays {
    return {
      ...this.words.arrays("speech"), ...this.phrases.arrays("phrase"), speechCounts: this.counts, speechFollowers: this.followers,
      speechPairAt: this.pairAt, speechPairWord: this.pairWord, speechPairCount: this.pairCount, phraseCounts: this.phraseCounts,
      speechTotal: Float64Array.of(this.total),
    };
  }

  /** Cost of a word alone, in nats: high = rare in ordinary speech. */
  wordCost(word: string): number {
    const id = this.words.find(word);
    return Math.min(MAX_COST, -Math.log(((id < 0 ? 0 : this.counts[id]) + 0.3) / (this.total + 1e5)));
  }

  /** Cost of each word given the one before it. A quote made of common words still stands out: «يد الله مع الجماعة»
   *  is four common words in an order that ordinary speech almost never has. */
  costs(words: readonly string[]): Float32Array {
    const out = new Float32Array(words.length);
    let previous = -1;
    for (let i = 0; i < words.length; i++) {
      const id = this.words.find(words[i]);
      const alone = ((id < 0 ? 0 : this.counts[id]) + 0.3) / (this.total + 1e5);
      let p = alone;
      if (previous >= 0 && id >= 0) {
        const count = this.counts[previous], trust = count / (count + this.followers[previous] + 3);
        p = trust * this.timesTogether(previous, id) / Math.max(1, count) + (1 - trust) * alone;
      }
      out[i] = Math.min(MAX_COST, -Math.log(p));
      previous = id;
    }
    return out;
  }

  private timesTogether(a: number, b: number): number {
    for (let from = this.pairAt[a], to = this.pairAt[a + 1] - 1; from <= to;) {
      const mid = (from + to) >> 1, w = this.pairWord[mid];
      if (w === b) return this.pairCount[mid];
      if (w < b) from = mid + 1; else to = mid - 1;
    }
    return 0;
  }

  /** [times written as a verse, times written plainly] for two or three neighbouring words of the Quran. */
  asVerse(...phrase: string[]): [number, number] {
    const id = this.phrases.find(phrase.join(" "));
    return id < 0 ? [0, 0] : [this.phraseCounts[2 * id], this.phraseCounts[2 * id + 1]];
  }
}

function readModel(file: string): Arrays {
  const raw = gunzipSync(fs.readFileSync(file));
  const headLength = raw.readUInt32LE(0);
  const head = JSON.parse(raw.subarray(4, 4 + headLength).toString("utf8"));
  const body = raw.buffer.slice(raw.byteOffset + 4 + headLength, raw.byteOffset + raw.length);
  const n: number = head.words.length, m: number = head.pairs, words = new WordTable(), phrases = new WordTable();
  for (const w of head.words) words.add(w);
  const a = new Uint32Array(body, 8 * n, m), b = new Uint32Array(body, 8 * n + 4 * m, m), c = new Uint32Array(body, 8 * n + 8 * m, m);
  const order = sortedBy(sortedBy(Int32Array.from(a, (_, k) => k), (k) => b[k], n), (k) => a[k], n), pairAt = new Int32Array(n + 1);
  for (let k = 0; k < m; k++) pairAt[a[k] + 1]++;
  for (let w = 0; w < n; w++) pairAt[w + 1] += pairAt[w];
  const phraseCounts = new Uint32Array(2 * head.verses.length);
  for (const [text, asVerse, plain] of head.verses) phraseCounts.set([asVerse, plain], 2 * phrases.add(text));
  return {
    ...words.arrays("speech"), ...phrases.arrays("phrase"), speechCounts: new Uint32Array(body, 0, n), speechFollowers: new Uint32Array(body, 4 * n, n),
    speechPairAt: pairAt, speechPairWord: order.map((k) => b[k]), speechPairCount: Uint32Array.from(order, (k) => c[k]), phraseCounts,
    speechTotal: Float64Array.of(head.tokens),
  };
}
