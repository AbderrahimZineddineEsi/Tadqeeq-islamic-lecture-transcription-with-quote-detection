// Engine v6. It keeps everything engine v5 finds and adds a second, more tolerant search (v6-finder.ts), then judges
// every candidate of both with one trained decision step (v6-model.ts) in place of v5's fixed thresholds.
//
// Engine v7 is the same class with `params.v7`: a wider search, a choice by marked words, its own decision model, and room
// for a second decision step that judges each finding beside the findings around it (used only when models/v7 holds one).
// Without `v7` every answer is exactly v6's.
//
// The findings have v5's shape, so the app, Laya, the captions and the exports work unchanged. New fields:
//   probability  0..1, how sure the decision step is
//   needsCheck   true for the doubtful ones, returned only by the profile "loose": show them as "please check"
import { QuotationMatcherJS, QIRAAT_AR_NAME, tokenizeText } from "./v3.js";
import { WahyEngineV5 } from "./v5.js";
import { Finder, type Proposal } from "./v6-finder.ts";
import { DecisionModel } from "./v6-model.ts";
import { Speech } from "./v6-speech.ts";

type Any = any; // v5's units, results and findings are untyped
type Kind = "QURAN" | "HADITH"; // adhkar are judged as hadiths

export interface Candidate {
  kind: Kind;
  unit: Any;
  s: number; e: number;      // first and last token
  x: Proposal;
  v5: Any | null;            // v5's group for the same words, accepted or not
  features: number[];
  p: number;
  tidy?: boolean;            // its edges are already as they are shown
}

/** Five words of a verse in a row that are not everyday speech are the Quran, whatever stands around them. The model
 *  alone doubts them when a hadith holds the verse too, and that must never hide a verse. */
const isWordForWordQuran = (c: { kind: Kind; x: Proposal }): boolean =>
  c.kind === "QURAN" && ((c.x.run >= 5 && c.x.runCost >= 25) || (c.x.run >= 4 && c.x.runCost >= 30));

/** One quote: the best candidate, and those that explain the same words as well. */
export interface Group { top: Candidate; members: Candidate[] }

/** What the decision step looks at, in the order of `featuresOf`. */
export const FEATURES = [
  "raw", "runCost", "exactCost", "rawPerWord", "matched", "exact", "run", "content", "fuzzy", "fuzzyShare", "gaps",
  "mismatches", "topShare", "density", "coverage", "unitLength", "fromStart", "isQuran", "rawPerToken", "runShare",
  "exactShare", "whole", "homes", "beaten", "otherKind", "toEnd",
  "verseShare", "verseSeen", "verseMean", "pairShare", "pairSeen",
  "cue", "hadithWord", "honorific", "said", "quranWord", "cueNear", "verseAfter", "sourceAfter",
  "elsewhere", "chain",
  "v5Pass", "v5Score", "v5Ratio", "v5SameUnit", "v5Coverage", "v5Run", "v5Content",
] as const;

/** What the second stage looks at: the measurements of the finding's best candidate, then these, in the order of `aroundOf`. */
export const AROUND = [
  "first", "members", "marked", "segments", "round", "before", "after", "beforeGap", "afterGap", "sameText", "otherKindP", "lecture",
] as const;
export const SECOND_FEATURES = [...FEATURES, ...AROUND];

/** A finding as the second stage sees it. */
export interface Judged { group: Group; finding: Any; kind: Kind; round: number; first: number; features: number[] }

const HADITH_WORDS = new Set("حديث الحديث بحديث لحديث حديثي وحديث احاديث روايه الروايه لفظ".split(" "));
const SAID = new Set("قال يقول قول بقول لقول قوله بقوله لقوله وقال فقال ويقول كقول وقوله الرسول النبي نبينا".split(" "));
const QURAN_WORDS = new Set("تعالي وعلا وجل سبحانه الايه ايه القران".split(" "));
const AFTER_VERSE = new Set("الايه الايات الايتين الاية".split(" "));
const AFTER_HADITH = new Set("رواه اخرجه متفق ورواه واخرجه الحديث روي خرجه".split(" "));
const BOOKS = ["Bukhari", "Muslim", "AbiDawud", "Tirmidhi", "Nasai", "IbnMajah", "Muwatta", "Nawawi40", "Qudsi40"];
const FAR = 12;

const Base = WahyEngineV5 as Any;

export class WahyEngineV6 extends Base {
  constructor(quran: unknown[], hadiths: unknown[], params: Record<string, unknown> = {}, adhkar?: unknown[], outside?: unknown[]) {
    super(quran, hadiths, { ...params, v5Profile: "normal" }, adhkar, outside);
    this.withDoubtful = params.v5Profile === "loose";
    this.speech = new Speech();
    this.v7 = Boolean(params.v7); // the v7 search and choice; without it everything is exactly v6
    this.finder = new Finder(this.books, this.speech, this.v7);
    this.model = null;
  }

