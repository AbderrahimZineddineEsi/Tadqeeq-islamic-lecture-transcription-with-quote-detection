// Engine v5's index over the books: word weights, where every pair of neighbouring words and every rare word stands,
// and which rare words a damaged word may be. Typed arrays only, so it is small and can be saved and shared.
// The same content as the Maps that v5 had before: the same weights, the same places in the same order.
import { ADHKAR, HADITH, QURAN } from "./books.ts";
import type { Books } from "./books.ts";
import { hashOf, sortedBy, type Arrays } from "./numbers.ts";
import { isLowSpecWord, stripMedialAlefs } from "./v3.js";

/** The settings that decide what is in the index. The profiles normal and loose have the same ones. */
export interface IndexSettings { idfCap: number; lowSpecMul: number; bigramMinMass: number; bgMax: number; uniMax: number; uniMinW: number }

export interface V5Index extends Arrays {
  quranWeight: Float32Array; hadithWeight: Float32Array; adhkarWeight: Float32Array;   // word -> weight in that kind of text
  wmax: Float32Array;          // word -> its largest weight
  low: Uint8Array;             // word -> 1 for very common words (isLowSpecWord)
  shape: Int32Array;           // word -> first letter, last two letters and length, see shapeOf()
  bones: Int32Array;           // word -> hash of the word without inner alefs
  aside: Uint8Array;           // place -> 1 inside an honorific or aside of a hadith or dhikr
  second: Int32Array;          // first word -> its pairs in pairWord and pairAt
  pairWord: Int32Array;        // pair -> its second word, sorted within the first word
  pairAt: Int32Array;          // pair -> its places in `pairs`; empty for pairs that are too common to be used
  pairs: Int32Array;
  rareAt: Int32Array;          // word -> its places in `rare`; empty for words that are not rare
  rare: Int32Array;
  nearAt: Int32Array;          // key of a damaged form -> rare words that have it, see nearWords()
  nearWord: Int32Array;
  nearKey: Int32Array;
}

const NEAR_BITS = 19;

/** First letter (6 bits), last letter, last but one, length (5 bits): enough to reject most pairs of words at once. */
export function shapeOf(w: string): number {
  const n = w.length, letter = (i: number) => { const c = w.charCodeAt(i) - 0x620; return c >= 0 && c < 63 ? c : 63; };
  return letter(0) | letter(n - 1) << 6 | (n > 1 ? letter(n - 2) : 62) << 12 | Math.min(31, n) << 18;
}

