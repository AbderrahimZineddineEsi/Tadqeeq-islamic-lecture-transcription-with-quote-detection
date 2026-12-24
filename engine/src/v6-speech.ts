// What ordinary scholarly speech looks like: word and word-pair counts from 40,000 written fatwas with their quotes
// taken out, and, for phrases of two and three words of the Quran, how often the same fatwas write them as a verse or plainly.
// Built by scripts/engine_v6/build_speech_stats.py; the file holds counts only, no text of the fatwas.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const MODEL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../models/v6");
const MAX_COST = 10.5; // nats: no single word may prove a quote alone
const PAIR = 4194304;  // word ids stay below this

export class Speech {
  private ids = new Map<string, number>();
  private counts: Uint32Array;
  private followers: Uint32Array;   // how many different words were seen after each word
  private pairs = new Map<number, number>();
  private total = 0;
  private verses = new Map<string, [number, number]>();

  constructor(file = path.join(MODEL_DIR, "speech.bin.gz")) {
    const raw = gunzipSync(fs.readFileSync(file));
    const headLength = raw.readUInt32LE(0);
    const head = JSON.parse(raw.subarray(4, 4 + headLength).toString("utf8"));
    const body = raw.buffer.slice(raw.byteOffset + 4 + headLength, raw.byteOffset + raw.length);
    const n: number = head.words.length, m: number = head.pairs;
    head.words.forEach((w: string, i: number) => this.ids.set(w, i));
    this.counts = new Uint32Array(body, 0, n);
    this.followers = new Uint32Array(body, 4 * n, n);
    const a = new Uint32Array(body, 8 * n, m), b = new Uint32Array(body, 8 * n + 4 * m, m), c = new Uint32Array(body, 8 * n + 8 * m, m);
    for (let k = 0; k < m; k++) this.pairs.set(a[k] * PAIR + b[k], c[k]);
    this.total = head.tokens;
    head.verses.forEach((v: [string, number, number]) => this.verses.set(v[0], [v[1], v[2]]));
  }

  /** Cost of a word alone, in nats: high = rare in ordinary speech. */
  wordCost(word: string): number {
    const id = this.ids.get(word);
    return Math.min(MAX_COST, -Math.log(((id === undefined ? 0 : this.counts[id]) + 0.3) / (this.total + 1e5)));
  }

  /** Cost of each word given the one before it. A quote made of common words still stands out: «يد الله مع الجماعة»
   *  is four common words in an order that ordinary speech almost never has. */
  costs(words: readonly string[]): Float32Array {
    const out = new Float32Array(words.length);
    let previous = -1;
    for (let i = 0; i < words.length; i++) {
      const id = this.ids.get(words[i]) ?? -1;
      const alone = ((id < 0 ? 0 : this.counts[id]) + 0.3) / (this.total + 1e5);
      let p = alone;
      if (previous >= 0 && id >= 0) {
        const count = this.counts[previous], trust = count / (count + this.followers[previous] + 3);
        p = trust * (this.pairs.get(previous * PAIR + id) ?? 0) / Math.max(1, count) + (1 - trust) * alone;
      }
      out[i] = Math.min(MAX_COST, -Math.log(p));
      previous = id;
    }
    return out;
  }

  /** [times written as a verse, times written plainly] for two or three neighbouring words of the Quran. */
  asVerse(...phrase: string[]): [number, number] {
    return this.verses.get(phrase.join(" ")) ?? [0, 0];
  }
}