  detect(transcript: string): Any[] {
    const tokens = tokenizeText(transcript);
    if (tokens.length < 2) return [];
    const words: string[] = tokens.map((t: Any) => t.norm);
    const all: Candidate[] = this.candidates(transcript, words, tokens);
    this.loadModel();
    for (const c of all) c.p = this.keepSure(c, this.model.probability(c.kind, c.features), this.model.firstBar);
    if (this.model.hasSecond) {
      const judged = this.pool(all, tokens, words);
      for (const c of all) c.p = 0;
      for (const j of judged) {
        const p = this.model.second(j.kind, j.features);
        for (const c of j.group.members) c.p = this.keepSure(c, p, this.model.bars.QURAN.accept);
      }
    }
    return this.select(all, tokens, words);
  }

  /** Word-for-word Quran is always taken, and no verse that v5 finds may be lost. */
  keepSure(c: Candidate, p: number, accept: number): number {
    if (isWordForWordQuran(c)) return Math.max(p, 0.95);
    return c.kind === "QURAN" && c.v5?.ev.pass && c.v5.ev.t0.unit === c.unit ? Math.max(p, accept) : p;
  }

  loadModel(): void {
    this.model ??= new DecisionModel(this.v7 ? "v7" : "v6", FEATURES, SECOND_FEATURES);
  }

  /** Every finding that may be real, for the second stage: select() at the low bars of the first stage, verses and hadiths
   *  apart so that neither hides the other. A second round looks at the words again without the candidates of the first:
   *  when a long wrong finding is refused, the short right one below it must still be there. */
  pool(all: Candidate[], tokens: Any[], words: string[]): Judged[] {
    const model = this.model, doubtful = this.withDoubtful, low = this.model.pool, out: Judged[] = [];
    const at = (p: number) => ({ certain: p, accept: p, check: p });
    this.model = { bars: { QURAN: at(low.QURAN), HADITH: at(low.HADITH) } };
    this.withDoubtful = false;
    try {
      for (const kind of ["QURAN", "HADITH"] as const) {
        let left = all.filter((c) => c.kind === kind && c.p >= low[kind]);
        for (let round = 0; round < 2 && left.length; round++) {
          this.found = [];
          this.select(left, tokens, words);
          const used = new Set<Candidate>();
          for (const [group, finding] of this.found as [Group, Any][]) {
            for (const c of group.members) used.add(c);
            out.push({ group, finding, kind, round, first: group.top.p, features: [] });
          }
          left = left.filter((c) => !used.has(c));
        }
      }
    } finally {
      this.model = model; this.withDoubtful = doubtful; this.found = null;
    }
    const first = out.filter((j) => j.round === 0);
    for (const j of out) j.features = [...j.group.top.features, ...aroundOf(j, first)];
    return out;
  }

