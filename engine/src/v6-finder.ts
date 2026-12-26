// Engine v6, step 1 and 2: propose places in the Quran and the hadith books that a stretch of speech may be quoting.
//
// Finding: every pair of neighbouring words (or words with one between them) is looked up by sound key, so a
// misheard word still leads to its verse. Pairs that point to the same place in the same text form a cluster.
// Aligning: each cluster is compared word by word, allowing gaps, wrong words and asides. A word that matches earns
// what it would have cost in ordinary speech (v6-speech.ts), so the score says how much better "he is quoting this
// text" explains the words than "he is just talking".
import { Books, QURAN } from "./books.ts";
import { WordTable, textsAt } from "./numbers.ts";
import { KEY, LETTERS, PAIRS, PAIR_BUCKETS, PLACE, SIZE, SKIP, buildFinderIndex, pairHash, putLooks, textsOf, versesWith, type FinderIndex, type Texts } from "./v6-index.ts";
import { introductions, letterDistance, soundKey, withoutHonorifics } from "./v6-words.ts";
import type { Speech } from "./v6-speech.ts";

/** A text given by its words, for a finder without books. */
export interface TextUnit { sourceType: string; unitId: string; normWords: string[] }

export interface Proposal {
  unit: number;                  // index in the unit list
  pairs: [number, number][];     // [transcript token, word of the unit], in order
  /** evidence, used by the decision step */
  raw: number; matched: number; exact: number; run: number; runCost: number; exactCost: number;
  content: number; fuzzy: number; gaps: number; mismatches: number; top: number;
}

const WINDOW = 1600, OVERLAP = 200;      // tokens; a long lecture costs time, not memory
const OPTIONS = { minRaw: 11, maxHits: 2500, minCluster: 8, perPlace: 10, copies: 5, rareWord: 9, rareHomes: 12, gapOpen: 1.4, gapNext: 0.75, mismatch: 2.2, hole: 2.5, spokenHole: 4, bookHole: 0.5 };

/** One matched word pair of an alignment, with the hole before it. */
interface Step { t: number; j: number; gain: number; earned: number; exact: boolean; content: boolean; gaps: number; mismatches: number; lost: number }

/** Where to compare: a unit, a stretch of speech, and how far apart the two run. */
interface Place { unit: number; from: number; to: number; dMin: number; dMax: number }

/** Neighbouring word pairs that point to the same place in the same text. mass = what its spoken words prove. */
interface Cluster extends Place { d: number; last: number; mass: number }

export class Finder {
  // The books as numbers (v6-index.ts). A word of the books has its number there, other spoken words get the next ones
  private texts: Texts;
  private index: FinderIndex;
  private sounds: WordTable;             // sound keys of the books' words
  private others = new WordTable();
  private looks: Int32Array;             // word id -> its letters and its sound key, see putLooks(); the key is -1 when no book has a word of this sound
  private cost: Float64Array;            // word id -> cost alone
  private W: Int32Array; private J: Uint16Array | Int32Array; private start: Int32Array;
  private seenKey = new Float64Array(1 << 18).fill(-1); private seenCost = new Float32Array(1 << 18);
  private back = new Uint8Array(4e6); private row = new Float32Array(4000); private col = new Float32Array(4000);
  // the words of the text in one alignment, see putLooks(), and how many letters of each may change
  private sets = new Int32Array(4000); private twos = new Int32Array(4000); private keys = new Int32Array(4000); private sizes = new Int32Array(4000); private most = new Int32Array(4000);
  // what they earn against one spoken word and with which step, and the few that match
  private earns = new Float64Array(4000).fill(-OPTIONS.mismatch); private kind = new Uint8Array(4000).fill(4); private same = new Int32Array(4000);
  private rowFrom = new Int32Array(WINDOW + 2); private rowTo = new Int32Array(WINDOW + 2);      // row -> its first and last cell that was looked at
  private hits = { next: new Int32Array(1 << 14), d: new Int32Array(1 << 14), t: new Int32Array(1 << 14) };
  private hitsOf: { first: Int32Array; last: Int32Array; mass: Float64Array };       // text -> its chain of hits
  private blocks: Int32Array;            // see textsAt()

