// Engine v6, step 1 and 2: propose places in the Quran and the hadith books that a stretch of speech may be quoting.
//
// Finding: every pair of neighbouring words (or words with one between them) is looked up by sound key, so a
// misheard word still leads to its verse. Pairs that point to the same place in the same text form a cluster.
// Aligning: each cluster is compared word by word, allowing gaps, wrong words and asides. A word that matches earns
// what it would have cost in ordinary speech (v6-speech.ts), so the score says how much better "he is quoting this
// text" explains the words than "he is just talking".
import { introductions, letterDistance, sound, soundKey, withoutHonorifics } from "./v6-words.ts";
import type { Speech } from "./v6-speech.ts";

/** What the finder needs of a corpus unit (engine v5's units have these). */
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
const BUCKETS = 1 << 22;

/** One matched word pair of an alignment, with the hole before it. */
interface Step { t: number; j: number; gain: number; earned: number; exact: boolean; content: boolean; gaps: number; mismatches: number; lost: number }

/** Where to compare: a unit, a stretch of speech, and how far apart the two run. */
interface Place { unit: number; from: number; to: number; dMin: number; dMax: number }

/** Neighbouring word pairs that point to the same place in the same text. mass = what its spoken words prove. */
interface Cluster extends Place { d: number; last: number; mass: number }

export class Finder {
  private words: string[] = [];
  private ids = new Map<string, number>();
  private keyIds = new Map<string, number>();
  private keyOf: number[] = [];          // word id -> sound key id
  private letters: number[] = [];        // word id -> bit set of its letters, a quick "cannot be alike" test
  private cost: number[] = [];           // word id -> cost alone
  private W: Int32Array; private K: Int32Array; private U: Int32Array; private J: Int32Array; private start: Int32Array;
  private bucketStart: Uint32Array; private bucket: Int32Array;
  private seenKey = new Float64Array(1 << 20).fill(-1); private seenCost = new Float32Array(1 << 20);
  private back = new Uint8Array(4e6); private row = new Float32Array(4000); private col = new Float32Array(4000);
  private rareAt = new Map<number, number[]>();    // sound key id -> places of rare words in the Quran
  private verseAt = new Map<string, number[]>();   // three words of the Quran -> unit, word, unit, word, ...

  private v7: boolean;
  private units: TextUnit[];
  private speech: Speech;

  /** v7 = the wider search: copies of one hadith share a seat, rare words of verses, a second look beside a cluster. */
  constructor(units: TextUnit[], speech: Speech, v7 = false) {
    this.v7 = v7;
    this.units = units; this.speech = speech;
    const kept = units.map((u) => withoutHonorifics(u.normWords));
    const total = kept.reduce((n, k) => n + k.length, 0);
    this.W = new Int32Array(total); this.K = new Int32Array(total); this.U = new Int32Array(total); this.J = new Int32Array(total);
    this.start = new Int32Array(units.length + 1);
    let p = 0;
    units.forEach((u, ui) => {
      this.start[ui] = p;
      for (const j of kept[ui]) {
        const id = this.wordId(u.normWords[j]);
        this.W[p] = id; this.K[p] = this.keyOf[id]; this.U[p] = ui; this.J[p] = j;
        if (this.v7 && u.sourceType === "QURAN" && this.cost[id] >= OPTIONS.rareWord) {
          const at = this.rareAt.get(this.K[p]);
          if (at) at.push(p); else this.rareAt.set(this.K[p], [p]);
        }
        p++;
      }
      if (u.sourceType === "QURAN") {
        for (let j = 0; j + 2 < u.normWords.length; j++) {
          const key = u.normWords.slice(j, j + 3).join(" ");
          const at = this.verseAt.get(key);
          if (at) at.push(ui, j); else this.verseAt.set(key, [ui, j]);
        }
      }
    });
    this.start[units.length] = p;
    // word pairs by sound key: counted first, then filled (one flat array instead of millions of small ones)
    const { K, U } = this;
    const count = new Uint32Array(BUCKETS + 1);
    const each = (f: (h: number, i: number) => void) => {
      for (let i = 0; i < total; i++) {
        if (i + 1 < total && U[i + 1] === U[i]) f(bucketOf(K[i], K[i + 1], 0), i);
        if (i + 2 < total && U[i + 2] === U[i]) f(bucketOf(K[i], K[i + 2], 1), i);
      }
    };
    each((h) => { count[h + 1]++; });
    for (let h = 0; h < BUCKETS; h++) count[h + 1] += count[h];
    this.bucket = new Int32Array(count[BUCKETS]);
    const next = count.slice(0, BUCKETS);
    each((h, i) => { this.bucket[next[h]++] = i; });
    this.bucketStart = count;
  }