  /** Every place that may be a quote, from both searches, with its measurements. */
  candidates(transcript: string, words: string[], tokens: Any[] = tokenizeText(transcript)): Candidate[] {
    this._detect(tokens);
    this._contextOf(tokens);
    const groups: Any[] = (this.lastGroups ?? []).filter((g: Any) => g.ev);
    const proposals: Proposal[] = this.finder.propose(words), known = new Map<number, Proposal[]>();
    for (const x of proposals) { const at = known.get(x.unit); if (at) at.push(x); else known.set(x.unit, [x]); }
    // what only v5 saw gets the same measurements
    for (const g of groups) {
      const t = g.ev.t0, found = known.get(t.unit.idx) ?? [];
      if (found.some((x) => first(x) < t.tEnd && last(x) >= t.tStart)) continue;
      if (!g.ev.pass && g.ev.S < 0.6 * g.ev.th.cand) continue;
      const x = t.unit.length <= 1200 ? this.finder.compare(t.unit.idx, words, t.tStart, t.tEnd - 1) : null;
      const more = x && first(x) < t.tEnd && last(x) >= t.tStart ? x : g.ev.pass ? fromV5(t) : null;
      if (more) { proposals.push(more); known.set(t.unit.idx, [...found, more]); }
    }
    const all = proposals.map((x): Candidate => {
      const unit = this.books.unit(x.unit);
      return { kind: unit.sourceType === "QURAN" ? "QURAN" : "HADITH", unit, s: first(x), e: last(x), x, v5: null, features: [], p: 0 };
    });
    all.sort((a, b) => a.s - b.s);
    const longest = all.reduce((m, c) => Math.max(m, c.e - c.s), 0);
    const stretches = byStretch(groups);
    for (const c of all) c.v5 = bestGroup(groups, stretches, c);
    const places = new Map<string, Candidate[]>();
    for (const c of all) { const at = places.get(c.unit.unitId); if (at) at.push(c); else places.set(c.unit.unitId, [c]); }
    // a teacher comes back to the text he explains, and reads verses one after the other
    const nearby = (c: Candidate): { elsewhere: number; chain: number } => {
      let elsewhere = 0, chain = 0;
      for (const o of places.get(c.unit.unitId)!) {
        if (shared(o, c) === 0 && Math.abs(o.s - c.s) < 600) elsewhere = Math.max(elsewhere, o.x.raw);
      }
      if (c.kind === "QURAN") {
        for (const d of [-1, 1]) {
          for (const o of places.get(`${c.unit.surah}:${c.unit.ayah + d}`) ?? []) {
            const gap = d < 0 ? c.s - o.e : o.s - c.e;
            if (gap > 0 && gap <= 8) chain = Math.max(chain, o.x.raw);
          }
        }
      }
      return { elsewhere, chain };
    };
    all.forEach((c, i) => {
      // the candidates that explain the same words
      let homes = 0, best = 0, other = 0;
      for (let k = i; k >= 0 && all[k].s >= c.s - longest; k--) weigh(all[k]);
      for (let k = i + 1; k < all.length && all[k].s <= c.e; k++) weigh(all[k]);
      function weigh(o: Candidate): void {
        if (o === c || shared(o, c) < 0.6) return;
        if (o.kind !== c.kind) { other = Math.max(other, o.x.raw); return; }
        if (o.x.raw >= 0.9 * c.x.raw) homes++;
        best = Math.max(best, o.x.raw);
      }
      c.features = this.featuresOf(c, words, homes, best, other, nearby(c));
    });
    return all;
  }

  featuresOf(c: Candidate, words: string[], homes: number, best: number, other: number, around: { elsewhere: number; chain: number }): number[] {
    const { x, unit, s, e } = c, n = e - s + 1, quran = c.kind === "QURAN", m = Math.max(1, x.matched);
    let near = [0, 0, 0, 0];             // how near the last such word before the quote is: 11 = right before it, 0 = none
    for (let k = 1; k < FAR && s - k >= 0; k++) {
      const w = words[s - k];
      if (HADITH_WORDS.has(w)) near[0] = Math.max(near[0], FAR - k);
      if (w === "وسلم" || w === "والسلام") near[1] = Math.max(near[1], FAR - k);
      if (SAID.has(w)) near[2] = Math.max(near[2], FAR - k);
      if (QURAN_WORDS.has(w)) near[3] = Math.max(near[3], FAR - k);
    }
    let cueNear = Math.max(...(quran ? near.slice(2) : near.slice(0, 2))) >= FAR - 3;
    if (!this.v7) { near = near.map((d) => FAR - d); cueNear = Math.min(near[0], near[1]) <= 3; } // v6 was trained on distances
    const listed = (QuotationMatcherJS.prototype as Any)._hasCitationCue(words, s, quran ? "QURAN" : "HADITH", e + 1);
    const cue = quran ? Number(listed || this._qawlCue(words, s)) : Math.max(Number(listed), this._hadithCueStrength(this._ctx, s, e + 1));
    let verseAfter = 0, sourceAfter = 0;
    for (let k = 1; k <= 6 && e + k < words.length; k++) {
      if (AFTER_VERSE.has(words[e + k])) verseAfter = 1;
      if (AFTER_HADITH.has(words[e + k])) sourceAfter = 1;
    }
    const v = c.v5?.ev, t = v?.t0;
    return [
      x.raw, x.runCost, x.exactCost, x.raw / m, x.matched, x.exact, x.run, x.content, x.fuzzy, x.fuzzy / m, x.gaps,
      x.mismatches, x.top / Math.max(1, x.raw), x.matched / n, x.matched / unit.length, Math.min(60, unit.length),
      Number(x.pairs[0][1] === 0), Number(quran), x.raw / n, x.run / n,
      x.exact / n, Number(x.run >= n - 1 && n >= 3), Math.min(homes, 30), best / Math.max(1, x.raw), other / Math.max(1, x.raw),
      Number(x.pairs[x.pairs.length - 1][1] === unit.length - 1),
      ...(quran ? this.asVerse(words, s, e) : [0, 0, 0, 0, 0]),
      cue, ...near, cueNear ? x.runCost : 0, verseAfter, sourceAfter,
      !quran && x.matched <= 3 ? 0 : Math.min(60, around.elsewhere),   // two words come back everywhere
      Math.min(60, around.chain),
      Number(Boolean(v?.pass)), v?.S ?? 0, v ? v.S / v.th.cand : 0, Number(t?.unit === unit), t?.coverage ?? 0, t?.exactRun ?? 0, t?.content ?? 0,
    ];
  }