  private v7: boolean;
  private speech: Speech;

  /** v7 = the wider search: copies of one hadith share a seat, rare words of verses, a second look beside a cluster. */
  constructor(units: Books | TextUnit[], speech: Speech, v7 = false) {
    this.v7 = v7;
    this.speech = speech; this.texts = units instanceof Books ? units : textsOf(units);
    const make = () => buildFinderIndex(this.texts, speech, OPTIONS.maxHits, OPTIONS.rareWord);
    const index = this.index = units instanceof Books ? units.index("v6 finder", make) : make(), count = this.texts.count;
    this.sounds = new WordTable(index, "key");
    this.W = index.keptWord; this.J = index.keptAt; this.start = index.keptStart;
    // with room for the spoken words that no book has
    this.looks = longer(index.looks); this.cost = longer(index.cost);
    this.blocks = textsAt(this.texts.start);
    this.hitsOf = { first: new Int32Array(count).fill(-1), last: new Int32Array(count), mass: new Float64Array(count) };
  }

  propose(tokens: string[]): Proposal[] {
    const out: Proposal[] = [], ofUnit = new Map<number, number[]>();     // unit -> its places in `out`
    for (let from = 0; ; from += WINDOW - OVERLAP) {
      const part = tokens.slice(from, from + WINDOW);
      for (const x of [...this.byPairs(part), ...this.byVerse(part)]) {
        for (const c of x.pairs) c[0] += from;
        const known = ofUnit.get(x.unit) ?? [], twin = known.find((k) => out[k].pairs[0][0] <= last(x)[0] && x.pairs[0][0] <= last(out[k])[0]);
        if (twin === undefined) { known.push(out.length); ofUnit.set(x.unit, known); out.push(x); } else out[twin] = joined(out[twin], x);
      }
      if (from + WINDOW >= tokens.length) return out;
    }
  }

  /** The best agreement between one unit and the words around [from, to] that touches them, or null. */
  compare(unit: number, tokens: string[], from: number, to: number): Proposal | null {
    const lo = Math.max(0, from - 20), part = tokens.slice(lo, to + 21), keep = withoutHonorifics(part);
    if (keep.length < 2 || keep.length > WINDOW) return null;
    const spoken = keep.map((i) => part[i]), T = spoken.map((w) => this.wordId(w));
    // the whole unit is compared, so no place in it has to be known; very long texts are left to propose()
    const found = this.align({ unit, from: 0, to: T.length - 1, dMin: this.start[unit] - T.length, dMax: this.start[unit + 1] }, T, this.earnings(spoken), keep);
    let best: Proposal | null = null;
    for (const x of found) {
      for (const c of x.pairs) c[0] += lo;
      if (x.pairs[0][0] <= to && last(x)[0] >= from && (!best || x.raw > best.raw)) best = x;
    }
    return best;
  }

  /** What each spoken word proves when it is also in the text; words that introduce a quote prove nothing. */
  private earnings(spoken: string[]): Float32Array {
    const costs = this.speech.costs(spoken), intro = introductions(spoken);
    for (let i = 0; i < costs.length; i++) if (intro[i]) costs[i] = 0;
    return costs;
  }

  private wordId(w: string): number {
    const V = this.texts.vocabulary.size, known = this.texts.vocabulary.find(w), size = this.others.size;
    if (known >= 0) return known;
    const id = V + this.others.add(w);
    if (this.others.size === size) return id;
    if (4 * id === this.looks.length) this.looks = longer(this.looks);
    if (id === this.cost.length) this.cost = longer(this.cost);
    putLooks(this.looks, id, w, this.sounds.find(soundKey(w))); this.cost[id] = this.speech.wordCost(w);
    return id;
  }

  private word(id: number): string { const V = this.texts.vocabulary.size; return id < V ? this.texts.vocabulary.at(id) : this.others.at(id - V); }
  private keyOf(id: number): number { return this.looks[4 * id + KEY]; }
  private isQuran(unit: number): boolean { return this.texts.type[unit] === QURAN; }