  propose(tokens: string[]): Proposal[] {
    const out: Proposal[] = [];
    for (let from = 0; ; from += WINDOW - OVERLAP) {
      const part = tokens.slice(from, from + WINDOW);
      for (const x of [...this.byPairs(part), ...this.byVerse(part)]) {
        for (const c of x.pairs) c[0] += from;
        const twin = out.findIndex((y) => y.unit === x.unit && y.pairs[0][0] <= last(x)[0] && x.pairs[0][0] <= last(y)[0]);
        if (twin < 0) out.push(x); else out[twin] = joined(out[twin], x);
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
    let id = this.ids.get(w);
    if (id === undefined) {
      id = this.words.length;
      this.ids.set(w, id); this.words.push(w);
      const key = soundKey(w);
      let k = this.keyIds.get(key);
      if (k === undefined) this.keyIds.set(key, (k = this.keyIds.size));
      this.keyOf.push(k);
      let bits = 0;
      for (const c of w) bits |= 1 << (sound(c).charCodeAt(0) % 31);
      this.letters.push(bits); this.cost.push(this.speech.wordCost(w));
    }
    return id;
  }

  /** What it costs to believe that word `a` was heard where the book has `b`; -1 = they are different words. */
  private misheard(a: number, b: number): number {
    let differ = this.letters[a] ^ this.letters[b], n = 0;
    while (differ) { differ &= differ - 1; if (++n > 5) return -1; }
    const key = a * 2097152 + b, slot = (Math.imul(a, 0x9E3779B1) ^ Math.imul(b, 0x85EBCA6B)) >>> 12;
    if (this.seenKey[slot] === key) return this.seenCost[slot];
    const x = this.words[a], y = this.words[b], short = Math.min(x.length, y.length);
    let cost = -1;
    if (this.keyOf[a] === this.keyOf[b] && short >= 2) cost = Math.abs(x.length - y.length) > 2 ? 2 : 1;
    else if (short >= 3 && x !== "الله" && y !== "الله") {
      const max = short >= 7 ? 2.5 : short >= 5 ? 2 : 1, d = letterDistance(x, y, max);
      if (d <= max) cost = (short <= 3 ? 2.5 : 1) + d * 1.3;
    }
    this.seenKey[slot] = key; this.seenCost[slot] = cost;
    return cost;
  }

  private byPairs(tokens: string[]): Proposal[] {
    const keep = withoutHonorifics(tokens), n = keep.length;
    if (n < 2) return [];
    const spoken = keep.map((i) => tokens[i]), T = spoken.map((w) => this.wordId(w)), S = T.map((id) => this.keyOf[id]);
    const costs = this.earnings(spoken);
    const hits: number[] = [];           // place in the corpus minus place in speech, unit, first token, last token
    const look = (t: number, step: number) => {
      for (let skip = 0; skip < 2; skip++) {
        const h = bucketOf(S[t], S[t + step], skip), a = this.bucketStart[h], b = this.bucketStart[h + 1];
        if (b - a > OPTIONS.maxHits) continue;
        for (let q = a; q < b; q++) {
          const p = this.bucket[q];
          if (this.K[p] === S[t] && this.K[p + 1 + skip] === S[t + step]) hits.push(p - t, this.U[p], t, t + step);
        }
      }
    };
    for (let t = 0; t + 1 < n; t++) { look(t, 1); if (t + 2 < n) look(t, 2); }

    const H = hits.length / 4, order = new Float64Array(H);
    const span = 2 ** Math.ceil(Math.log2(H + 1));
    for (let i = 0; i < H; i++) order[i] = (hits[i * 4 + 1] * n + hits[i * 4 + 2]) * span + i;
    order.sort();
    const clusters: Cluster[] = [];
    let open: Cluster[] = [], unit = -1;
    const close = () => { for (const c of open) if (c.mass >= OPTIONS.minCluster) clusters.push(c); if (open.length) open = []; };
    for (let q = 0; q < H; q++) {
      const i = (order[q] % span) * 4, d = hits[i], u = hits[i + 1], t = hits[i + 2], e = hits[i + 3];
      if (u !== unit) { close(); unit = u; }
      let c = open.find((x) => Math.abs(x.d - d) <= 10 && t - x.to <= 18);
      if (!c) open.push((c = { unit: u, d, from: t, to: e, dMin: d, dMax: d, last: -1, mass: 0 }));
      c.d = d; c.dMin = Math.min(c.dMin, d); c.dMax = Math.max(c.dMax, d);
      if (this.v7) {
        if (t > c.last) c.mass += Math.min(9, costs[t]);
        if (e > c.last) c.mass += Math.min(9, costs[e]);
      } else for (let z = Math.max(c.last + 1, t); z <= e; z += Math.max(1, e - t)) c.mass += Math.min(9, costs[z]); // also counts a skipped word
      c.last = Math.max(c.last, e); c.to = Math.max(c.to, e);
    }
    close();
    if (this.v7) for (const c of this.byRareWord(T, S, clusters)) clusters.push(c);
    // the strongest clusters of every place in speech; the Quran and the hadiths do not compete for the same seats
    clusters.sort((a, b) => b.mass - a.mass);
    const seats = [new Uint16Array(n), new Uint16Array(n)], out: Proposal[] = [];
    const copies = new Map<number, number>();
    for (const c of clusters) {
      // the same hadith stands in many books: its copies share one seat, or they would push every other text out
      const words = (c.from * n + c.to) * 1024 + Math.min(1023, Math.round(c.mass * 4)), copy = this.v7 ? copies.get(words) ?? 0 : 0;
      if (copy >= OPTIONS.copies) continue;
      const taken = seats[this.units[c.unit].sourceType === "QURAN" ? 0 : 1], full = OPTIONS.perPlace;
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
    const known = new Set<number>(), n = T.length, out: Cluster[] = [];
    for (const c of clusters) if (this.units[c.unit].sourceType === "QURAN") for (let t = c.from; t <= c.to; t++) known.add(c.unit * n + t);
    for (let t = 0; t < n; t++) {
      if (this.cost[T[t]] < OPTIONS.rareWord) continue;
      const at = this.rareAt.get(S[t]);
      if (!at || at.length > OPTIONS.rareHomes) continue;
      for (const p of at) {
        const unit = this.U[p], d = p - t;
        if (!known.has(unit * n + t)) out.push({ unit, d, from: t, to: t, dMin: d, dMax: d, last: t, mass: 0 });
      }
    }
    return out;
  }

  /** One comparison follows the text once. A quote said twice in a row is one cluster, so the words of the cluster that
   *  the comparison left on either side are compared again by themselves. */
  private withRepeats(c: Place, T: number[], costs: Float32Array, keep: number[], lo = 0, hi = T.length - 1): Proposal[] {
    const found = this.align(c, T, costs, keep, lo, hi);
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
    const { W, back, row: H, col: F, cost } = this, O = OPTIONS;
    const a = Math.max(lo, c.from - 14), b = Math.min(hi, c.to + 14);
    const ja = Math.max(this.start[c.unit], a + c.dMin - 6), jb = Math.min(this.start[c.unit + 1] - 1, b + c.dMax + 6);
    const nt = b - a + 1, nj = jb - ja + 1, w = nj + 1;
    if (nj < 2 || w > H.length || (nt + 1) * w > back.length) return [];
    for (let j = 0; j <= nj; j++) { H[j] = 0; F[j] = -1e9; back[j] = 0; }
    let best = 0, bi = 0, bj = 0;
    for (let i = 1; i <= nt; i++) {
      const id = T[a + i - 1], earned = costs[a + i - 1], line = i * w;
      let E = -1e9, diagonal = H[0], left = 0;
      back[line] = 0;
      for (let j = 1; j <= nj; j++) {
        const book = W[ja + j - 1], up = H[j];
        E = Math.max(E - O.gapNext, left - O.gapOpen);
        const f = (F[j] = Math.max(F[j] - O.gapNext, up - O.gapOpen));
        let gain = earned, step = 1;
        if (id !== book) {
          const m = this.misheard(id, book);
          if (m < 0) { gain = -O.mismatch; step = 4; } else gain = Math.min(earned, cost[book]) - m;
        }
        let v = diagonal + gain;
        if (E > v) { v = E; step = 2; }
        if (f > v) { v = f; step = 3; }
        if (v <= 0) { v = 0; step = 0; }
        diagonal = up; H[j] = v; left = v; back[line + j] = step;
        if (v > best) { best = v; bi = i; bj = j; }
      }
    }
    if (best < O.minRaw * 0.6) return [];
    const steps: Step[] = [];
    let gap = 0;       // the kind of hole we are in: the first word of a hole costs more than the next ones
    for (let i = bi, j = bj; i > 0 && j > 0;) {
      const step = back[i * w + j];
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
    return this.pieces(c.unit, steps.reverse(), keep);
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
    if (this.units[unit].sourceType === "QURAN" && best >= 2 * O.minRaw) {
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
    for (let i = 0; i + 2 < tokens.length;) {
      const at = this.verseAt.get(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
      if (!at) { i++; continue; }
      let run = 0, homes: [number, number][] = [];   // the verses that hold the longest run
      for (let k = 0; k < at.length; k += 2) {
        const words = this.units[at[k]].normWords, j = at[k + 1];
        let n = 3;
        while (i + n < tokens.length && j + n < words.length && words[j + n] === tokens[i + n]) n++;
        if (n > run) { run = n; homes = []; }
        if (n === run && homes.length < 8) homes.push([at[k], j]);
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

function bucketOf(a: number, b: number, skip: number): number {
  let x = Math.imul(a + 1, 0x9E3779B1) ^ Math.imul(b + 7, 0x85EBCA6B) ^ (skip * 0x27D4EB2F);
  x ^= x >>> 15; x = Math.imul(x, 0x2C1B3C6D); x ^= x >>> 13;
  return x & (BUCKETS - 1);
}