  /** How written fatwas treat the phrases of a stretch: as a verse, or as plain words. Best share, how often seen and
   *  mean share of three-word phrases, then best share and how often seen of two-word phrases. */
  asVerse(words: string[], s: number, e: number): number[] {
    const out = [0, 0, 0, 0, 0];
    let sum = 0;
    for (const size of [3, 2]) {
      const at = size === 3 ? 0 : 3;
      for (let i = s; i + size - 1 <= e; i++) {
        const [asVerse, plain] = this.speech.asVerse(...words.slice(i, i + size));
        const share = (asVerse + 0.3) / (asVerse + plain + 1);
        out[at] = Math.max(out[at], share); out[at + 1] = Math.max(out[at + 1], Math.log1p(asVerse));
        if (size === 3) sum += share;
      }
    }
    out[2] = e - s >= 2 ? sum / (e - s - 1) : 0;
    return out;
  }

  /** One finding per quote: the candidate that explains the most words, with the other texts that have the same words. */
  select(all: Candidate[], tokens: Any[], words: string[]): Any[] {
    const marked = new Map<Candidate, Set<number>>();
    const wordsOf = (c: Candidate): Set<number> => {
      let w = marked.get(c);
      if (!w) marked.set(c, (w = markedWords(c.x, this._free)));
      return w;
    };
    // only marked words can be shared: a quote inside the explanation that interrupts a longer one is a finding of its own
    const sameWords = (a: Candidate, b: Candidate): number => {
      if (!this.v7) return shared(a, b);
      if (a.e < b.s || b.e < a.s) return 0;
      let [x, y] = [wordsOf(a), wordsOf(b)], both = 0;
      if (x.size > y.size) [x, y] = [y, x];
      for (const t of x) if (y.has(t)) both++;
      return both / x.size;
    };
    const bars = this.model.bars, chosen: Group[] = [];
    if (this.v7) versesFirst(all, wordsOf, bars.HADITH.accept);
    const accepted = (c: Candidate) => c.p >= bars[c.kind].accept;
    const pool = all.filter((c) => c.p >= (this.withDoubtful ? bars[c.kind].check : bars[c.kind].accept));
    pool.sort((a, b) => Number(accepted(b)) - Number(accepted(a)) || (accepted(a) ? weight(b) - weight(a) : b.p - a.p));
    for (const c of pool) {
      const rival = chosen.find((g) => g.top.kind === c.kind && sameWords(g.top, c) > 0.3);
      if (!rival) { chosen.push({ top: c, members: [c] }); continue; }
      if (sameWords(rival.top, c) >= 0.7 && c.x.raw >= 0.9 * rival.top.x.raw && c.e - c.s >= 0.7 * (rival.top.e - rival.top.s)) rival.members.push(c);
    }
    // an accepted text that goes on where the chosen ones stop: what nothing marks yet is a finding too
    // (not in pool(), where every text is judged whole)
    for (const kind of this.v7 && !this.found ? ["QURAN", "HADITH"] as const : []) {
      const done = new Set<number>();
      for (const g of chosen) if (g.top.kind === kind) for (const t of wordsOf(g.top)) done.add(t);
      for (const c of pool) {
        if (c.kind !== kind || !accepted(c)) continue;
        const tail = unmarkedTail(c, done);
        if (!tail) continue;
        chosen.push({ top: tail, members: [tail] });
        for (const t of wordsOf(tail)) done.add(t);
      }
    }
    chosen.sort((a, b) => a.top.s - b.top.s);
    this.settleVerses(chosen.filter((g) => g.top.kind === "QURAN"));
    for (const g of chosen) if (g.top.kind === "HADITH") g.members.sort((a, b) => bookRank(a) - bookRank(b) || b.x.raw - a.x.raw);

    // The same words as a verse and as a hadith: a weak verse gives way to a hadith that explains more of them,
    // unless three words in a row are the verse's (then it is shown inside the hadith); a
    // "hadith" that is mostly sure verses gives way to them; a sure verse inside a hadith is shown inside it.
    const touching = (g: Group, kind: Kind) =>
      chosen.filter((o) => o.top.kind === kind && o.members.length && Math.min(o.top.e, g.top.e) >= Math.max(o.top.s, g.top.s));
    for (const q of chosen) {
      if (q.top.kind !== "QURAN" || q.top.p >= bars.QURAN.certain) continue;
      if (touching(q, "HADITH").some((h) => accepted(h.top) && h.top.p > q.top.p && h.top.x.raw > 1.3 * q.top.x.raw && shared(h.top, q.top) > 0.5
        && !(accepted(q.top) && q.top.x.run >= 3 && q.top.s >= h.top.s && q.top.e <= h.top.e))) q.members = [];
    }
    const out: Any[] = [], inside = new Map<Group, Group[]>();
    for (const g of chosen) {
      if (g.top.kind !== "HADITH") continue;
      const verses = touching(g, "QURAN");
      const sure = verses.filter((q) => accepted(q.top) && q.top.p >= 0.8 * g.top.p);
      const covered = sure.reduce((sum, q) => sum + Math.min(q.top.e, g.top.e) - Math.max(q.top.s, g.top.s) + 1, 0);
      if (covered >= 0.6 * (g.top.e - g.top.s + 1)) {
        // the sermon opening is a hadith around three verses: it stays when it also explains words outside them
        const own = g.top.x.pairs.filter(([t]) => !sure.some((q) => t >= q.top.s && t <= q.top.e)).length;
        if (own < 6 || g.top.p < bars.HADITH.certain) { g.members = []; continue; }
      }
      inside.set(g, verses.filter((q) => q.top.s >= g.top.s && q.top.e <= g.top.e && accepted(q.top) && accepted(g.top)));
    }
    if (this.v7) return this.versesOutside(chosen, accepted, tokens, words);
    const embedded = new Set([...inside.values()].flat());
    for (const g of chosen) {
      if (!g.members.length || embedded.has(g)) continue;
      const d = this.finding(g, tokens, words);
      const verse = (inside.get(g) ?? []).map((q) => this.finding(q, tokens, words));
      if (verse.length && d.segments.length === 1) {
        d.embeddedQuran = verse.map(asEmbedded);
      } else out.push(...verse);
      out.push(d);
    }
    return out.sort((a, b) => a.tStart - b.tStart || b.totalScore - a.totalScore);
  }