  /** What it costs to believe that word `a` was heard where the book has `b`; -1 = they are different words. */
  private misheard(a: number, b: number): number {
    const key = a * 2097152 + b, slot = (Math.imul(a, 0x9E3779B1) ^ Math.imul(b, 0x85EBCA6B)) >>> 14;
    if (this.seenKey[slot] === key) return this.seenCost[slot];
    this.seenKey[slot] = key; this.seenCost[slot] = this.compareLetters(this.word(a), this.word(b), this.keyOf(a) === this.keyOf(b));
    return this.seenCost[slot];
  }

  private compareLetters(x: string, y: string, sameSound: boolean): number {
    const short = Math.min(x.length, y.length);
    if (sameSound && short >= 2) return Math.abs(x.length - y.length) > 2 ? 2 : 1;
    if (short < 3 || x === "الله" || y === "الله") return -1;
    const max = short >= 7 ? 2.5 : short >= 5 ? 2 : 1, d = letterDistance(x, y, max);
    return d <= max ? (short <= 3 ? 2.5 : 1) + d * 1.3 : -1;
  }

  private byPairs(tokens: string[]): Proposal[] {
    const keep = withoutHonorifics(tokens), n = keep.length;
    if (n < 2) return [];
    const spoken = keep.map((i) => tokens[i]), T = spoken.map((w) => this.wordId(w)), S = T.map((id) => this.keyOf(id));
    const costs = this.earnings(spoken);
    const { pairAt, pairs, keptBlocks } = this.index, { start, W, looks } = this, { first, last: latest, mass: most } = this.hitsOf;
    let hits = this.hits, H = 0;         // a hit: place in the corpus minus place in speech, and 2 x first token, + 1 when a token was skipped
    first.fill(-1);
    // the hits of a unit are a chain in the order of speech; `most` is more than all its clusters together can weigh
    const look = (t: number, step: number) => {
      const a = S[t], b = S[t + step], weight = Math.min(9, costs[t]) + Math.min(9, costs[t + step]) + (step > 1 ? Math.min(9, costs[t + 1]) : 0);
      if (a < 0 || b < 0) return;
      for (let skip = 0; skip < 2; skip++) {
        const h = pairHash(a, b, skip) & (PAIR_BUCKETS - 1), end = pairAt[h + 1];
        for (let q = pairAt[h]; q < end; q++) {
          const head = pairs[q], at = head & PLACE;
          const same = Number((head & SKIP) !== 0) === skip && looks[4 * W[at] + KEY] === a && looks[4 * W[at + 1 + skip] + KEY] === b;
          for (; ; q++) {
            if (same) {
              const p = pairs[q] & PLACE;
              let u = keptBlocks[p >> 5];
              while (start[u + 1] <= p) u++;
              if (H === hits.d.length) hits = this.hits = { next: longer(hits.next, 2 * H), d: longer(hits.d, 2 * H), t: longer(hits.t, 2 * H) };
              hits.d[H] = p - t; hits.t[H] = 2 * t + step - 1; hits.next[H] = -1;
              if (first[u] < 0) { first[u] = H; most[u] = weight; } else { hits.next[latest[u]] = H; most[u] += weight; }
              latest[u] = H++;
            }
            if (q + 1 === end || pairs[q + 1] < 0) break;      // the next one begins another pair of sounds
          }
          if (same) break;
        }
      }
    };
    for (let t = 0; t + 1 < n; t++) { look(t, 1); if (t + 2 < n) look(t, 2); }

    const clusters: Cluster[] = [];
    let open: Cluster[] = [];
    const close = () => { for (const c of open) if (c.mass >= OPTIONS.minCluster) clusters.push(c); if (open.length) open = []; };
    for (let u = 0; u < first.length; u++) for (let q = most[u] < OPTIONS.minCluster - 1e-6 ? -1 : first[u]; q >= 0; q = hits.next[q]) {
      const d = hits.d[q], t = hits.t[q] >> 1, e = t + 1 + (hits.t[q] & 1);
      let c = open.find((x) => Math.abs(x.d - d) <= 10 && t - x.to <= 18);
      if (!c) open.push((c = { unit: u, d, from: t, to: e, dMin: d, dMax: d, last: -1, mass: 0 }));
      c.d = d; c.dMin = Math.min(c.dMin, d); c.dMax = Math.max(c.dMax, d);
      if (this.v7) {
        if (t > c.last) c.mass += Math.min(9, costs[t]);
        if (e > c.last) c.mass += Math.min(9, costs[e]);
      } else for (let z = Math.max(c.last + 1, t); z <= e; z += Math.max(1, e - t)) c.mass += Math.min(9, costs[z]); // also counts a skipped word
      c.last = Math.max(c.last, e); c.to = Math.max(c.to, e);
      if (hits.next[q] < 0) close();
    }
    if (this.v7) for (const c of this.byRareWord(T, S, clusters)) clusters.push(c);
    // the strongest clusters of every place in speech; the Quran and the hadiths do not compete for the same seats
    clusters.sort((a, b) => b.mass - a.mass);
    const seats = [new Uint16Array(n), new Uint16Array(n)], out: Proposal[] = [];
    const copies = new Map<number, number>();
    for (const c of clusters) {
      // the same hadith stands in many books: its copies share one seat, or they would push every other text out
      const words = (c.from * n + c.to) * 1024 + Math.min(1023, Math.round(c.mass * 4)), copy = this.v7 ? copies.get(words) ?? 0 : 0;
      if (copy >= OPTIONS.copies) continue;
      const taken = seats[this.isQuran(c.unit) ? 0 : 1], full = OPTIONS.perPlace;
      if (taken[(c.from + c.to) >> 1] >= full && taken[c.from] >= full && taken[c.to] >= full) continue;
      copies.set(words, copy + 1);
      if (!copy) for (let t = c.from; t <= c.to; t++) taken[t]++;
      out.push(...this.withRepeats(c, T, costs, keep));
    }
    return out;
  }

