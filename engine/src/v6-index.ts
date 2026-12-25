// Engine v6's index over the books: where every two words stand one after the other (or with one word between them),
// looked up by how they sound, and every three words in a row of the Quran. Typed arrays only, like v5-index.ts.
import { HADITH, QURAN } from "./books.ts";
import { WordTable, sortedBy, textsAt, type Arrays } from "./numbers.ts";
import type { Speech } from "./v6-speech.ts";
import { HONORIFICS, letterPairs, letterSet, soundKey } from "./v6-words.ts";

/** The texts to search: the Books, or the few of a test. */
export interface Texts { readonly vocabulary: WordTable; readonly W: Int32Array; readonly start: Int32Array; readonly type: Uint8Array; readonly count: number }

/** "Kept" words are those that are not part of an honorific; they have places of their own, one after the other. */
export interface FinderIndex extends Arrays {
  keptStart: Int32Array;       // text -> its first kept place; one more at the end
  keptBlocks: Int32Array;      // see textsAt()
  keptWord: Int32Array;        // kept place -> word
  keptAt: Uint16Array | Int32Array;   // kept place -> which word of the text
  looks: Int32Array;           // word -> four numbers, see putLooks()
  cost: Float64Array;          // word -> what it costs in ordinary speech
  pairAt: Int32Array;          // hash of two sound keys -> its places in `pairs`
  pairs: Int32Array;           // kept places, those of the same two keys together; the first of them is marked with HEAD
  rareAt: Int32Array;          // sound key -> its places in `rare`; one more at the end
  rare: Int32Array;            // kept places of the Quran whose word is rare in ordinary speech
  verseAt: Int32Array;         // hash of three words -> its places in `verses`
  verses: Int32Array;          // places in the books
}                              // and the sound keys themselves: a WordTable named "key"

/** What two words are compared by at first sight, for the word at 4 * id: the set of its letters, the set of its neighbouring
 *  letters, its sound key and how many letters it has. Kept side by side because they are read together. */
export const LETTERS = 0, PAIRS = 1, KEY = 2, SIZE = 3;
export function putLooks(looks: Int32Array, id: number, word: string, key: number): void {
  looks[4 * id + LETTERS] = letterSet(word); looks[4 * id + PAIRS] = letterPairs(word); looks[4 * id + KEY] = key; looks[4 * id + SIZE] = word.length;
}

export const HEAD = 1 << 31, SKIP = 1 << 30, PLACE = SKIP - 1;   // SKIP: there is one word between the two
export const PAIR_BUCKETS = 1 << 20, VERSE_BUCKETS = 1 << 16;
const COUNTED = 1 << 22;

export function pairHash(a: number, b: number, skip: number): number {
  let x = Math.imul(a + 1, 0x9E3779B1) ^ Math.imul(b + 7, 0x85EBCA6B) ^ (skip * 0x27D4EB2F);
  x ^= x >>> 15; x = Math.imul(x, 0x2C1B3C6D); x ^= x >>> 13;
  return x & (COUNTED - 1);
}
export const verseHash = (a: number, b: number, c: number): number =>
  (Math.imul(a + 1, 0x9E3779B1) ^ Math.imul(b + 7, 0x85EBCA6B) ^ Math.imul(c + 3, 0x27D4EB2F)) >>> 16;