  /** The findings of v7, where a verse and a hadith never claim the same word: what starts inside another quote is not
   *  drawn, and a verse must never be lost. A short verse stays inside the hadith; one of OWN_VERSE words or more, or
   *  one that only touches a part of the hadith, is a finding of its own and the hadith is what stands around it. */
  versesOutside(chosen: Group[], accepted: (c: Candidate) => boolean, tokens: Any[], words: string[]): Any[] {
    const out: Any[] = [], embedded = new Set<Any>();
    const verses = this.versesApart(chosen.filter((g) => g.top.kind === "QURAN" && g.members.length), tokens, words);
    const kept = verses.filter((q) => !q.needsCheck);
    for (const g of chosen) {
      if (g.top.kind !== "HADITH" || !g.members.length) continue;
      let parts = [this.finding(g, tokens, words)];
      const touching = kept.filter((q) => q.tStart < parts[0].tEnd && q.tEnd > parts[0].tStart);
      const small = touching.filter((q) => accepted(g.top) && q.tEnd - q.tStart < OWN_VERSE && !embedded.has(q)
        && parts[0].segments.some(([a, b]: number[]) => a <= q.tStart && q.tEnd <= b));
      const own = touching.filter((q) => !small.includes(q));
      if (own.length) parts = around(this.tidied(g.members[0], words), own).map((c) => this.finding({ top: g.top, members: [c, ...g.members.slice(1)] }, tokens, words));
      for (const d of parts) {
        if (words.slice(d.tStart, d.tEnd).every((w) => BASMALA.has(w))) continue;   // it opens many letters in the books
        const mine = small.filter((q) => d.segments.some(([a, b]: number[]) => a <= q.tStart && q.tEnd <= b));
        if (mine.length) d.embeddedQuran = mine.map(asEmbedded);
        for (const q of mine) embedded.add(q);
        out.push(d);
      }
    }
    return [...verses.filter((q) => !embedded.has(q)), ...out].sort((a, b) => a.tStart - b.tStart || b.totalScore - a.totalScore);
  }