  /** A verse of which only one word was heard well enough to be looked up: a rare word that few verses have is reason
   *  enough to compare them. The comparison itself still needs a second word. */
  private byRareWord(T: number[], S: number[], clusters: Cluster[]): Cluster[] {
    const known = new Set<number>(), n = T.length, out: Cluster[] = [], { rareAt, rare, keptBlocks } = this.index;
    for (const c of clusters) if (this.isQuran(c.unit)) for (let t = c.from; t <= c.to; t++) known.add(c.unit * n + t);
    for (let t = 0; t < n; t++) {
      if (this.cost[T[t]] < OPTIONS.rareWord || S[t] < 0) continue;
      const from = rareAt[S[t]], to = rareAt[S[t] + 1];
      if (to - from > OPTIONS.rareHomes) continue;
      for (const p of rare.subarray(from, to)) {
        let unit = keptBlocks[p >> 5];
        while (this.start[unit + 1] <= p) unit++;
        const d = p - t;
        if (!known.has(unit * n + t)) out.push({ unit, d, from: t, to: t, dMin: d, dMax: d, last: t, mass: 0 });
      }
    }
    return out;
  }

  /** One comparison follows the text once. A quote said twice in a row is one cluster, so the words of the cluster that
   *  the comparison left on either side are compared again by themselves. */
  private withRepeats(c: Place, T: number[], costs: Float32Array, keep: number[], lo = 0, hi = T.length - 1): Proposal[] {
    const found = this.align(c, T, costs, keep, lo, hi);
    if (found === NOTHING) return found;       // a part of these words cannot do better
    // The comparison looks at 14 words more on either side and keeps the best agreement only. When that lies beside the
    // cluster (even one rare word, which proves nothing alone), the words of the cluster are compared by themselves.
    if (this.v7 && c.to - c.from < 40 && !found.some((x) => x.pairs[0][0] <= keep[c.to] && last(x)[0] >= keep[c.from])) {
      return [...found, ...this.align(c, T, costs, keep, Math.max(lo, c.from), Math.min(hi, c.to))];
    }
    if (!found.length) return found;
    const from = keep.indexOf(Math.min(...found.map((x) => x.pairs[0][0]))), to = keep.indexOf(Math.max(...found.map((x) => last(x)[0])));
    if (from - c.from >= 3) found.push(...this.withRepeats({ ...c, to: from - 1 }, T, costs, keep, lo, from - 1));
    if (c.to - to >= 3) found.push(...this.withRepeats({ ...c, from: to + 1 }, T, costs, keep, to + 1, hi));
    return found;
  }