/** `variantKeys`: the keys two words share when one may be an ASR spelling of the other; `parentheticals`: honorifics and asides. */
export function buildV5Index(books: Books, P: IndexSettings, variantKeys: (w: string) => Iterable<string>, parentheticals: string[][]): V5Index {
  const { W, start, type, vocabulary } = books, V = vocabulary.size, total = W.length, U = books.count;

  // type-specific document frequencies -> IDF weights
  const seenIn = [new Int32Array(V), new Int32Array(V), new Int32Array(V)], texts = [0, 0, 0], stamp = new Int32Array(V).fill(-1);
  for (let u = 0; u < U; u++) {
    const t = type[u], seen = seenIn[t];
    texts[t]++;
    for (let p = start[u]; p < start[u + 1]; p++) if (stamp[W[p]] !== u) { stamp[W[p]] = u; seen[W[p]]++; }
  }
  const weights = [new Float32Array(V), new Float32Array(V), new Float32Array(V)], wmax = new Float32Array(V), low = new Uint8Array(V);
  const shape = new Int32Array(V), bones = new Int32Array(V);
  for (let id = 0; id < V; id++) {
    const word = vocabulary.at(id);
    low[id] = isLowSpecWord(word) ? 1 : 0; shape[id] = shapeOf(word); bones[id] = hashOf(stripMedialAlefs(word));
    for (const t of [QURAN, HADITH, ADHKAR]) {
      // adhkar words are judged against hadith+adhkar usage (they overlap heavily)
      const df = t === ADHKAR ? seenIn[HADITH][id] + seenIn[ADHKAR][id] : seenIn[t][id];
      const N = t === ADHKAR ? texts[HADITH] + texts[ADHKAR] : texts[t];
      let w = Math.min(P.idfCap, Math.log((N + 1) / (df + 0.5)));
      if (w < 0) w = 0;
      if (low[id]) w *= P.lowSpecMul;
      weights[t][id] = w;
      if (df > 0 && w > wmax[id]) wmax[id] = w;
    }
  }

  // pairs of neighbouring words, sorted by first word, second word and place
  let places: Int32Array = new Int32Array(total), n = 0;
  for (let u = 0; u < U; u++) for (let p = start[u]; p + 1 < start[u + 1]; p++) if (wmax[W[p]] + wmax[W[p + 1]] >= P.bigramMinMass) places[n++] = p;
  places = sortedBy(sortedBy(places.subarray(0, n), (p) => W[p + 1], V), (p) => W[p], V);
  const second = new Int32Array(V + 1), pairWord: number[] = [], pairAt = [0];
  let kept = 0;
  for (let i = 0; i < n;) {
    const a = W[places[i]], b = W[places[i] + 1];
    let j = i;
    while (j < n && W[places[j]] === a && W[places[j] + 1] === b) j++;
    if (j - i <= P.bgMax) for (let k = i; k < j; k++) places[kept++] = places[k];
    pairWord.push(b); pairAt.push(kept); second[a + 1] = pairWord.length;
    i = j;
  }
  for (let a = 0; a < V; a++) second[a + 1] = Math.max(second[a + 1], second[a]);

  // every place of the rare words
  const often = new Int32Array(V), rareAt = new Int32Array(V + 1);
  for (let p = 0; p < total; p++) often[W[p]]++;
  for (let id = 0; id < V; id++) rareAt[id + 1] = rareAt[id] + (often[id] <= P.uniMax && wmax[id] >= P.uniMinW ? often[id] : 0);
  const rare = new Int32Array(rareAt[V]), next = rareAt.slice(0, V);
  for (let p = 0; p < total; p++) if (rareAt[W[p] + 1] > rareAt[W[p]]) rare[next[W[p]]++] = p;

  // damaged forms of the rare words: with one letter missing (d), without prefix (p), ending (s) or first letter (f)
  const keys: number[] = [], checks: number[] = [], owners: number[] = [];
  const add = (key: string, id: number) => { keys.push(hashOf(key) & ((1 << NEAR_BITS) - 1)); checks.push(hashOf(key, 0x2545F491)); owners.push(id); };
  for (let id = 0; id < V; id++) {
    if (rareAt[id + 1] === rareAt[id]) continue;
    const word = vocabulary.at(id);
    if (word.length >= 4) for (const form of oneLetterLess(word)) add("d" + form, id);
    for (const key of variantKeys(word)) add(key, id);
  }
  const order = sortedBy(Int32Array.from(keys, (_, i) => i), (i) => keys[i], 1 << NEAR_BITS), nearAt = new Int32Array((1 << NEAR_BITS) + 1);
  for (const k of keys) nearAt[k + 1]++;
  for (let k = 0; k < 1 << NEAR_BITS; k++) nearAt[k + 1] += nearAt[k];
  return {
    quranWeight: weights[QURAN], hadithWeight: weights[HADITH], adhkarWeight: weights[ADHKAR], wmax, low, shape, bones, aside: asides(books, parentheticals),
    second, pairWord: Int32Array.from(pairWord), pairAt: Int32Array.from(pairAt), pairs: places.slice(0, kept), rareAt, rare,
    nearAt, nearWord: order.map((i) => owners[i]), nearKey: order.map((i) => checks[i]),
  };
}

/** Marks the honorifics and asides in the hadiths and adhkar: at every place the first phrase of the list that fits. */
function asides(books: Books, phrases: string[][]): Uint8Array {
  const { W, start, type, vocabulary } = books, mask = new Uint8Array(W.length);
  const byFirst = new Map<number, number[][]>();
  for (const f of phrases) { const ids = f.map((w) => vocabulary.find(w)); byFirst.set(ids[0], [...(byFirst.get(ids[0]) ?? []), ids]); }
  for (let u = 0; u < books.count; u++) {
    if (type[u] === QURAN) continue;
    for (let p = start[u]; p < start[u + 1]; p++) {
      const phrase = byFirst.get(W[p])?.find((ids) => p + ids.length <= start[u + 1] && ids.every((id, k) => W[p + k] === id));
      if (phrase) mask.fill(1, p, p + phrase.length);
    }
  }
  return mask;
}

/** The word itself and the word without each of its letters in turn. */
export function* oneLetterLess(w: string): Generator<string> {
  yield w;
  for (let k = 0; k < w.length; k++) yield w.slice(0, k) + w.slice(k + 1);
}

/** The first `most` rare words that have a damaged form, in the order of the vocabulary. */
export function nearWords(index: V5Index, key: string, most: number): number[] {
  const { nearAt, nearWord, nearKey } = index, h = hashOf(key) & ((1 << NEAR_BITS) - 1), check = hashOf(key, 0x2545F491), out: number[] = [];
  for (let i = nearAt[h]; i < nearAt[h + 1] && out.length < most; i++) if (nearKey[i] === check) out.push(nearWord[i]);
  return out;
}

/** The place in `pairAt` of the pair of words a, b, or -1. */
export function pairOf(index: V5Index, a: number, b: number): number {
  let from = index.second[a], to = index.second[a + 1] - 1;
  while (from <= to) {
    const mid = (from + to) >> 1, w = index.pairWord[mid];
    if (w === b) return mid;
    if (w < b) from = mid + 1; else to = mid - 1;
  }
  return -1;
}