  /** Two sure verses that share words: the surer one keeps them. A verse inside the explanation of a longer one cuts it. */
  versesApart(groups: Group[], tokens: Any[], words: string[]): Any[] {
    const all = groups.map((g) => ({ g, d: this.finding(g, tokens, words) })).sort((a, b) => a.d.tStart - b.d.tStart);
    const cut = (v: { g: Group; d: Any }, by: Any) => around(this.tidied(v.g.members[0], words), [by], 2).map((c) => {
      const g = { top: v.g.top, members: [c, ...v.g.members.slice(1)] };
      return { g, d: this.finding(g, tokens, words) };
    });
    for (let k = 1; k < all.length; k++) {
      const [a, b] = [all[k - 1], all[k]];
      if (b.d.tStart >= a.d.tEnd || a.d.needsCheck || b.d.needsCheck) continue;
      if (b.d.tEnd <= a.d.tEnd && b.d.tEnd - b.d.tStart < OWN_VERSE - 1) continue;      // a scrap inside a verse
      const first = b.d.tEnd <= a.d.tEnd || a.g.top.p < b.g.top.p;
      const parts = first ? cut(a, b.d) : cut(b, a.d);
      all.splice(first ? k - 1 : k, 1, ...parts);                  // one that has nothing of its own gives way
      all.sort((x, y) => x.d.tStart - y.d.tStart);
      k = Math.max(0, k - 2);                                      // its neighbours have changed
    }
    return all.map((v) => v.d);
  }

  /** Words found in several ayat belong to the ayah that continues its neighbours, else to the one v5 chose. */
  settleVerses(groups: Group[]): void {
    for (let pass = 0; pass < 2; pass++) {
      groups.forEach((g, k) => {
        if (g.members.length < 2) return;
        const fit = (c: Candidate): number => {
          let score = c.x.raw + (c.v5?.ev.t0.unit === c.unit ? 3 : 0);
          for (const d of [-1, 1]) {
            const o = groups[k + d]?.members[0];
            if (!o || (d < 0 ? c.s - o.e : o.s - c.e) > 14 || o.unit.surah !== c.unit.surah) continue;
            score += o.unit.ayah === c.unit.ayah - (d < 0 ? 1 : -1) || o.unit === c.unit ? 8 : 2;
          }
          return score;
        };
        const scores = new Map(g.members.map((c) => [c, fit(c)]));
        g.members.sort((a, b) => scores.get(b)! - scores.get(a)!);
      });
    }
  }

  /** The candidate with its edges as they are shown. Once only: a part that was cut out must not grow back. */
  private tidied(c: Candidate, words: string[]): Candidate {
    return c.tidy ? c : { ...c, tidy: true, x: { ...c.x, pairs: tidyEdges(c.x, words, this.speech) } };
  }

  finding(g: Group, tokens: Any[], words: string[]): Any {
    const c = g.members[0], bars = this.model.bars[c.kind], p = g.top.p, doubtful = p < bars.accept;
    const path = this.tidied(c, words).x.pairs.map(([i, j]) => ({ i, j, kind: 0 })), ctx = this._contextOf(tokens);
    const r = this._describe(c.unit.idx, { S: c.x.raw, path }, ctx, ctx.fmNone);
    const units = [...new Set(g.members.map((m) => m.unit))].slice(0, 12), quran = c.kind === "QURAN";
    const d: Any = {
      sourceType: c.unit.sourceType, unitId: c.unit.unitId, displayRef: c.unit.displayRef,
      candidateRefs: units.map((u) => u.displayRef), candidateUnitIds: units.map((u) => u.unitId),
      candidateCount: units.length, isAmbiguous: units.length > 1, isOutsideCorpus: Boolean(c.unit.isOutsideCorpus),
      confidenceBand: p < bars.certain ? "CANDIDATE" : units.length > 1 ? "AMBIGUOUS" : "VERIFIED",
      probability: Math.round(p * 1000) / 1000, needsCheck: doubtful,
      totalScore: Math.round(c.x.raw * 100) / 100, hasCitationCue: c.features[FEATURES.indexOf("cue")] > 0,
      hasFuzzyHeal: r.commentaryGaps.length === 0 && r.matched < r.tEnd - r.tStart,
      tStart: r.tStart, tEnd: r.tEnd, charStart: tokens[r.tStart].charStart, charEnd: tokens[r.tEnd - 1].charEnd,
      segments: r.segments, qSegments: r.qSegments, canonicalSegments: r.canonicalSegments, commentaryGaps: r.commentaryGaps,
      qiraah: quran ? r.qiraah || "hafs" : "",
      qiraahDisplay: quran ? (QIRAAT_AR_NAME as Any)[r.qiraah || "hafs"] || "رواية حفص عن عاصم" : "",
      evidence: {
        S: Math.round(c.x.raw * 10) / 10, E: Math.round(r.E * 10) / 10, matched: r.matched, content: r.content,
        exactRun: r.exactRun, coverage: Math.round(r.coverage * 100) / 100, margin: 0,
      },
      chainedAyah: Boolean(c.v5?.chained),
    };
    const done = this._trimParenthetical(d, tokens);
    this.found?.push([g, done]);
    return done;
  }
}