  private align(c: Place, T: number[], costs: Float32Array, keep: number[], lo = 0, hi = T.length - 1): Proposal[] {
    const { W, back, row: H, col: F, cost, looks, sets, twos, keys, sizes, most, earns, kind, same, rowFrom, rowTo } = this, O = OPTIONS;
    const a = Math.max(lo, c.from - 14), b = Math.min(hi, c.to + 14);
    const ja = Math.max(this.start[c.unit], a + c.dMin - 6), jb = Math.min(this.start[c.unit + 1] - 1, b + c.dMax + 6);
    const nt = b - a + 1, nj = jb - ja + 1, w = nj + 1;
    if (nj < 2 || w > H.length || (nt + 1) * w > back.length) return [];
    for (let j = 0; j <= nj; j++) { H[j] = 0; F[j] = -1e9; }
    for (let j = 1; j <= nj; j++) {
      const at = 4 * W[ja + j - 1];
      sets[j] = looks[at + LETTERS]; twos[j] = looks[at + PAIRS]; keys[j] = looks[at + KEY]; sizes[j] = looks[at + SIZE]; most[j] = sizes[j] < 5 ? 2 : 4;
    }
    let best = 0, bi = 0, bj = 0, first = w, final = 0;      // first, final: the columns above zero in the row before
    for (let i = 1; i <= nt; i++) {
      const id = T[a + i - 1], earned = costs[a + i - 1], line = i * w;
      // What the words of the text earn against this one: a mismatch, but for the few in `alike`. Only the cells that a
      // gain or a cell above zero leads to are looked at, from `from` to `to` and on while a hole goes on; all others are zero
      let from = first, to = final + 1, alike = 0;
      const set = looks[4 * id + LETTERS], two = looks[4 * id + PAIRS], key = looks[4 * id + KEY], long = looks[4 * id + SIZE], short = long < 5;
      for (let j = 1; j <= nj; j++) {
        // Most words are different at first sight. Two wrong letters are allowed, one in a short word: a changed letter
        // changes two letters of the set at most, a letter too many or too few changes one
        const changed = ones(set ^ sets[j]), apart = Math.abs(long - sizes[j]), limit = short ? 2 : most[j];
        if (changed + apart > limit && key !== keys[j]) continue;
        const book = W[ja + j - 1];
        let gain = earned;
        if (id !== book) {
          // a changed letter changes two neighbouring pairs into two others
          if (changed > 5 || (key !== keys[j] && ones(two ^ twos[j]) > 2 * limit)) continue;
          const m = this.misheard(id, book);
          if (m < 0) continue;
          gain = Math.min(earned, cost[book]) - m;
        }
        earns[j] = gain; kind[j] = 1; same[alike++] = j;
        if (gain > 0) { if (j < from) from = j; if (j > to) to = j; }
      }
      let E = -1e9, diagonal = H[from - 1], left = 0, j = from;
      first = w; final = 0;
      for (; j <= nj && (j <= to || E > O.gapNext || left > O.gapOpen); j++) {
        const up = H[j];
        E = Math.max(E - O.gapNext, left - O.gapOpen);
        const f = (F[j] = Math.max(F[j] - O.gapNext, up - O.gapOpen));
        let step = kind[j], v = diagonal + earns[j];
        if (E > v) { v = E; step = 2; }
        if (f > v) { v = f; step = 3; }
        if (v <= 0) { v = 0; step = 0; } else { if (first === w) first = j; final = j; }
        diagonal = up; H[j] = v; left = v; back[line + j] = step;
        if (v > best) { best = v; bi = i; bj = j; }
      }
      rowFrom[i] = from; rowTo[i] = j - 1;
      while (alike) { earns[same[--alike]] = -O.mismatch; kind[same[alike]] = 4; }
    }
    if (best < O.minRaw * 0.6) return NOTHING;
    const steps: Step[] = [];
    let gap = 0;       // the kind of hole we are in: the first word of a hole costs more than the next ones
    for (let i = bi, j = bj; i > 0 && j > 0;) {
      const step = j < rowFrom[i] || j > rowTo[i] ? 0 : back[i * w + j];
      if (step === 0) break;
      if (step === 1) {
        const id = T[a + i - 1], book = W[ja + j - 1], earned = costs[a + i - 1];
        const gain = id === book ? earned : Math.min(earned, cost[book]) - Math.max(0, this.misheard(id, book));
        steps.push({ t: a + i - 1, j: ja + j - 1, gain, earned, exact: id === book, content: cost[book] > 6, gaps: 0, mismatches: 0, lost: 0 });
      } else {
        const hole = steps[steps.length - 1];   // the hole before this pair
        if (step === 4) { hole.mismatches++; hole.lost += O.mismatch; }
        else { hole.gaps++; hole.lost += gap === step ? O.gapNext : O.gapOpen; }
      }
      gap = step;
      if (step !== 2) i--;
      if (step !== 3) j--;
    }
    steps.reverse();
    return this.pieces(c.unit, (this.v7 && this.isQuran(c.unit) && this.wholeVerse(c.unit, steps, T, costs, lo, hi)) || steps, keep);
  }