/** `maxHits`: pairs of sounds that are more common than this are not looked up; `rareWord`: from this cost on a word is rare. */
export function buildFinderIndex(texts: Texts, speech: Speech, maxHits: number, rareWord: number): FinderIndex {
  const { W, start, type, vocabulary, count } = texts, V = vocabulary.size;
  const phrases = new Map<number, number[][]>();
  for (const h of HONORIFICS) { const ids = h.map((w) => vocabulary.find(w)); phrases.set(ids[0], [...(phrases.get(ids[0]) ?? []), ids]); }

  const keptStart = new Int32Array(count + 1), keptPlace = new Int32Array(W.length);
  let n = 0;
  for (let u = 0; u < count; u++) {
    for (let p = start[u], end = start[u + 1]; p < end;) {
      const honorific = phrases.get(W[p])?.find((ids) => p + ids.length <= end && ids.every((id, k) => W[p + k] === id));
      if (honorific) p += honorific.length; else keptPlace[n++] = p++;
    }
    keptStart[u + 1] = n;
  }
  const longest = start.reduce((most, p, u) => Math.max(most, p - (u ? start[u - 1] : 0)), 0);
  const keptWord = keptPlace.slice(0, n).map((p) => W[p]), keptAt = longest > 65535 ? new Int32Array(n) : new Uint16Array(n);
  for (let u = 0; u < count; u++) for (let p = keptStart[u]; p < keptStart[u + 1]; p++) keptAt[p] = keptPlace[p] - start[u];

  // sound keys are numbered as they come up in the kept words
  const keys = new WordTable(), keyOf = new Int32Array(V).fill(-1), looks = new Int32Array(4 * V), cost = new Float64Array(V);
  const key = (id: number) => { if (keyOf[id] < 0) keyOf[id] = keys.add(soundKey(vocabulary.at(id))); };
  keptWord.forEach(key);
  for (let id = 0; id < V; id++) {
    const word = vocabulary.at(id);
    key(id); putLooks(looks, id, word, keyOf[id]); cost[id] = speech.wordCost(word);
  }

  // pairs by sound: counted first, then filled, then those of the same two keys brought together
  const K = keptWord.map((id) => keyOf[id]);
  const each = (f: (h: number, entry: number) => void) => {
    for (let u = 0; u < count; u++) {
      for (let p = keptStart[u], end = keptStart[u + 1]; p + 1 < end; p++) {
        f(pairHash(K[p], K[p + 1], 0), p);
        if (p + 2 < end) f(pairHash(K[p], K[p + 2], 1), p | SKIP);
      }
    }
  };
  const often = new Uint32Array(COUNTED), pairAt = new Int32Array(PAIR_BUCKETS + 1);
  each((h) => { often[h]++; });
  each((h) => { if (often[h] <= maxHits) pairAt[(h & (PAIR_BUCKETS - 1)) + 1]++; });
  for (let h = 0; h < PAIR_BUCKETS; h++) pairAt[h + 1] += pairAt[h];
  const pairs = new Int32Array(pairAt[PAIR_BUCKETS]), next = pairAt.slice(0, PAIR_BUCKETS);
  each((h, entry) => { if (often[h] <= maxHits) pairs[next[h & (PAIR_BUCKETS - 1)]++] = entry; });
  const second = (entry: number) => K[(entry & PLACE) + (entry & SKIP ? 2 : 1)];
  const others: number[] = [];
  for (let h = 0; h < PAIR_BUCKETS; h++) {
    for (let from = pairAt[h], end = pairAt[h + 1]; from < end;) {
      const head = pairs[from], a = K[head & PLACE], b = second(head);
      others.length = 0;
      let to = from;
      for (let q = from; q < end; q++) {
        const e = pairs[q];
        if ((e & SKIP) === (head & SKIP) && K[e & PLACE] === a && second(e) === b) pairs[to++] = e; else others.push(e);
      }
      pairs[from] = head | HEAD;
      for (let k = 0; k < others.length; k++) pairs[to + k] = others[k];
      from = to;
    }
  }

  const rareAt = new Int32Array(keys.size + 1), rarePlaces: number[] = [];
  for (let u = 0; u < count; u++) {
    if (type[u] === QURAN) for (let p = keptStart[u]; p < keptStart[u + 1]; p++) if (cost[keptWord[p]] >= rareWord) { rarePlaces.push(p); rareAt[K[p] + 1]++; }
  }
  for (let k = 0; k < keys.size; k++) rareAt[k + 1] += rareAt[k];
  const rare = sortedBy(Int32Array.from(rarePlaces), (p) => K[p], keys.size);

  const verseAt = new Int32Array(VERSE_BUCKETS + 1), threes: number[] = [];
  for (let u = 0; u < count; u++) if (type[u] === QURAN) for (let p = start[u]; p + 2 < start[u + 1]; p++) threes.push(p);
  for (const p of threes) verseAt[verseHash(W[p], W[p + 1], W[p + 2]) + 1]++;
  for (let h = 0; h < VERSE_BUCKETS; h++) verseAt[h + 1] += verseAt[h];
  const verses = new Int32Array(threes.length), fill = verseAt.slice(0, VERSE_BUCKETS);
  for (const p of threes) verses[fill[verseHash(W[p], W[p + 1], W[p + 2])]++] = p;

  return { keptStart, keptBlocks: textsAt(keptStart), keptWord, keptAt, looks, cost, pairAt, pairs, rareAt, rare, verseAt, verses, ...keys.arrays("key") };
}

/** The places in the books where these three words of the Quran stand one after the other, in the order of the mushaf. */
export function versesWith(texts: Texts, index: FinderIndex, a: number, b: number, c: number): number[] {
  const { W } = texts, { verseAt, verses } = index, h = verseHash(a, b, c), out: number[] = [];
  for (let q = verseAt[h]; q < verseAt[h + 1]; q++) { const p = verses[q]; if (W[p] === a && W[p + 1] === b && W[p + 2] === c) out.push(p); }
  return out;
}

/** Texts given by their words. */
export function textsOf(units: { sourceType: string; normWords: string[] }[]): Texts {
  const vocabulary = new WordTable(), W: number[] = [], start = [0];
  for (const u of units) { for (const w of u.normWords) W.push(vocabulary.add(w)); start.push(W.length); }
  return { vocabulary, W: Int32Array.from(W), start: Int32Array.from(start), type: Uint8Array.from(units, (u) => (u.sourceType === "QURAN" ? QURAN : HADITH)), count: units.length };
}