const BASMALA = new Set(["بسم", "الله", "الرحمن", "الرحيم"]);
const first = (x: Proposal) => x.pairs[0][0];
const last = (x: Proposal) => x.pairs[x.pairs.length - 1][0];
const weight = (c: Candidate) => c.x.raw + (c.v5?.ev.pass && c.v5.ev.t0.unit === c.unit ? 2 : 0) - (c.unit.sourceType === "ADHKAR" ? 1 : 0);
const bookRank = (c: Candidate) => c.unit.sourceType === "ADHKAR" ? 99 : BOOKS.includes(c.unit.bookKey) ? BOOKS.indexOf(c.unit.bookKey) : BOOKS.length;

/** The finding beside the others of the lecture (`first`: those of the first round), in the order of AROUND. */
function aroundOf(j: Judged, first: Judged[]): number[] {
  const f = j.finding, sure = (o: Judged) => Math.log((o.first + 1e-4) / (1 - o.first + 1e-4));
  let before = -8, after = -8, beforeGap = 60, afterGap = 60, sameText = -8, otherKind = -8, n = 0, sum = 0;
  const units = new Set(j.group.members.map((c) => c.unit));
  for (const o of first) {
    if (o === j) continue;
    if (Math.min(o.finding.tEnd, f.tEnd) > Math.max(o.finding.tStart, f.tStart)) {
      if (o.kind !== j.kind) otherKind = Math.max(otherKind, sure(o));
      continue;
    }
    n++; sum += o.first;
    const a = f.tStart - o.finding.tEnd + 1, b = o.finding.tStart - f.tEnd + 1;   // 1 = directly beside
    if (a > 0 && (a < beforeGap || (a === beforeGap && sure(o) > before))) { before = sure(o); beforeGap = a; }
    if (b > 0 && (b < afterGap || (b === afterGap && sure(o) > after))) { after = sure(o); afterGap = b; }
    if (o.kind === j.kind && units.has(o.group.top.unit)) sameText = Math.max(sameText, sure(o));
  }
  const marked = f.segments.reduce((m: number, [a, b]: number[]) => m + b - a, 0);
  return [sure(j), Math.min(12, j.group.members.length), marked, f.segments.length, j.round, before, after, beforeGap, afterGap, sameText, otherKind, n ? sum / n : 0.4];
}

/** Shared words as a part of the shorter one. */
function shared(a: { s: number; e: number }, b: { s: number; e: number }): number {
  return Math.max(0, Math.min(a.e, b.e) - Math.max(a.s, b.s) + 1) / Math.min(a.e - a.s + 1, b.e - b.s + 1);
}

/** The words a candidate marks: holes of three words or more (honorifics apart) are the sheikh's own words. */
function markedWords(x: Proposal, free: ArrayLike<unknown> | null): Set<number> {
  const out = new Set<number>();
  let before = x.pairs[0][0];
  for (const [t] of x.pairs) {
    let hole = 0;
    for (let k = before + 1; k < t; k++) if (!free?.[k]) hole++;
    if (hole < 3) for (let k = before + 1; k < t; k++) out.add(k);
    out.add(t); before = t;
  }
  return out;
}

/** Whole verses read one after the other are the Quran, also when a hadith tells of that reading (the opening of the
 *  Fatiha stands in Abu Dawud 4001): where they explain nearly all words of an accepted hadith, they are the finding. */
function versesFirst(all: Candidate[], wordsOf: (c: Candidate) => Set<number>, accept: number): void {
  const whole = all.filter((c) => c.kind === "QURAN" && c.x.matched === c.unit.length && c.e - c.s < c.x.matched + 1);
  const next = (c: Candidate) => whole.find((o) => o.unit.surah === c.unit.surah && o.unit.ayah === c.unit.ayah + 1 && o.s - c.e === 1);
  for (const start of whole) {
    const chain = [start];
    for (let o = next(start); o; o = next(o)) chain.push(o);
    if (chain.length < 2 || chain[chain.length - 1].e - start.s < 5) continue;
    const said = new Set(chain.flatMap((c) => [...wordsOf(c)]));
    const p = Math.max(0, ...all.filter((h) => h.kind === "HADITH" && h.p >= accept && h.s <= start.e && h.e >= start.s).map((h) => {
      const own = [...wordsOf(h)];
      return own.filter((t) => said.has(t)).length >= 0.8 * own.length ? h.p : 0;
    }));
    for (const c of chain) c.p = Math.max(c.p, p);
  }
}

const TAIL = 4; // words
const OWN_VERSE = 5; // words: a verse this long inside a hadith is a finding of its own