  /** All words of the verse one after the other where the comparison found some of them: then they are the quote. A word
   *  that comes back right after the verse («الصراط المستقيم صراط الذين») may be worth more and would pull it apart. */
  private wholeVerse(unit: number, steps: Step[], T: number[], costs: Float32Array, lo: number, hi: number): Step[] | null {
    const begin = this.start[unit], size = this.start[unit + 1] - begin;
    if (size < 2) return null;
    for (const x of [steps[0], steps[steps.length - 1]]) {
      const from = x.t - (x.j - begin);
      if (from < lo || from + size - 1 > hi) continue;
      let k = 0;
      while (k < size && T[from + k] === this.W[begin + k]) k++;
      if (k < size) continue;
      return Array.from({ length: size }, (_, n) => ({
        t: from + n, j: begin + n, gain: costs[from + n], earned: costs[from + n], exact: true, content: this.cost[T[from + n]] > 6, gaps: 0, mismatches: 0, lost: 0,
      }));
    }
    return null;
  }

  /** An alignment goes on over the sheikh's own words as long as some common word further on is also in the text.
   *  Here every hole must be paid for by what stands behind it: the best stretch is kept, and what was cut off is
   *  looked at again by itself, because he may quote, explain, and go on quoting. */
  private pieces(unit: number, steps: Step[], keep: number[]): Proposal[] {
    if (steps.length < 2) return [];
    const O = OPTIONS;
    let best = 0, from = 0, to = -1, sum = 0, begin = 0;
    steps.forEach((x, k) => {
      if (k > 0) {
        const spoken = x.t - steps[k - 1].t - 1, book = x.j - steps[k - 1].j - 1;
        if (spoken || book) sum -= O.hole + O.spokenHole * Math.max(0, spoken - 1) + O.bookHole * Math.max(0, book - 1);
      }
      if (sum <= 0) { sum = 0; begin = k; }
      sum += x.gain;
      if (sum > best) { best = sum; from = begin; to = k; }
    });
    if (to < from) return [];
    // a verse may itself begin with "Allah said": taken back when the verse that follows is sure
    if (this.isQuran(unit) && best >= 2 * O.minRaw) {
      const follows = (k: number) => steps[k].exact && steps[k].earned === 0 && steps[k + 1].t === steps[k].t + 1 && steps[k + 1].j === steps[k].j + 1;
      while (from > 0 && follows(from - 1)) from--;
    }
    const rest = [...this.pieces(unit, steps.slice(0, from), keep), ...this.pieces(unit, steps.slice(to + 1), keep)];
    const x: Proposal = {
      unit, pairs: [], raw: 0, matched: 0, exact: 0, run: 0, runCost: 0, exactCost: 0, content: 0, fuzzy: 0,
      gaps: 0, mismatches: 0, top: 0,
    };
    let run = 0, runCost = 0;
    for (let k = from; k <= to; k++) {
      const p = steps[k];
      if (k > from) {
        x.raw -= p.lost; x.gaps += p.gaps; x.mismatches += p.mismatches;
        if (p.gaps || p.mismatches) { run = 0; runCost = 0; }
      }
      x.raw += p.gain; x.matched++; x.top = Math.max(x.top, p.earned);
      if (p.exact) {
        x.exact++; x.exactCost += p.earned; run++; runCost += p.earned;
        x.run = Math.max(x.run, run); x.runCost = Math.max(x.runCost, runCost);
      } else { x.fuzzy++; run = 0; runCost = 0; }
      if (p.content) x.content++;
      x.pairs.push([keep[p.t], this.J[p.j]]);
    }
    return x.matched >= 2 && x.raw >= O.minRaw * 0.6 ? [x, ...rest] : rest;
  }