/** The parts of a candidate that stand around these findings, as candidates of their own; short scraps are left out. */
function around(c: Candidate, taken: Any[], least = TAIL): Candidate[] {
  const isTaken = (t: number) => taken.some((q) => q.tStart <= t && t < q.tEnd);
  const runs: [number, number][][] = [];
  let before = -1;
  for (const p of c.x.pairs) {
    if (isTaken(p[0])) continue;
    if (before < 0 || taken.some((q) => q.tStart > before && q.tStart < p[0])) runs.push([]);
    runs[runs.length - 1].push(p as [number, number]); before = p[0];
  }
  return runs.filter((r) => r.length >= least).map((pairs) => ({
    ...c, s: pairs[0][0], e: pairs[pairs.length - 1][0],
    x: { ...c.x, pairs, raw: (c.x.raw * pairs.length) / c.x.pairs.length, matched: pairs.length },
  }));
}

const asEmbedded = (q: Any) => ({
  tStart: q.tStart, tEnd: q.tEnd, qStart: q.qSegments[0][0], qEnd: q.qSegments[0][1], unitId: q.unitId,
  displayRef: q.displayRef, canonical: q.canonicalSegments.join(" "),
});

/** The longest stretch of a candidate that is not marked yet, as a candidate of its own; null when it is short. */
function unmarkedTail(c: Candidate, done: Set<number>): Candidate | null {
  let best: [number, number][] = [], run: [number, number][] = [];
  for (const p of c.x.pairs) {
    if (done.has(p[0])) { run = []; continue; }
    const before = run[run.length - 1];
    let whole = !before || p[0] - before[0] <= 3;
    if (before) for (let t = before[0] + 1; t < p[0]; t++) if (done.has(t)) whole = false;
    if (whole) run.push(p); else run = [p];
    if (run.length > best.length) best = run;
  }
  if (best.length < TAIL) return null;
  const part = best.length / c.x.pairs.length;
  return { ...c, s: best[0][0], e: best[best.length - 1][0], x: { ...c.x, pairs: best, raw: c.x.raw * part, matched: best.length } };
}

/** Stretch of 64 words -> the groups that touch it, so that a candidate is compared with its neighbours only. */
function byStretch(groups: Any[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  groups.forEach((g, k) => {
    for (let b = g.ev.t0.tStart >> 6; b <= (g.ev.t0.tEnd - 1) >> 6; b++) { const at = out.get(b); if (at) at.push(k); else out.set(b, [k]); }
  });
  return out;
}

/** v5's strongest view of the same words as the same kind of text; the same unit is preferred. */
function bestGroup(groups: Any[], stretches: Map<number, number[]>, c: Candidate): Any | null {
  let best = -1, value = -1;
  for (let b = c.s >> 6; b <= c.e >> 6; b++) {
    for (const k of stretches.get(b) ?? []) {
      const { ev } = groups[k], t = ev.t0;
      if ((t.type === "QURAN") !== (c.kind === "QURAN") || shared({ s: t.tStart, e: t.tEnd - 1 }, c) < 0.5) continue;
      const v = ev.S + (ev.pass ? 100 : 0) + (t.unit === c.unit ? 50 : 0);
      if (v > value || (v === value && k < best)) { best = k; value = v; }     // of equal ones the first in v5's order
    }
  }
  return best < 0 ? null : groups[best];
}

/** A v5 result the finder cannot line up (spelled-out letters such as «ألف لام ميم») keeps v5's own evidence. */
function fromV5(t: Any): Proposal {
  const pairs: [number, number][] = [];
  t.segments.forEach(([a, b]: number[], k: number) => {
    const [q, r] = t.qSegments[k];
    for (let i = 0; i < Math.min(b - a, r - q); i++) pairs.push([a + i, q + i]);
  });
  return {
    unit: t.unit.idx, pairs, raw: t.S, matched: t.matched, exact: t.matched, run: t.exactRun, runCost: t.S, exactCost: t.S,
    content: t.content, fuzzy: 0, gaps: 0, mismatches: 0, top: t.S / Math.max(1, t.matched),
  };
}

/** A lone common word beyond a gap at either end is chance, not part of the quote. */
function tidyEdges(x: Proposal, words: string[], speech: Speech): [number, number][] {
  const p = x.pairs.slice();
  const apart = (a: [number, number], b: [number, number]) => b[0] - a[0] > 2 || b[1] - a[1] > 2;
  while (p.length > 3 && apart(p[p.length - 2], p[p.length - 1]) && speech.wordCost(words[p[p.length - 1][0]]) < 7) p.pop();
  while (p.length > 3 && apart(p[0], p[1]) && speech.wordCost(words[p[0][0]]) < 7) p.shift();
  return p;
}