  /** Word-for-word stretches of the Quran, three words or more. Scholars repeat famous verses so often that their
   *  words look like ordinary speech, so they are judged by how written fatwas treat them: as a verse, or plainly. */
  private byVerse(tokens: string[]): Proposal[] {
    const out: Proposal[] = [], costs = this.speech.costs(tokens);
    const { W, start, vocabulary } = this.texts, id = tokens.map((w) => vocabulary.find(w));
    for (let i = 0; i + 2 < tokens.length;) {
      const at = versesWith(this.texts, this.index, id[i], id[i + 1], id[i + 2]);
      if (!at.length) { i++; continue; }
      let run = 0, homes: [number, number][] = [];   // the verses that hold the longest run
      for (const p of at) {
        let unit = this.blocks[p >> 5];
        while (start[unit + 1] <= p) unit++;
        let n = 3;
        while (i + n < tokens.length && p + n < start[unit + 1] && W[p + n] === id[i + n]) n++;
        if (n > run) { run = n; homes = []; }
        if (n === run && homes.length < 8) homes.push([unit, p - start[unit]]);
      }
      let raw = 0, top = 0, content = 0;
      for (let k = i; k < i + run; k++) {
        raw += costs[k]; top = Math.max(top, costs[k]);
        if (this.speech.wordCost(tokens[k]) > 6) content++;
      }
      for (const [unit, j] of homes) {
        out.push({
          unit, pairs: Array.from({ length: run }, (_, k) => [i + k, j + k]), raw, matched: run, exact: run, run,
          runCost: raw, exactCost: raw, content, fuzzy: 0, gaps: 0, mismatches: 0, top,
        });
      }
      i += run - 1;
    }
    return out;
  }
}

/** Two overlapping agreements with the same text: the better one, or both in one when each continues the other (a
 *  quote longer than the shared part of two windows). */
function joined(a: Proposal, b: Proposal): Proposal {
  const [x, y] = a.pairs[0][0] <= b.pairs[0][0] ? [a, b] : [b, a];
  const before = x.pairs.filter((p) => p[0] < y.pairs[0][0] && p[1] < y.pairs[0][1]);
  const better = a.raw >= b.raw ? a : b;
  if (last(y)[0] <= last(x)[0] || y.pairs[0][1] > last(x)[1] + 3 || before.length + y.pairs.length <= better.pairs.length) return better;
  const out = { ...better, pairs: [...before, ...y.pairs] }, grow = out.pairs.length / better.pairs.length;
  for (const k of ["raw", "matched", "exact", "exactCost", "content", "fuzzy", "gaps", "mismatches"] as const) out[k] *= grow;
  return out;
}

const last = (x: Proposal): [number, number] => x.pairs[x.pairs.length - 1];

/** What a comparison gives when even its best agreement is too weak. */
const NOTHING: Proposal[] = [];

/** How many bits of x are set. */
function ones(x: number): number {
  x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0F0F0F0F, 0x01010101) >>> 24;
}

/** The same numbers with more room behind them. */
function longer<T extends Int32Array | Float64Array>(a: T, n = a.length + 4096): T {
  const b = new (a.constructor as new (n: number) => T)(n);
  b.set(a as any);
  return b;
}
