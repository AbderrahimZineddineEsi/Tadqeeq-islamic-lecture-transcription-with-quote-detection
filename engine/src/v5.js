// Engine v5 (WahyEngineV5), moved verbatim from js/engine_v5.js (ROADMAP phase 4). Golden tests pin it.
// Changes: imports and exports instead of globals; no corpus globals as defaults; the profile comes only from
// params.v5Profile (not from browser storage); removed the formatAnnotatedTranscript copy (nothing in the app calls it).
// Since then its inside was rewritten for speed: words are compared as numbers (books.ts, numbers.ts, v5-index.ts) and what
// cannot change the answer is left out. The findings are the same, to the last digit.
import {
  ASSIMILATED, QuotationMatcherJS, MUQATTAAT_WORDS, QUARANTINED_FORMULAS, QIRAAT_AR_NAME, QIRAAT_PRIORITY_RANK, QIRAAT_FARSH_VARIANTS,
  normalizeArabic, stripProclitic, stripMedialAlefs, isLowSpecWord, tokenizeText, levenshteinLe1, matchWordWithQiraat, phraseLengths,
} from "./v3.js";
import { SURAH_NAME_TO_NUM } from "./shared.js";
import { Books } from "./books.ts";
import { WordTable, hashOf } from "./numbers.ts";
import { buildV5Index, nearWords, oneLetterLess, pairOf, shapeOf } from "./v5-index.ts";

/* =============================================================================
   WAHY ENGINE v5  —  js/engine_v5.js   (load AFTER js/engine.js and js/engine_v4.js)
   -----------------------------------------------------------------------------
   Engine v4 (js/engine_v4.js: banded local alignment, IDF weights, computed
   ambiguity, QURAN > HADITH > ADHKAR priority) evolved with the fixes from the
   review of ~1,100 findings (docs/review-notes.md, docs/plans/engine-v5-handoff.md).
   Same constructor signature and detection shape as v4;  v4 itself is unchanged.

   What v5 adds (review note numbers in brackets).  Each is a switch in P.fix,
   so its effect can be measured alone (backend/laya_datagen/engine_eval.py):
   variants  ASR spelling variants are near-matches, not mismatches:  first
             letters («ال» / و ف ب ك ل dropped, added or swapped, «لل» = «ال»,
             hamzat al-wasl, a misheard one-letter prefix) [13],  last letters
             (a long vowel dropped or swapped: غزى = غزا, اتق = اتقي;  pronoun /
             verb suffixes: حزبه = حزبها) [4, 6];  a word missing from the corpus
             vocabulary also SEEDS candidates through its variants [19].
   qul       «قال» for a verse-initial «قل» when the next word continues the verse [8].
   free      honorifics and asides («رضي الله عنه», «صلى الله عليه وسلم»,
             «عز وجل», «يعني» …) are skipped for free in the speech and in a
             hadith's text, and do not count toward the gap limits [14].
   muq       spelled-out muqatta'at («ألف لام ميم» = «الم») [9].
   fused     a corpus word the ASR split in two seeds its verse («لب المرصاد») [18].
   seed2     a seed bigram credits both of its words, so a fragment of common
             words can become a candidate («إن الدين عند الله الإسلام») [17].
   cues      «قوله» up to 4 words before is a Quran cue;  near-certain hadith cues
             («وفي رواية» / «وفي لفظ», «قال رسول الله ﷺ» right before, a takhrij
             «متفق عليه» / «رواه البخاري» right after) weigh more [17, 25, 27].
   short     a complete 1-2 word ayah of rare words passes without a cue;  a cue
             lowers the bar for a verse fragment [17].
   multi     a phrase found word for word in several ayat is kept, with the
             reference marked ambiguous («الله خالق كل شيء») [17].
   ref       identical words in several ayat: a finding next to another verse
             finding takes that ayah or the adjacent one [12].
   chain     two consecutive ayat that are each a near miss support each other,
             and the neighbour probe also starts from a near miss [20].
   merge     a quote longer than one alignment window is one finding, not several
             overlapping ones;  a finding never starts / ends inside an honorific [14].
   Runs of "exact" words continue through near-matches of quality >= runQ.
   ============================================================================= */

const WV5_DEFAULTS = {
  idfCap: 9.0,
  lowSpecMul: 0.30,          // weight multiplier for very common words
  formulaMul: 0.20,          // weight multiplier inside quarantined formulas (Quran, when uncued)
  formulaMulHadith: 0.05,    // ... for hadith: khutbat al-haja & co. never count as evidence
  maxTGap: 12,               // max extra transcript words between two aligned words
  maxVGap: 3,                // max skipped verse/hadith words between two aligned words
  gapTOpen: 1.6, gapTExt: 0.7,
  gapVOpen: 1.0, gapVExt: 0.55,        // x weight of the skipped word
  mismatchBase: 0.5, mismatchMul: 0.35,
  segmentGapMin: 3,          // transcript gap >= this is reported as commentary
  seedMinMass: 6.5, singleSeedMass: 8.6,
  bgMax: 250, uniMax: 40, uniMinW: 4.5, bigramMinMass: 2.8,
  clusterGapT: 22, clusterGapD: 20, clusterMaxSpan: 80,
  maxClustersPerRegion: 60,
  ambAbs: 1.5, ambRel: 0.06,
  conflictMul: { QURAN: 1.0, HADITH: 0.55, ADHKAR: 0.35 },
  th: {
    QURAN:  { cand: 14, ver: 26, amb: 20 },
    HADITH: { cand: 22, ver: 48, amb: 34 },
    ADHKAR: { cand: 22, ver: 34, amb: 30 }
  },
  completeVerse: { cand: 13, ver: 17, amb: 15, candCue: 10, verCue: 14, ambCue: 13 },
  quranCarrierShare: 0.7,
  cueBonus: 3.0, continuityBonus: 5.0, surahBonus: 3.0,
  maxListedCandidates: 12, maxPerBookListed: 3,
  // v5 fixes, each can be switched off (params.v5.fix) to measure what it brings
  runQ: 0.85,                // a word of quality >= runQ continues an "exact" run (v4: 0.95)
  cueBonusStrong: 10.0,      // hadith cue that is near-certain: «وفي رواية» / «وفي لفظ», «قال رسول الله ﷺ» right before, a takhrij right after
  fragCueCand: 12,           // a cued Quran FRAGMENT needs this (v4: the plain th.QURAN.cand, cue or not)
  shortNoCue: 15,            // a complete 1-2 word ayah is accepted without a cue at this score (v4: never)
  refNeighbourGap: 15,       // a verse finding this close to another one prefers its ayah / the adjacent ayah (v4: 3 words, members only)
  nearMiss: 0.6,             // a rejected verse scoring >= nearMiss x its threshold can still be rescued by an adjacent ayah
  multiHomeBonus: 3.0,       // the same exact run of >= 4 words in several ayat is a Quranic phrase: quote it, reference ambiguous
  guard: { quranMatched: 3, quranContent: 2, shortContent: 2, hadithMatched: 4, hadithContent: 3, hadithRun: 3 },
  fix: { variants: true, qul: true, free: true, muq: true, fused: true, cues: true, short: true, seed2: true, ref: true, chain: true, merge: true, multi: true,
         cueAfterFree: true }   // hadith / dhikr cue looked for before the span's first non-free word (docs/ENGINE_REVIEW.md bug 1)
};

/* Profiles (deliverable 2 of docs/plans/engine-v5-handoff.md).  "normal" = the defaults above (the app's default).
   "loose" lowers every acceptance bar to produce many more borderline findings: Laya (the quote verifier) is the safety
   net, and the labelled loose findings are its negatives.  Chosen with params.v5Profile. */
const WV5_PROFILES = {
  normal: {},
  loose: {
    seedMinMass: 5.0, singleSeedMass: 7.0,
    th: { QURAN: { cand: 9, ver: 26, amb: 20 }, HADITH: { cand: 15, ver: 48, amb: 34 }, ADHKAR: { cand: 16, ver: 34, amb: 30 } },
    completeVerse: { cand: 9, ver: 17, amb: 15, candCue: 7, verCue: 14, ambCue: 13 },
    fragCueCand: 8, shortNoCue: 10,
    guard: { quranMatched: 2, quranContent: 1, shortContent: 1, hadithMatched: 3, hadithContent: 2, hadithRun: 2 }
  }
};

const WV5_ADHKAR_CUES = new Set(["يقول","تقول","قل","قولوا","فقل","فقولوا","ذكر","الذكر","اذكار","الاذكار","دعاء","الدعاء","ادعيه","الادعيه","يدعو","ويقول","وتقول","فيقول","فتقول","اذكاره","وردا","ورد"]);
/* ---- ASR spelling variants (review notes 4, 6, 13) ------------------------------------------------------------------
   The ASR damages the first and last letters of a word far more often than its middle.  Each family below is a
   near-match with its own quality, tried only when the v4 matcher (exact / qiraat / medial alef / proclitic /
   Levenshtein-1) found nothing.  Quality < 0.85 does not count as a "content" word in the guards. */
const WV5_Q = { prefix: 0.88, vowelEnd: 0.9, suffix: 0.75, firstLetter: 0.8, short: 0.75 };
const WV5_SUFFIXES = ["هما", "كما", "هم", "هن", "ها", "كم", "كن", "نا", "ني", "وا", "ون", "ين", "ان", "ه", "ك", "ت", "ن", "ا", "ي", "و"];
const WV5_VOWEL = new Set(["ا", "ي", "و"]);

/* the word with its leading clitics peeled off, one layer at a time:  و / ف,  then ب / ك / ل,  then «ال» (or a
   hamzat al-wasl alif).  «لل» is ل + ال,  «لله» / «بالله» are ل / ب + الله.  Every form keeps >= 3 letters, except
   that a bare conjunction may leave 2 (ومن = من, فلا = ولا). */
function wv5_prefixForms(w) {
  const out = new Set([w]);
  const bases = [w];
  if ((w[0] === "و" || w[0] === "ف") && w.length >= 3) { out.add(w.slice(1)); bases.push(w.slice(1)); }
  for (const b of bases) {
    if (b === "لله" || ((b[0] === "ب" || b[0] === "ت") && b.slice(1) === "الله")) { out.add("الله"); continue; }
    if (b.startsWith("لل") && b.length >= 5) { out.add(b.slice(2)); out.add("ال" + b.slice(2)); continue; }
    if ((b[0] === "ب" || b[0] === "ك") && b.startsWith("ال", 1) && b.length >= 6) { out.add(b.slice(1)); out.add(b.slice(3)); continue; }
    if (b.startsWith("ال") && b.length >= 5) { out.add(b.slice(2)); continue; }
    if (b[0] === "ا" && b.length >= 4) out.add(b.slice(1));
    if ((b[0] === "ب" || b[0] === "ك" || b[0] === "ل") && b.length >= 5) out.add(b.slice(1));
  }
  return out;
}

/* the word and every stem left after removing one known ending (pronoun, verb ending, long vowel), stem >= 3 letters */
function wv5_suffixStems(w) {
  const out = new Set([w]);
  for (const e of WV5_SUFFIXES) if (w.length - e.length >= 3 && w.endsWith(e)) out.add(w.slice(0, -e.length));
  return out;
}

function wv5_intersects(a, b) { for (const x of a) if (b.has(x)) return true; return false; }

/* near-match quality of two DIFFERENT normalised words through the v5 families (0 = no match) */
function wv5_variantQual(t, v) {
  const lt = t.length, lv = v.length;
  if (lt < 2 || lv < 2 || Math.abs(lt - lv) > 3) return 0;
  // every family keeps either the start (endings) or the end (first letters) of the word: a cheap reject first
  const sameStart = t[0] === v[0] && t[1] === v[1], sameEnd = t[lt - 1] === v[lv - 1] && t[lt - 2] === v[lv - 2];
  if (!sameStart && !sameEnd) return 0;
  // last letter: a long vowel dropped / added / swapped (اتق = اتقي, غزي (غزى) = غزا, يدعو = يدعوا)
  const st = t.slice(0, -1), sv = v.slice(0, -1);
  // (not after ه / ك / ن: حزبه -> حزبها is a pronoun change, judged by the suffix family below)
  if (Math.min(lt, lv) >= 3 && !"هكن".includes((lt < lv ? t : v).slice(-1))) {
    if ((t === sv && WV5_VOWEL.has(v[lv - 1])) || (v === st && WV5_VOWEL.has(t[lt - 1]))) return WV5_Q.vowelEnd;
  }
  if (lt === lv && lt >= 3 && st === sv && WV5_VOWEL.has(t[lt - 1]) && WV5_VOWEL.has(v[lv - 1])) return WV5_Q.vowelEnd;
  if (sameEnd && wv5_intersects(wv5_prefixForms(t), wv5_prefixForms(v))) return WV5_Q.prefix;
  // first letter misheard (لحافظين -> نحافظين): the rest identical and long enough to be safe
  if (lt === lv && lt >= 5 && t.slice(1) === v.slice(1)) return WV5_Q.firstLetter;
  if (sameStart && t[2] === v[2] && Math.min(lt, lv) >= 3 && wv5_intersects(wv5_suffixStems(t), wv5_suffixStems(v))) return WV5_Q.suffix;
  // a 3-letter ASR word with one letter of a 4-letter word dropped inside (يدو = يدعو)
  if (Math.min(lt, lv) === 3 && Math.max(lt, lv) === 4 && t !== "الله" && v !== "الله" && t[0] === v[0] && t[lt - 1] === v[lv - 1] && wv5_dropOneLetter(t, v)) return WV5_Q.short;
  return 0;
}

function wv5_dropOneLetter(a, b) {
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  for (let k = 0; k < l.length; k++) if (l.slice(0, k) + l.slice(k + 1) === s) return true;
  return false;
}

/* the keys under which a word is indexed for variant seeding: two words that are a v5 near-match share a key */
function wv5_variantKeys(w) {
  const keys = new Set();
  for (const x of wv5_prefixForms(w)) keys.add("p" + x);
  for (const x of wv5_suffixStems(w)) keys.add("s" + x);
  if (w.length >= 5) keys.add("f" + w.slice(1));
  return keys;
}

/* ---- parenthetical phrases (review note 14) ------------------------------------------------------------------------
   Honorifics and short asides are added by the speaker or present only in the corpus.  Skipping them is free (in the
   transcript and in a hadith's text) and does not count toward the gap limits, so they never split, end or shorten a
   finding.  Normalised forms. */
const WV5_PARENTHETICALS = [
  ["صلي", "الله", "عليه", "وعلي", "اله", "وسلم"], ["صلي", "الله", "عليه", "وسلم"], ["عليه", "الصلاه", "والسلام"],
  ["عليه", "السلام"], ["عليهم", "السلام"], ["رضي", "الله", "عنهما"], ["رضي", "الله", "عنهم"], ["رضي", "الله", "عنهن"],
  ["رضي", "الله", "عنها"], ["رضي", "الله", "عنه"], ["رحمهم", "الله"], ["رحمه", "الله"], ["عز", "وجل"], ["جل", "وعلا"],
  ["جل", "جلاله"], ["سبحانه", "وتعالي"], ["تبارك", "وتعالي"], ["تعالي"], ["يعني"]
];

function wv5_phraseMask(norms) {
  const n = norms.length, mask = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    for (const f of WV5_PARENTHETICALS) {
      if (p + f.length > n) continue;
      let ok = true;
      for (let k = 0; k < f.length; k++) if (norms[p + k] !== f[k]) { ok = false; break; }
      if (ok) { for (let k = 0; k < f.length; k++) mask[p + k] = 1; break; }
    }
  }
  return mask;
}

/* ---- spelled-out muqatta'at (review note 9): the ASR writes «ألف لام ميم» for «الم» -------------------------------- */
const WV5_LETTER_NAMES = { "الف": "ا", "لام": "ل", "ميم": "م", "صاد": "ص", "را": "ر", "راء": "ر", "كاف": "ك", "ها": "ه", "هاء": "ه",
  "يا": "ي", "ياء": "ي", "عين": "ع", "طا": "ط", "طاء": "ط", "سين": "س", "حا": "ح", "حاء": "ح", "قاف": "ق", "نون": "ن" };

/* muq[i] = [{ norm, len }]: the transcript words ending at i spell out the muqatta'a `norm` over `len` words */
function wv5_muqattaat(tN) {
  const muq = new Array(tN.length).fill(null);
  for (let i = 0; i < tN.length; i++) {
    let letters = "";
    for (let L = 1; L <= 5 && i - L + 1 >= 0; L++) {
      const ch = WV5_LETTER_NAMES[tN[i - L + 1]];
      if (!ch) break;
      letters = ch + letters;
      if (MUQATTAAT_WORDS.has(letters) && (L >= 2 || tN[i].length >= 3)) (muq[i] = muq[i] || []).push({ norm: letters, len: L });
    }
  }
  return muq;
}

/* ---- cues (review notes 17, 25, 27) -------------------------------------------------------------------------------- */
const WV5_QAWL = new Set(["قوله", "وقوله", "بقوله", "لقوله", "كقوله"]);
const WV5_NON_QURAN_SPEAKERS = new Set(["صلي", "وسلم", "والسلام", "النبي", "رسول", "رحمه", "العلماء", "المفسرين", "الشافعي", "احمد", "مالك"]);
const WV5_STRONG_HADITH_CUES = [["وفي", "روايه"], ["في", "روايه"], ["وفي", "لفظ"], ["في", "لفظ"], ["ولفظه"], ["وفي", "لفظه"]];
// the Prophet's own speech introduced right before the span (<= 3 words before it, honorifics not counted)
const WV5_PROPHET_SAID = [["قال", "رسول", "الله"], ["فقال", "رسول", "الله"], ["يقول", "رسول", "الله"], ["قال", "النبي"], ["فقال", "النبي"],
  ["يقول", "النبي"], ["قال", "صلي", "الله", "عليه", "وسلم"], ["يقول", "صلي", "الله", "عليه", "وسلم"], ["قال", "عليه", "الصلاه", "والسلام"],
  ["يقول", "عليه", "الصلاه", "والسلام"]];
const WV5_TAKHRIJ_HEAD = new Set(["رواه", "ورواه", "اخرجه", "واخرجه", "خرجه"]);
const WV5_TAKHRIJ_BOOKS = new Set(["البخاري", "مسلم", "الترمذي", "النسائي", "ابو", "ابن", "احمد", "الامام", "الشيخان", "الخمسه", "السبعه",
  "الجماعه", "الاربعه", "الثلاثه", "مالك", "البيهقي", "الحاكم", "الطبراني", "الدارقطني", "الدارمي", "البزار", "اهل"]);

/* What a transcript says around its words that tells a hadith: near-certain cues, «قال رسول الله ﷺ» (how many words it
   has) and a takhrij.  Found once, asked about by every candidate. */
function wv5_hadithSigns(tN, free) {
  const n = tN.length, takhrij = new Uint8Array(n), spoken = new Int32Array(n + 1);
  for (let p = 0; p + 1 < n; p++) {
    if ((tN[p] === "متفق" && tN[p + 1] === "عليه") || (WV5_TAKHRIJ_HEAD.has(tN[p]) && WV5_TAKHRIJ_BOOKS.has(tN[p + 1]))) takhrij[p] = 1;
  }
  for (let p = 0; p < n; p++) spoken[p + 1] = spoken[p] + (free && free[p] ? 0 : 1);      // words before p that are not honorifics
  return { strong: phraseLengths(tN, WV5_STRONG_HADITH_CUES), said: phraseLengths(tN, WV5_PROPHET_SAID, true), takhrij, spoken };
}

/* ---- words as numbers ------------------------------------------------------------------------------------------------
   Near-match qualities as places in this list, so that the comparison of two words fits in a byte. */
const WV5_QUALITY = [0, WV5_Q.short, WV5_Q.firstLetter, 0.85, WV5_Q.prefix, WV5_Q.vowelEnd, 0.95, 1];
const WV5_SAME = 7, WV5_QUL = 5;           // the same word;  «قال» for «قل»
const WV5_JOINED = 8, WV5_LETTERS = 16;    // added in the alignment: two spoken words are the one written word;  spelled-out letters
const WV5_WORDS = 2 ** 21;                 // word numbers and places in a transcript stay below this
const WV5_ROWS = 120, WV5_COLS = 180;      // the longest stretch of the transcript and of a text that are compared at once
const WV5_FIRST = 63, WV5_LAST_TWO = 0xFFF << 6, WV5_HAMZA = shapeOf("ء") & WV5_FIRST;   // see shapeOf()
const WV5_TYPES = ["QURAN", "HADITH", "ADHKAR"];
const WV5_ONE_OF_TWO = new Map([...ASSIMILATED].map(x => { const [a, b, one] = x.split("|"); return [`${a} ${b}`, one]; }));   // «ان لا» = «الا»
const WV5_FORMULAS = Map.groupBy(QUARANTINED_FORMULAS, f => f[0]);

/* A text lined up with a stretch of the transcript. */
class WV5Result {
  constructor(fields, ctx, readings) {
    Object.assign(this, fields);
    this.spans = fields.segments.flat();        // kept apart: trimming a finding changes its segments
    this._quote = fields.qSegments.slice(); this._ctx = ctx; this._readings = readings; this._canonical = null;
  }

  /* the segments as the books write them; a word heard in another qira'ah is written as that one has it */
  get canonicalSegments() {
    if (!this._canonical) {
      const { vocalizedWords: voc, normWords, unitId } = this.unit, other = new Map();
      for (const [i, j] of this._readings) {
        const { vocOverride } = matchWordWithQiraat(this._ctx.tN[i], normWords[j], this.type === "QURAN" ? unitId : "", voc[j]);
        if (vocOverride) other.set(j, vocOverride);
      }
      this._canonical = this._quote.map(([a, b]) => voc.slice(a, b).map((w, k) => other.get(a + k) || w).join(" "));
    }
    return this._canonical;
  }
}

function eachWord(r, f) { for (let x = 0; x < r.spans.length; x += 2) for (let t = r.spans[x]; t < r.spans[x + 1]; t++) f(t); }

/* how many words of the transcript two results have in common */
function wv5_common(a, b) {
  const A = a.spans, B = b.spans;
  let n = 0;
  for (let x = 0, y = 0; x < A.length && y < B.length;) {
    n += Math.max(0, Math.min(A[x + 1], B[y + 1]) - Math.max(A[x], B[y]));
    if (A[x + 1] < B[y + 1]) x += 2; else y += 2;
  }
  return n;
}

class WahyEngineV5 {
  /* `books`: the corpus already read into numbers (books.ts), shared by the engines that search the same corpus */
  constructor(quranData, hadithData, params = {}, adhkarData, outsideHadithData, books) {
    if (adhkarData === undefined) adhkarData = [];
    if (outsideHadithData === undefined) outsideHadithData = [];
    let profile = params.v5Profile;
    profile = WV5_PROFILES[profile] ? profile : "normal";
    const prof = WV5_PROFILES[profile], v5 = params.v5 || {};
    const P = Object.assign({}, WV5_DEFAULTS);
    if (params.maxTranscriptGap) P.maxTGap = params.maxTranscriptGap;      // same UI sliders as v3
    if (params.maxVerseGap !== undefined) P.maxVGap = params.maxVerseGap;
    Object.assign(P, prof, v5);                                            // profile, then engine-level overrides, win over the sliders
    for (const k of ["th", "completeVerse", "guard", "fix"]) P[k] = Object.assign({}, WV5_DEFAULTS[k], prof[k] || {}, v5[k] || {});
    P.profile = profile;
    this._ctorArgs = [params, adhkarData, outsideHadithData];      // to rebuild the same engine with other v5 params
    this.P = P;

    this.books = books || new Books({ ayat: quranData, hadiths: hadithData, adhkar: adhkarData || [], outside: outsideHadithData || [] });
    const settings = { idfCap: P.idfCap, lowSpecMul: P.lowSpecMul, bigramMinMass: P.bigramMinMass, bgMax: P.bgMax, uniMax: P.uniMax, uniMinW: P.uniMinW };
    this.index = this.books.index(`v5 ${JSON.stringify(settings)}`, () => buildV5Index(this.books, settings, wv5_variantKeys, WV5_PARENTHETICALS));
    this.wt = [this.index.quranWeight, this.index.hadithWeight, this.index.adhkarWeight];
    // the ayat where some reading has another word: comparing two words there depends on the ayah
    this._readingIds = [...new Set(Object.keys(QIRAAT_FARSH_VARIANTS).map(k => k.split("|")[0]))];
    this._readingOf = new Map(this._readingIds.map((id, k) => [this.books.byId.indexOf(id), k + 1]));
    this._qul = this.books.vocabulary.find("قل");
    this._forgetWords();

    const cells = WV5_ROWS * WV5_COLS;           // room for the alignment and the seeds
    this._H = new Float32Array(cells); this._Pp = new Int32Array(cells); this._K = new Uint8Array(cells); this._Q = new Uint8Array(cells); this._above = new Int16Array(cells);
    this._col = { word: new Int32Array(WV5_COLS), shape: new Int32Array(WV5_COLS), bones: new Int32Array(WV5_COLS), weight: new Float64Array(WV5_COLS),
      miss: new Float64Array(WV5_COLS), best: new Float64Array(WV5_COLS), last: new Int16Array(WV5_COLS) };
    this._gap = new Float64Array(P.maxTGap + 1);
    for (let g = 1; g <= P.maxTGap; g++) this._gap[g] = Math.fround(P.gapTOpen + P.gapTExt * g);
    this._seedsOf = { first: new Int32Array(this.books.count).fill(-1), last: new Int32Array(this.books.count), most: new Float64Array(this.books.count) };
  }

  /* the corpus units, for everything outside the engine (envelopes, editor, search) */
  get units() { return this.books.byId; }
  get unitList() { return this.books.index("all", () => Array.from({ length: this.books.count }, (_, i) => this.books.unit(i))); }
  get quranUnits() { return this.unitList.filter(u => u.typeCode === 0); }
  get hadithUnits() { return this.unitList.filter(u => u.typeCode === 1 && !u.isOutsideCorpus); }
  get adhkarUnits() { return this.unitList.filter(u => u.typeCode === 2); }

  /* v3-compatible rarity score for a normalized word, used by the editor/inspector (FN Studio suggestions,
     re-aligning a finding after its boundaries change). Same meaning as QuotationMatcherJS.getIdf. */
  getIdf(normWord) {
    if (MUQATTAAT_WORDS.has(normWord)) return 6.5;
    const w = word => { const id = this.books.vocabulary.find(word); return id < 0 ? undefined : this.index.wmax[id]; };
    const full = w(normWord), base = w(stripProclitic(normWord));
    if (full !== undefined && base !== undefined) return Math.min(full, base);
    if (full !== undefined) return full;
    if (base !== undefined) return base;
    return isLowSpecWord(normWord) ? 0.2 : 5.5;
  }

  /* ------------------------------------------------------- words as numbers */
  /* Words of the books have their number there, other spoken words get the next ones.  What two words are to each other
     is remembered in a table of fixed size (a later pair may take the place of an earlier one). */
  _forgetWords() {
    this._others = new WordTable();
    this._pair = new Float64Array(1 << 19).fill(-1); this._pairQuality = new Uint8Array(1 << 19);
    this._alternatives = new Map();
  }
  _word(t) { const V = this.books.vocabulary.size; return t < V ? this.books.vocabulary.at(t) : this._others.at(t - V); }

  /* near-match quality of spoken word t and corpus word v, as a place in WV5_QUALITY.  `reading`: number of the ayah in
     _readingIds when another reading has other words there, else 0 */
  _quality(t, v, reading) {
    if (t === v) return WV5_SAME;
    const slot = (Math.imul(t, 0x9E3779B1) ^ Math.imul(v, 0x85EBCA6B) ^ Math.imul(reading, 0x27D4EB2F)) >>> 13;
    const pair = (reading * WV5_WORDS + t) * WV5_WORDS + v;
    if (this._pair[slot] === pair) return this._pairQuality[slot];
    const a = this._word(t), b = this._word(v);
    let q = 0;
    if (Math.abs(a.length - b.length) <= 3) {
      q = matchWordWithQiraat(a, b, reading ? this._readingIds[reading - 1] : "", "").qual || (this.P.fix.variants ? wv5_variantQual(a, b) : 0);
    }
    this._pair[slot] = pair;
    return (this._pairQuality[slot] = WV5_QUALITY.indexOf(q));
  }

  /* rare words of the books for a spoken word they do not have: the ASR damaged one letter, or it is a v5 spelling variant */
  _alternativesOf(norm) {
    let out = this._alternatives.get(norm);
    if (out) return out;
    out = [];
    if (norm.length >= 4) {
      const near = [];
      for (const form of oneLetterLess(norm)) for (const id of nearWords(this.index, "d" + form, 6)) if (near.length < 4 && !near.includes(id)) near.push(id);
      out = near.filter(id => { const w = this._word(id); return Math.abs(w.length - norm.length) <= 1 && levenshteinLe1(norm, w); });
    }
    if (this.P.fix.variants && norm.length >= 3) {
      const variants = [];
      for (const key of wv5_variantKeys(norm)) for (const id of nearWords(this.index, key, 8)) {
        if (!variants.includes(id) && wv5_variantQual(norm, this._word(id)) > 0) variants.push(id);
      }
      out = out.concat(variants.slice(0, 6));
    }
    this._alternatives.set(norm, out);
    return out;
  }

  /* ----------------------------------------------------- transcript context */
  /* the transcript in numbers, and what is asked about its words again and again */
  _prepare(tokens) {
    if (this._others.size > 100000) this._forgetWords();
    const P = this.P, n = tokens.length, tN = tokens.map(t => t.norm), voc = this.books.vocabulary;
    const word = new Int32Array(n), shape = new Int32Array(n), tw = [0, 1, 2].map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) {
      const id = voc.find(tN[i]);
      word[i] = id < 0 ? voc.size + this._others.add(tN[i]) : id;
      shape[i] = id < 0 ? shapeOf(tN[i]) : this.index.shape[id];
      for (let t = 0; t < 3; t++) tw[t][i] = id < 0 ? 99 : this.wt[t][id];
    }
    const fm = new Float32Array(n).fill(1);       // QURAN: cue-exempt formula mask
    const fmH = new Float32Array(n).fill(1);      // HADITH: formulas (khutbat al-haja, tasliya ...) never count
    for (let p = 0; p < n; p++) {
      for (const f of WV5_FORMULAS.get(tN[p]) || []) {
        if (p + f.length > n || !f.every((w, k) => tN[p + k] === w)) continue;
        for (let k = 0; k < f.length; k++) fmH[p + k] = Math.min(fmH[p + k], P.formulaMulHadith);
        if (QuotationMatcherJS.prototype._hasCitationCue(tN, p, "QURAN")) continue;
        for (let k = 0; k < f.length; k++) fm[p + k] = Math.min(fm[p + k], P.formulaMul);
      }
    }
    const surahMentions = [];
    for (let i = 0; i + 1 < n; i++) {
      if (tN[i] === "سوره" || stripProclitic(tN[i]) === "سوره") {
        const s = SURAH_NAME_TO_NUM[tN[i + 1]];
        if (s) surahMentions.push({ pos: i, surah: s });
      }
    }
    const free = P.fix.free ? wv5_phraseMask(tN) : null, freeBefore = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) freeBefore[i + 1] = freeBefore[i] + (free ? free[i] : 0);
    const muq = P.fix.muq ? wv5_muqattaat(tN) : null;
    if (muq) for (const spelled of muq) if (spelled) for (const x of spelled) x.id = voc.find(x.norm);
    // every two neighbouring words as one word of the books: joined[i] = words i - 1 and i («لب المرصاد»), see _isJoined()
    const joined = new Array(n).fill(""), joinedId = new Int32Array(n).fill(-1), joinedBones = new Int32Array(n), oneOfTwo = new Int32Array(n).fill(-1);
    for (let i = 1; i < n; i++) {
      joined[i] = normalizeArabic(tN[i - 1] + tN[i]);
      joinedId[i] = voc.find(joined[i]); joinedBones[i] = hashOf(stripMedialAlefs(joined[i]));
      const one = WV5_ONE_OF_TWO.get(`${tN[i - 1]} ${tN[i]}`);
      if (one) oneOfTwo[i] = voc.find(one);
    }
    this._free = free;
    return (this._ctx = { n, tokens, tN, word, shape, tw, fm, fmH, fmNone: new Float32Array(n).fill(1), surahMentions, free, freeBefore, muq,
      joined, joinedId, joinedBones, oneOfTwo, signs: wv5_hadithSigns(tN, free) });
  }

  _contextOf(tokens) { return this._ctx && this._ctx.tokens === tokens ? this._ctx : this._prepare(tokens); }

  /* «قال» written by the ASR for a verse-initial «قل» (review note 8).  «قال» is also the commonest cue word, so it only
     counts when the verse starts with «قل» and the NEXT transcript word continues the verse. */
  _isQul(u, ctx, i) {
    const { W, start, type } = this.books, base = start[u];
    if (type[u] !== 0 || W[base] !== this._qul || start[u + 1] - base < 2 || ctx.tN[i] !== "قال" || i + 1 >= ctx.n) return false;
    return WV5_QUALITY[this._quality(ctx.word[i + 1], W[base + 1], this._readingOf.get(u) || 0)] >= 0.85;
  }

  /* ------------------------------------------------------------- seeding */
  /* Where a pair of neighbouring words or a rare word of the transcript stands in the books.  Seeds of one text on
     about the same diagonal make a cluster, a place to compare.  The strongest come first. */
  _clusters(ctx) {
    const P = this.P, { n, tN, word } = ctx, { W, start, type } = this.books, V = this.books.vocabulary.size;
    const { pairAt, pairs, rareAt, rare } = this.index, { first, last, most } = this._seedsOf;
    const units = [], seedI = [], seedP = [], next = [];
    first.fill(-1);
    // the seeds of a text are a chain in the order they are found; `most` is more than any of its clusters can weigh
    const add = (i, p) => {
      const u = this.books.textAt(p), k = seedI.length;
      if (first[u] < 0) { first[u] = k; most[u] = 0; units.push(u); } else next[last[u]] = k;
      last[u] = k; most[u] += this.wt[type[u]][W[p]];
      seedI.push(i); seedP.push(p); next.push(-1);
    };
    const addRare = (i, id) => { for (let k = rareAt[id]; k < rareAt[id + 1]; k++) add(i, rare[k]); };
    for (let i = 0; i < n; i++) {
      const id = word[i];
      if (id < V) {
        const s = i + 1 < n && word[i + 1] < V ? pairOf(this.index, id, word[i + 1]) : -1;
        if (s >= 0) for (let k = pairAt[s]; k < pairAt[s + 1]; k++) { add(i, pairs[k]); if (P.fix.seed2) add(i + 1, pairs[k] + 1); }
        addRare(i, id);
      } else {
        // a word missing from the corpus vocabulary seeds through its damaged forms and spelling variants (a known word
        // seeding its variants as well multiplies the candidates by ten for nothing: its own exact seeds already exist)
        for (const other of this._alternativesOf(tN[i])) addRare(i, other);
      }
      // one corpus word split in two by the ASR («لب المرصاد» = «لبالمرصاد», «لا في» = «لفي»): the joined form seeds
      if (P.fix.fused && i + 1 < n) {
        if (ctx.joinedId[i + 1] >= 0) addRare(i + 1, ctx.joinedId[i + 1]);
        if (tN[i].endsWith("ا")) { const j = this.books.vocabulary.find(normalizeArabic(tN[i].slice(0, -1) + tN[i + 1])); if (j >= 0) addRare(i + 1, j); }
      }
    }
    const clusters = [];
    for (const u of units) {
      if (most[u] < P.seedMinMass - 1e-6) continue;
      const wt = this.wt[type[u]], base = start[u], seeds = [];
      for (let k = first[u]; k >= 0; k = next[k]) seeds.push((seedP[k] - base - seedI[k] + WV5_WORDS) * WV5_WORDS + seedI[k]);
      // by diagonal (d = j - i) first, then by transcript order inside a group of near diagonals
      seeds.sort((a, b) => a - b);
      for (let a = 0, b = 0; a < seeds.length; a = b) {
        const group = [];
        let d = Math.floor(seeds[a] / WV5_WORDS);
        for (; b < seeds.length; b++) {
          const e = Math.floor(seeds[b] / WV5_WORDS), i = seeds[b] - e * WV5_WORDS;
          if (e - d > P.clusterGapD) break;
          d = e; group.push(i * WV5_WORDS + (e - WV5_WORDS + i));
        }
        group.sort((x, y) => x - y);
        // mass = sum over distinct transcript positions of the best seed weight
        let i0 = -1, i1 = -1, j0 = 0, j1 = 0, mass = 0, best = 0, distinct = 0;
        const flush = () => {
          mass += best;
          // one lone seed word must be very rare; otherwise two distinct transcript words must agree
          if (mass >= P.seedMinMass && (distinct >= 2 || mass >= P.singleSeedMass)) clusters.push({ ui: u, i0, i1, j0, j1, mass });
        };
        for (const x of group) {
          const i = Math.floor(x / WV5_WORDS), j = x - i * WV5_WORDS, w = wt[W[base + j]];
          if (i0 < 0 || i - i1 > P.clusterGapT || i - i0 > P.clusterMaxSpan) {
            if (i0 >= 0) flush();
            i0 = i; i1 = -1; j0 = j1 = j; mass = 0; best = 0; distinct = 0;
          }
          if (i !== i1) { mass += best; best = 0; distinct++; }
          i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
          if (w > best) best = w;
        }
        flush();
      }
    }
    return clusters.sort((a, b) => b.mass - a.mass);
  }

  /* ------------------------------------------------------------ alignment */
  /* The best way to follow text u with the words around cluster c, or null when it scores less than `need`.
     First every spoken word is compared with every word of the text.  A path cannot score more than the best partners of
     all its words together, so most clusters end there.  Then the path: only cells that some cell above zero leads to
     are looked at. */
  _align(u, ctx, fm, c, need = 0) {
    const P = this.P, { W, start, type } = this.books, base = start[u], len = start[u + 1] - base, t = type[u];
    const i0 = Math.max(0, c.i0 - 4), j0 = Math.max(0, c.j0 - 6);
    const n = Math.min(WV5_ROWS, Math.min(ctx.n - 1, c.i1 + 6) - i0 + 1);
    const m = Math.min(WV5_COLS, Math.min(len - 1, c.j1 + 8) - j0 + 1);
    if (n < 1 || m < 1) return null;
    const { _H: H, _Pp: PP, _K: K, _Q: Q, _above: above, _gap: gap, _col: col } = this, { weight: wv, miss, last } = col;
    const { joinedId, joinedBones, oneOfTwo, freeBefore, muq } = ctx, tw = ctx.tw[t], reading = t === 0 ? this._readingOf.get(u) || 0 : 0;
    for (let b = 0; b < m; b++) {
      const v = W[base + j0 + b], w = this.wt[t][v];
      col.word[b] = v; col.shape[b] = this.index.shape[v]; col.bones[b] = this.index.bones[v];
      wv[b] = w; miss[b] = P.mismatchBase + P.mismatchMul * Math.min(w, 6); col.best[b] = 0; last[b] = -1;
    }

    let most = 0;
    for (let a = 0; a < n; a++) {
      const i = i0 + a, id = ctx.word[i], shape = ctx.shape[i], w = tw[i], f = fm[i], letters = muq && muq[i];
      let best = 0;
      for (let b = 0; b < m; b++) {
        const v = col.word[b], s = col.shape[b], x = s ^ shape;
        let q = 0, gain = 0;
        // two words that match have the same first letter or the same last two, or a hamza that is not said comes first
        if (v === id) q = WV5_SAME;
        else if ((x & WV5_FIRST) === 0 || (x & WV5_LAST_TWO) === 0 || (s & WV5_FIRST) === WV5_HAMZA || reading) q = this._quality(id, v, reading);
        if (q === 0 && b === 0 && j0 === 0 && P.fix.qul && this._isQul(u, ctx, i)) q = WV5_QUL;
        if (q) gain = WV5_QUALITY[q] * Math.min(wv[b], w) * f;
        if (q !== WV5_SAME) {
          if (a > 0 && (v === joinedId[i] || v === oneOfTwo[i] || (col.bones[b] === joinedBones[i] && this._isJoined(ctx, i, v)))) { q |= WV5_JOINED; gain = Math.max(gain, wv[b]); }
          if (letters && letters.some(x => x.id === v)) { q |= WV5_LETTERS; gain = Math.max(gain, wv[b]); }
        }
        Q[a * m + b] = q;
        if (gain > best) best = gain;
        if (gain > col.best[b]) col.best[b] = gain;
      }
      most += best;
    }
    let mostOfText = 0;
    for (let b = 0; b < m; b++) mostOfText += col.best[b];
    if (Math.min(most, mostOfText) * 1.0001 < need) return null;      // 1.0001: scores are rounded on the way

    // the best cell to come from: some spoken words are skipped (rows above) or some words of the text (columns before).
    // Parenthetical words (honorifics, asides) are skipped for free and do not count toward the limits
    const G = P.maxTGap, D = P.maxVGap, aside = P.fix.free ? this.index.aside : null, at = base + j0;
    let predV = 0, predI = -1;
    const bestPred = (a, b, row, from) => {          // `row`: the last row above `a` with a value in column b - 1; `from`: first column with one in row a - 1
      predV = 0; predI = -1;
      if (a < 1 || b < 1) return;
      for (let r = row; r >= 0; r = above[r * m + b - 1]) {
        if (r >= a) continue;
        const g = a - 1 - r, k = g - freeBefore[i0 + a] + freeBefore[i0 + r + 1];
        if (k > G || g > G + 8) break;
        const v = H[r * m + b - 1] - gap[k];
        if (v > predV) { predV = v; predI = r * m + b - 1; }
      }
      if (from > b - 2) return;
      for (let d = 1, dn = 0, cost = 0; b - 1 - d >= 0; d++) {
        if (!(aside && aside[at + b - d])) { dn++; cost += wv[b - d] * P.gapVExt; }
        if (dn > D || d > D + 8) break;
        const h = H[(a - 1) * m + b - 1 - d];
        if (h > 0) { const v = h - (dn ? P.gapVOpen + cost : 0); if (v > predV) { predV = v; predI = (a - 1) * m + b - 1 - d; } }
      }
    };

    let bestEnd = 0, bestIdx = -1, before = m, before2 = m;      // before, before2: the first column with a value one and two rows up
    for (let a = 0; a < n; a++) {
      const i = i0 + a, f = fm[i], w = tw[i];
      let row = -1, first = m;
      for (let b = 0; b < m; b++) {
        const idx = a * m + b, code = Q[idx], q = code & 7, lastRow = last[b];
        if (code === 0 && row < 0 && before > b - 2) { H[idx] = 0; row = lastRow; continue; }
        bestPred(a, b, row, before);
        let val = q ? predV + WV5_QUALITY[q] * Math.min(wv[b], w) * f : predV - miss[b], pI = predI, kind = 0;
        if (code & WV5_JOINED) {
          bestPred(a - 1, b, row, before2);
          const v2 = predV + 0.92 * Math.min(wv[b], w, tw[i - 1]) * Math.min(f, fm[i - 1]);
          if (v2 > val) { val = v2; pI = predI; kind = 1; }
        }
        // spelled-out muqatta'at: several letter-name words = one verse word (kind 10 + number of words)
        if (code & WV5_LETTERS) {
          for (const x of muq[i]) {
            if (x.id !== col.word[b] || a - x.len + 1 < 0) continue;
            bestPred(a - x.len + 1, b, row, 0);
            const v2 = predV + wv[b];
            if (v2 > val) { val = v2; pI = predI; kind = 10 + x.len; }
          }
        }
        row = lastRow;
        if (val <= 0) { H[idx] = 0; continue; }
        H[idx] = val; PP[idx] = pI; K[idx] = kind; above[idx] = lastRow; last[b] = a;
        if (first === m) first = b;
        if ((q || kind) && val > bestEnd) { bestEnd = val; bestIdx = idx; }
      }
      before2 = before; before = first;
    }
    if (bestIdx < 0 || bestEnd < need) return null;

    const path = [];
    for (let idx = bestIdx; idx >= 0; idx = PP[idx]) {
      const a = (idx / m) | 0;
      path.push({ i: i0 + a, j: j0 + idx - a * m, kind: K[idx] });
    }
    path.reverse();
    return { S: bestEnd, path, i0, j0 };
  }

  /* spoken words i - 1 and i together are corpus word v, but for its inner alefs */
  _isJoined(ctx, i, v) {
    const target = this._word(v);
    return target.length >= 3 && stripMedialAlefs(ctx.joined[i]) === stripMedialAlefs(target);
  }

  _describe(u, al, ctx, fm) {
    const P = this.P, { W, start, type } = this.books, base = start[u], len = start[u + 1] - base, t = type[u], unit = this.books.unit(u);
    const wt = this.wt[t], tw = ctx.tw[t], low = this.index.low, reading = t === 0 ? this._readingOf.get(u) || 0 : 0, free = ctx.free;
    const cells = [], readings = [];
    let E = 0, matched = 0, content = 0, run = 0, exactRun = 0, qir = null;
    let prev = null;
    for (const p of al.path) {
      const tS = p.kind === 1 ? p.i - 1 : (p.kind >= 10 ? p.i - (p.kind - 10) + 1 : p.i), v = W[base + p.j], heard = ctx.word[p.i];
      let q = WV5_QUALITY[this._quality(heard, v, reading)], qiraah = null;
      // a full match of two different words is a reading of the Quran
      if (heard !== v && (q === 1 || Math.abs(ctx.tN[p.i].length - this.books.vocabulary.length(v)) > 3)) {
        const r = matchWordWithQiraat(ctx.tN[p.i], this._word(v), t === 0 ? unit.unitId : "", "");
        q = r.qual; qiraah = r.qiraah;
      }
      if (p.kind) q = p.kind === 1 ? 0.92 : 1;
      if (q === 0 && p.j === 0 && P.fix.qul && this._isQul(u, ctx, p.i)) q = 0.9;
      const cell = { tS, tE: p.i + 1, j: p.j, q };
      cells.push(cell);
      if (qiraah) readings.push([p.i, p.j]);
      if (q > 0) {
        matched++;
        E += q * Math.min(wt[v], tw[p.i]) * fm[p.i];
        if (q >= 0.85 && !low[v]) content++;
        if (qiraah && (qir === null || (QIRAAT_PRIORITY_RANK[qiraah] || 99) < (QIRAAT_PRIORITY_RANK[qir] || 99))) qir = qiraah;
        // v5: a run continues through ASR spelling variants (q >= runQ), not only exact words
        if (q >= P.runQ && prev && prev.q >= P.runQ && tS === prev.tE && p.j === prev.j + 1) run++; else run = 1;
        if (run > exactRun) exactRun = run;
      }
      prev = cell;
    }
    const segs = [], qsegs = [], gaps = [];
    let tS = cells[0].tS, qS = cells[0].j, pTE = cells[0].tE, pJ = cells[0].j;
    for (let k = 1; k < cells.length; k++) {
      const c = cells[k];
      let gapW = c.tS - pTE;
      if (free && gapW > 0) for (let k = pTE; k < c.tS; k++) if (free[k]) gapW--;
      if (gapW >= P.segmentGapMin) {
        segs.push([tS, pTE]); qsegs.push([qS, pJ + 1]); gaps.push([pTE, c.tS]);
        tS = c.tS; qS = c.j;
      }
      pTE = c.tE; pJ = c.j;
    }
    segs.push([tS, pTE]); qsegs.push([qS, pJ + 1]);
    let ntok = 0;
    for (const [s, e] of segs) ntok += e - s;
    return new WV5Result({
      unit, type: unit.sourceType, S: al.S - 0.6 * readings.length, E, matched, content, exactRun,
      coverage: matched / Math.max(1, len), qiraah: qir,
      tStart: segs[0][0], tEnd: segs[segs.length - 1][1],
      segments: segs, qSegments: qsegs, commentaryGaps: gaps, ntok,
    }, ctx, readings);
  }

  /* --------------------------------------------------------------- detect */
  detect(transcript) { return this._detect(tokenizeText(transcript)); }

  _detect(tokens) {
    const P = this.P, n = tokens.length, { type } = this.books;
    if (n < 2) return [];
    const ctx = this._contextOf(tokens), clusters = this._clusters(ctx);
    const results = [], regionCount = new Int16Array(n);
    this.lastStats = { clusters: clusters.length, dp: 0, errors: 0 };
    for (const c of clusters) {
      const mid = (c.i0 + c.i1) >> 1, t = type[c.ui];
      if (regionCount[mid] >= P.maxClustersPerRegion) continue;
      regionCount[mid]++;
      try {
        const fm = t === 2 ? ctx.fmNone : t === 1 ? ctx.fmH : ctx.fm;
        this.lastStats.dp++;
        const al = this._align(c.ui, ctx, fm, c, P.th[WV5_TYPES[t]].cand * (t === 0 ? 0.35 : 0.55));
        if (al) results.push(this._describe(c.ui, al, ctx, fm));
      } catch (e) { this.lastStats.errors++; this.lastError = e; }
    }
    this.lastResults = results;
    try { return this._finalize(results, tokens, ctx.tN, ctx); }
    catch (e) { this.lastError = e; this.lastStats.errors++; return []; }   // never take the whole lecture down
  }

  /* ------------------------------------------------------------ selection */
  /* thresholds for one candidate; a COMPLETE short verse is a far stronger claim than a fragment of the same score */
  _thr(t, cue) {
    const base = this.P.th[t.type];
    if (t.type === "QURAN" && t.coverage >= 0.99 && t.unit.length >= 3 && t.unit.length <= 10) {
      const c = this.P.completeVerse;
      return cue ? { cand: c.candCue, ver: c.verCue, amb: c.ambCue } : { cand: c.cand, ver: c.ver, amb: c.amb };
    }
    if (t.type === "ADHKAR" && cue) return { cand: 12, ver: 30, amb: 24 };
    // v5: a cue also lowers the bar for a FRAGMENT of a verse (review note 17: «قال تعالى إن الدين عند الله الإسلام»)
    if (t.type === "QURAN" && cue && this.P.fix.short) return { cand: Math.min(base.cand, this.P.fragCueCand), ver: base.ver, amb: base.amb };
    return base;
  }

  /* «قوله» / «في قوله» up to 4 words before the span is a Quran cue (v3 only accepts it right before the span),
     unless a hadith / scholar speaker is named around it ("قوله صلى الله عليه وسلم", "قوله رحمه الله") */
  _qawlCue(tN, tStart) {
    for (let k = tStart - 1; k >= Math.max(0, tStart - 4); k--) {
      if (!WV5_QAWL.has(tN[k])) continue;
      for (let x = Math.max(0, k - 3); x < tStart; x++) if (WV5_NON_QURAN_SPEAKERS.has(tN[x])) return false;
      return true;
    }
    return false;
  }

  /* 2 = near-certain hadith cue, 0 = none found here (the v3 cue list is checked by the caller) */
  _hadithCueStrength(ctx, tStart, tEnd) {
    const { strong, said, takhrij, spoken } = ctx.signs;
    // a takhrij within the 3 words after the span: «متفق عليه», «رواه البخاري / مسلم …», «أخرجه …» (review note 25).
    // Also at the very end of the span: Riyad al-Salihin's text carries the takhrij, so its matches swallow it
    for (let p = Math.max(tStart, tEnd - 3); p < Math.min(ctx.n - 1, tEnd + 3); p++) if (takhrij[p]) return 2;
    for (let p = Math.max(0, tStart - 8); p < tStart; p++) if (strong[p]) return 2;
    // «قال رسول الله ﷺ» introducing the span: at most 3 non-honorific words between the cue and the span
    for (let p = Math.max(0, tStart - 12); p < tStart; p++) if (said[p] && spoken[tStart] - spoken[Math.min(tStart, p + said[p])] <= 3) return 2;
    return 0;
  }

  _delta(S) { return Math.max(this.P.ambAbs, this.P.ambRel * S); }

  _finalize(results, tokens, tN, ctx) {
    const P = this.P, n = tokens.length;
    const BOOK_RANK = { Bukhari: 0, Muslim: 1, AbiDawud: 2, Tirmidhi: 3, Nasai: 4, IbnMajah: 5, Muwatta: 6, Nawawi40: 7, Qudsi40: 8 };
    for (const r of results) r.adj = r.S * P.conflictMul[r.type];
    // Quran-first: consecutive ayat quoted back-to-back are ONE explanation; their summed evidence competes
    {
      const qs = results.filter(r => r.type === "QURAN" && r.S >= P.th.QURAN.cand * 0.9).sort((a, b) => a.tStart - b.tStart);
      const parent = qs.map((_, i) => i);
      const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
      for (let a = 0; a < qs.length; a++) for (let b = 0; b < qs.length; b++) {
        if (a === b) continue;
        const ua = qs[a].unit, ub = qs[b].unit;
        // b must FOLLOW a in the transcript AND be the next ayah of the same surah (sequential, not competing)
        const gap = qs[b].tStart - qs[a].tEnd;
        if (ua.surah === ub.surah && ub.ayah === ua.ayah + 1 && gap >= -1 && gap <= 3) parent[find(b)] = find(a);
      }
      const sum = new Map(), best = new Map();
      qs.forEach((r, i) => { const k = find(i); const key = k + ":" + r.unit.ayah; if (!best.has(key) || best.get(key) < r.S) best.set(key, r.S); });
      for (const [key, v] of best) { const k = key.split(":")[0]; sum.set(k, (sum.get(k) || 0) + v); }
      qs.forEach((r, i) => { const tot = sum.get(String(find(i))); if (tot > r.S) r.adj = Math.max(r.adj, tot * P.conflictMul.QURAN); });
    }
    // Quran-first override: a hadith whose matched words are mostly Quran verses (e.g. khutbat al-haja quoting 3:102 / 33:70)
    // is just a carrier for those verses -> the verses win, the hadith is dropped.
    {
      const strongQ = results.filter(r => r.type === "QURAN" && r.S >= P.th.QURAN.ver && r.matched >= 5).sort((a, b) => b.S - a.S);
      if (strongQ.length) {
        for (let k = results.length - 1; k >= 0; k--) {
          const h = results[k];
          if (h.type !== "HADITH") continue;
          let covered = null, size = 0;
          for (const q of strongQ) {
            if (q.tEnd <= h.tStart || q.tStart >= h.tEnd || wv5_common(q, h) / q.ntok < 0.9) continue;
            covered ??= new Set();
            let fresh = 0;
            eachWord(q, t => { if (!covered.has(t)) fresh++; });
            if (fresh / q.ntok < 0.9) continue;
            eachWord(q, t => covered.add(t));
            size = covered.size;
          }
          if (size / h.ntok >= P.quranCarrierShare) results.splice(k, 1);
        }
      }
    }
    results.sort((a, b) => b.adj - a.adj || b.S - a.S);

    const groups = [];
    for (const r of results) {
      let placed = false;
      for (const g of groups) {
        if (g.top.tEnd <= r.tStart || g.top.tStart >= r.tEnd) continue;
        const frac = wv5_common(r, g.top) / Math.max(1, Math.min(r.ntok, g.top.ntok));
        if (frac >= 0.6) {
          if (r.type === g.top.type && r.S >= g.top.S - this._delta(g.top.S)) g.members.push(r); else g.losers.push(r);
          placed = true; break;
        }
        if (frac > 0.3) { g.losers.push(r); placed = true; break; }
      }
      if (!placed) groups.push({ top: r, members: [r], losers: [] });
    }

    // v5 (YouTube fatwas review, youtube_fatwas/docs/ENGINE_REVIEW.md bug 1): where a hadith / dhikr cue is looked for.
    // A hadith candidate's span can start inside the honorific that ends its cue («بقول النبي صلى | الله عليه وسلم
    // لا يحافظ…», 37klxebd1qI): the 8-word window before tStart then never holds the whole cue.
    // _trimParenthetical drops those words from the finding, but only at output, after the cue decided acceptance;
    // so the cue is looked for before the first word that is not free (an honorific or aside), as the trimmed span
    // will start. Quran cues are unchanged.
    const cueStart = (t) => {
      let s = t.tStart;
      if (P.fix.cueAfterFree && t.type !== "QURAN" && this._free) while (s < t.tEnd - 1 && this._free[s]) s++;
      return s;
    };
    const cueFor = (g) => {
      const t = g.top;
      const cueType = t.type === "QURAN" ? "QURAN" : "HADITH";
      const s = cueStart(t);
      if (t.type === "ADHKAR") {
        for (let k = Math.max(0, s - 5); k < s; k++) if (WV5_ADHKAR_CUES.has(tN[k])) return true;
        return false;
      }
      const v3cue = QuotationMatcherJS.prototype._hasCitationCue(tN, s, cueType, t.tEnd);
      if (!P.fix.cues) return v3cue;
      if (cueType === "QURAN") return v3cue || this._qawlCue(tN, t.tStart);
      return this._hadithCueStrength(ctx, s, t.tEnd) || v3cue;
    };
    // g.cue: 0 / false = none, true / 1 = cue, 2 = near-certain hadith cue (bigger bonus)
    for (const g of groups) { g.cue = cueFor(g); g.bonus = 0; const seen = new Set(); g.members = g.members.filter(m => !seen.has(m.unit) && seen.add(m.unit)); }

    // surah-name mention in the 16 tokens before the quote selects among ambiguous verses
    for (const g of groups) {
      if (g.top.type !== "QURAN") continue;
      const near = ctx.surahMentions.filter(s => s.pos < g.top.tStart && g.top.tStart - s.pos <= 16).map(s => s.surah);
      if (!near.length) continue;
      const hit = g.members.filter(m => near.includes(m.unit.surah));
      if (hit.length && hit.length < g.members.length) g.members = hit;
      if (hit.length) g.bonus += P.surahBonus;
    }

    // neighbour logic for consecutive ayat
    const quranGroups = groups.filter(g => g.top.type === "QURAN").sort((a, b) => a.top.tStart - b.top.tStart);
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < quranGroups.length; k++) {
        const g = quranGroups[k];
        if (g.members.length < 2) continue;
        const nb = [];
        if (k > 0 && g.top.tStart - quranGroups[k - 1].top.tEnd <= 3 && quranGroups[k - 1].members.length === 1) nb.push({ u: quranGroups[k - 1].members[0].unit, dir: +1 });
        if (k + 1 < quranGroups.length && quranGroups[k + 1].top.tStart - g.top.tEnd <= 3 && quranGroups[k + 1].members.length === 1) nb.push({ u: quranGroups[k + 1].members[0].unit, dir: -1 });
        for (const x of nb) {
          const hit = g.members.filter(m => m.unit.surah === x.u.surah && m.unit.ayah === x.u.ayah + x.dir);
          if (hit.length === 1) { g.members = hit; g.bonus += P.continuityBonus; break; }
        }
      }
    }
    for (let k = 0; k + 1 < quranGroups.length; k++) {
      const a = quranGroups[k], b = quranGroups[k + 1];
      if (a.members.length !== 1 || b.members.length !== 1) continue;
      const ua = a.members[0].unit, ub = b.members[0].unit;
      if (ua.surah === ub.surah && ub.ayah === ua.ayah + 1 && b.top.tStart - a.top.tEnd <= 3 && b.top.tStart - a.top.tEnd >= -1) {
        a.bonus += P.continuityBonus; b.bonus += P.continuityBonus; a.chained = b.chained = true;
      }
    }

    this.lastGroups = groups;
    for (const g of groups) {
      g.members.sort((x, y) => y.S - x.S);
      const t0 = g.members[0] || g.top;
      const th = this._thr(t0, g.cue);
      // v5 (review note 17, الزمر:62 / الرعد:16 «الله خالق كل شيء»): a phrase found word for word in several ayat
      if (P.fix.multi && t0.type === "QURAN" && g.members.length >= 2 && g.members.filter(m => m.exactRun >= 4).length >= 2) g.bonus += P.multiHomeBonus;
      const S = t0.S + g.bonus + (g.cue === 2 ? P.cueBonusStrong : (g.cue ? P.cueBonus : 0));
      g.ev = { t0, th, S, pass: S >= th.cand && this._passesGuards(g, t0, S, tokens, tN), rescued: false };
    }
    if (P.fix.ref) this._preferNeighbourRef(groups, tN, ctx);
    // neighbour probe: after an accepted ayah, test ayah-1 / ayah+1 directly on the adjacent words.
    // Short verses made only of common words (112:1-2) have no rare seed, but sit right beside a found verse.
    {
      // v5 (review note 20): two consecutive ayat that are each a near miss support each other (الانفطار:10-11)
      const nearMiss = g => g.top.type === "QURAN" && !g.ev.pass && g.members.length === 1 && g.ev.S >= P.nearMiss * g.ev.th.cand &&
        (g.ev.t0.unit.length <= 6 ? g.ev.t0.coverage >= 0.99 : g.ev.t0.coverage >= 0.6);
      if (P.fix.chain) {
        const qn = groups.filter(g => g.top.type === "QURAN" && g.members.length === 1).sort((x, y) => x.top.tStart - y.top.tStart);
        for (let k = 0; k + 1 < qn.length; k++) {
          const a = qn[k], b = qn[k + 1], ua = a.ev.t0.unit, ub = b.ev.t0.unit, gap = b.ev.t0.tStart - a.ev.t0.tEnd;
          if (ua.surah !== ub.surah || ub.ayah !== ua.ayah + 1 || gap < -1 || gap > 3) continue;
          if (!(nearMiss(a) && nearMiss(b)) || a.ev.S + b.ev.S < P.th.QURAN.cand + P.continuityBonus) continue;
          for (const g of [a, b]) Object.assign(g.ev, { pass: true, rescued: true, rescueVerified: false });
          a.chained = b.chained = true;
        }
      }
      // ... and the probe below also starts from a near miss: it is accepted only if the probed ayah is found too
      let frontier = groups.filter(g => g.top.type === "QURAN" && (g.ev.pass || (P.fix.chain && nearMiss(g))) && g.members.length === 1);
      for (let hop = 0; hop < 3 && frontier.length; hop++) {
        const fresh = [];
        for (const g of frontier) {
          const un = g.ev.t0.unit, weak = !g.ev.pass;
          for (const dir of [-1, +1]) {
            const u = this.units.get(`${un.surah}:${un.ayah + dir}`);
            if (!u) continue;
            if (groups.some(o => o.top.type === "QURAN" && o.members.some(m => m.unit === u) && o.top.tStart < g.top.tEnd + 6 && o.top.tEnd > g.top.tStart - 6)) continue;
            const len = u.length;
            const c = dir > 0
              ? { i0: Math.max(0, g.top.tEnd - 1), i1: Math.min(n - 1, g.top.tEnd + len + 8), j0: 0, j1: len - 1 }
              : { i0: Math.max(0, g.top.tStart - len - 8), i1: Math.min(n - 1, g.top.tStart + 1), j0: 0, j1: len - 1 };
            if (c.i1 < c.i0) continue;
            let al = null, r = null;
            try {
              al = this._align(u.idx, ctx, ctx.fm, { i0: c.i0 + 4, i1: c.i1 - 6, j0: c.j0 + 6, j1: c.j1 - 8 });
              if (al) r = this._describe(u.idx, al, ctx, ctx.fm);
            } catch (e) { continue; }
            if (!r) continue;
            const adjacent = dir > 0 ? (r.tStart >= g.top.tEnd - 1 && r.tStart <= g.top.tEnd + 3) : (r.tEnd <= g.top.tStart + 1 && r.tEnd >= g.top.tStart - 3);
            const okShort = len <= 6 ? (r.coverage >= 0.99 && r.S >= 1.5) : (r.coverage >= 0.6 && r.S >= P.th.QURAN.cand);
            if (!adjacent || !okShort) continue;
            // from a near miss, the pair must carry the evidence of one accepted verse
            if (weak && (g.ev.S + r.S < P.th.QURAN.cand + P.continuityBonus || (len <= 6 && r.S < 4))) continue;
            let clash = false;
            for (const o of groups) if (o.ev && o.ev.pass && wv5_common(r, o.top) / r.ntok > 0.3) { clash = true; break; }
            if (clash) continue;
            r.adj = r.S;
            const ng = { top: r, members: [r], losers: [], cue: false, bonus: P.continuityBonus, chained: true };
            ng.ev = { t0: r, th: this._thr(r, false), S: r.S + P.continuityBonus, pass: true, rescued: true, rescueVerified: !weak && (g.ev.rescued ? g.ev.rescueVerified : g.ev.S >= g.ev.th.ver) };
            if (weak) { Object.assign(g.ev, { pass: true, rescued: true, rescueVerified: false }); g.chained = true; }
            groups.push(ng); fresh.push(ng);
          }
        }
        frontier = fresh;
      }
    }
    // a COMPLETE short verse right next to an accepted consecutive ayah is accepted too (e.g. 112:1-2 beside 112:3-4)
    const qg2 = groups.filter(g => g.top.type === "QURAN").sort((x, y) => x.top.tStart - y.top.tStart);
    for (let k = 0; k < qg2.length; k++) {
      const g = qg2[k];
      if (g.ev.pass || g.members.length !== 1 || g.ev.t0.coverage < 0.99 || g.ev.S < 4) continue;
      for (const d of [-1, +1]) {
        const nb = qg2[k + d]; if (!nb || !nb.ev.pass || nb.members.length !== 1) continue;
        const [x, y] = d < 0 ? [nb, g] : [g, nb];
        const ux = x.ev.t0.unit, uy = y.ev.t0.unit, gap = y.top.tStart - x.top.tEnd;
        if (ux.surah === uy.surah && uy.ayah === ux.ayah + 1 && gap >= -1 && gap <= 3) {
          g.ev.pass = true; g.ev.rescued = true; g.ev.rescueVerified = nb.ev.S >= nb.ev.th.ver; g.chained = true; break;
        }
      }
    }
    const dets = [];
    for (const g of groups) {
      if (!g.ev.pass) continue;
      const { t0, th, S } = g.ev;
      const members = g.members.slice().sort((a, b) => (a.type === "HADITH" && b.type === "HADITH")
        ? ((BOOK_RANK[a.unit.bookKey] ?? 9) - (BOOK_RANK[b.unit.bookKey] ?? 9)) || (b.S - a.S)
        : (b.S - a.S));
      const refs = [], ids = [];
      const perBook = {};
      for (const m of members) {
        if (m.type === "HADITH") {
          const b = m.unit.bookKey; perBook[b] = (perBook[b] || 0) + 1;
          if (perBook[b] > P.maxPerBookListed) continue;
        }
        if (refs.length >= P.maxListedCandidates) break;
        refs.push(m.unit.displayRef); ids.push(m.unit.unitId);
      }
      const t = members[0];
      const ambiguous = members.length > 1;
      let band;
      if (t.unit.isOutsideCorpus) band = "VERIFIED";
      else if (g.ev.rescued) band = g.ev.rescueVerified ? "VERIFIED" : "CANDIDATE";
      else if (!ambiguous) band = S >= th.ver ? "VERIFIED" : "CANDIDATE";
      else band = S >= th.amb ? "AMBIGUOUS" : "CANDIDATE";

      const alsoAdhkar = g.losers.filter(l => l.type === "ADHKAR" && l.S >= P.th.ADHKAR.cand * 0.8).slice(0, 2).map(l => ({ unitId: l.unit.unitId, category: l.unit.category, ref: l.unit.dhikrRef }));
      const det = {
        sourceType: t.type, unitId: t.unit.unitId, displayRef: t.unit.displayRef,
        candidateRefs: refs.length ? refs : [t.unit.displayRef],
        candidateUnitIds: ids.length ? ids : [t.unit.unitId],
        candidateCount: members.length,
        isAmbiguous: ambiguous,
        isOutsideCorpus: Boolean(t.unit.isOutsideCorpus),
        confidenceBand: band,
        totalScore: Math.round(S * 100) / 100,
        hasCitationCue: Boolean(g.cue),
        hasFuzzyHeal: t.commentaryGaps.length === 0 && t.matched < (t.tEnd - t.tStart),
        tStart: t.tStart, tEnd: t.tEnd,
        charStart: tokens[t.tStart].charStart, charEnd: tokens[t.tEnd - 1].charEnd,
        segments: t.segments, qSegments: t.qSegments, canonicalSegments: t.canonicalSegments,
        commentaryGaps: t.commentaryGaps,
        qiraah: t.type === "QURAN" ? (t.qiraah || "hafs") : "",
        qiraahDisplay: t.type === "QURAN" ? (QIRAAT_AR_NAME[t.qiraah || "hafs"] || "رواية حفص عن عاصم") : "",
        evidence: { S: Math.round(t.S * 10) / 10, E: Math.round(t.E * 10) / 10, matched: t.matched, content: t.content, exactRun: t.exactRun, coverage: Math.round(t.coverage * 100) / 100, margin: members.length > 1 ? 0 : Math.round((t.S - (g.losers.filter(l => l.type === t.type).reduce((m, l) => Math.max(m, l.S), 0))) * 10) / 10 },
        chainedAyah: Boolean(g.chained)
      };
      if (alsoAdhkar.length) det.alsoAdhkar = alsoAdhkar;
      if (t.type === "HADITH") {
        const emb = [];
        for (const l of g.losers) {
          if (l.type !== "QURAN") continue;
          if (l.matched < 5 || l.S < P.th.QURAN.ver) continue;
          if (wv5_common(l, g.top) / l.ntok < 0.9) continue;
          const qs = l.qSegments[0], ts = l.segments[0];
          emb.push({ tStart: l.tStart, tEnd: l.tEnd, qStart: qs[0], qEnd: qs[1], unitId: l.unit.unitId, displayRef: l.unit.displayRef, canonical: l.canonicalSegments.join(" ") });
        }
        emb.sort((a, b) => a.tStart - b.tStart);
        const kept = []; for (const e of emb) if (!kept.some(k => e.tStart < k.tEnd && k.tStart < e.tEnd)) kept.push(e);
        if (kept.length && det.segments.length === 1) det.embeddedQuran = kept;
      }
      dets.push(det);
    }
    dets.sort((a, b) => a.tStart - b.tStart || b.totalScore - a.totalScore);
    if (!P.fix.merge) return dets;
    return this._mergeContinued(dets, tokens).map(d => this._trimParenthetical(d, tokens));
  }

  /* A long quote (more than one alignment window, ~80 words) comes out as several findings of the same text that
     overlap or touch, each continuing the previous one in the corpus (review note 14, card 87): they are one quote. */
  _mergeContinued(dets, tokens) {
    const out = [];
    for (const d of dets) {
      const a = out.length ? out[out.length - 1] : null;
      const aLastT = a && a.segments[a.segments.length - 1], aLastQ = a && a.qSegments[a.qSegments.length - 1];
      if (!a || a.unitId !== d.unitId || d.tStart > a.tEnd || d.qSegments[0][0] > aLastQ[1] + 2 || d.qSegments[0][0] < aLastQ[0] || d.tEnd <= a.tEnd) {
        out.push(d);
        continue;
      }
      const unit = this.units.get(d.unitId);
      const segs = a.segments.slice(0, -1), qsegs = a.qSegments.slice(0, -1);
      segs.push([aLastT[0], Math.max(aLastT[1], d.segments[0][1])]);
      qsegs.push([aLastQ[0], Math.max(aLastQ[1], d.qSegments[0][1])]);
      for (let k = 1; k < d.segments.length; k++) { segs.push(d.segments[k]); qsegs.push(d.qSegments[k]); }
      const gaps = a.commentaryGaps.concat(d.commentaryGaps.filter(g => g[0] >= aLastT[1]));
      Object.assign(a, {
        tEnd: d.tEnd, charEnd: d.charEnd, segments: segs, qSegments: qsegs, commentaryGaps: gaps,
        canonicalSegments: qsegs.map(([x, y]) => unit.vocalizedWords.slice(x, y).join(" ")),
        totalScore: Math.max(a.totalScore, d.totalScore),
        confidenceBand: a.confidenceBand === "VERIFIED" || d.confidenceBand === "VERIFIED" ? "VERIFIED" : a.confidenceBand,
        hasCitationCue: a.hasCitationCue || d.hasCitationCue
      });
    }
    return out;
  }

  /* a finding never starts or ends inside a parenthetical phrase (start at «الله عنه» of «رضي الله عنه»): the partial
     phrase is dropped from the span, with the corpus words it was matched to */
  _trimParenthetical(d, tokens) {
    const free = this._free, unit = this.units.get(d.unitId);
    if (!free || d.segments.length === 0) return d;
    const vfree = unit && this.index.aside.subarray(this.books.start[unit.idx], this.books.start[unit.idx + 1]);
    let [s0, e0] = d.segments[0], [q0, qe0] = d.qSegments[0];
    let k = 0;
    while (s0 + k < e0 - 1 && s0 + k > 0 && free[s0 + k] && free[s0 + k - 1]) k++;
    if (k > 0 && e0 - (s0 + k) >= 2) {
      let qk = 0;
      while (qk < k && vfree && q0 + qk < qe0 - 1 && vfree[q0 + qk]) qk++;
      d.segments = [[s0 + k, e0]].concat(d.segments.slice(1));
      d.qSegments = [[q0 + qk, qe0]].concat(d.qSegments.slice(1));
      d.canonicalSegments = [unit.vocalizedWords.slice(q0 + qk, qe0).join(" ")].concat(d.canonicalSegments.slice(1));
      d.tStart = s0 + k; d.charStart = tokens[d.tStart].charStart;
    }
    const L = d.segments.length - 1;
    let [s1, e1] = d.segments[L], [q1, qe1] = d.qSegments[L];
    k = 0;
    while (e1 - 1 - k > s1 + 1 && e1 - k < free.length && free[e1 - 1 - k] && free[e1 - k]) k++;
    if (k > 0) {
      let qk = 0;
      while (qk < k && vfree && qe1 - 1 - qk > q1 && vfree[qe1 - 1 - qk]) qk++;
      d.segments[L] = [s1, e1 - k];
      d.qSegments[L] = [q1, qe1 - qk];
      d.canonicalSegments[L] = unit.vocalizedWords.slice(q1, qe1 - qk).join(" ");
      d.tEnd = e1 - k; d.charEnd = tokens[d.tEnd - 1].charEnd;
    }
    return d;
  }

  /* Identical words in several ayat (review note 12: «مغفرة وأجرا عظيما» ends الأحزاب:35 and الفتح:29): a verse finding
     within refNeighbourGap words of another accepted verse finding takes that ayah, or the adjacent one, when it explains
     the same words about as well.  If neither is among its candidates (the shared words were aligned to the other ayat
     only), that ayah is aligned directly on the finding's words. */
  _preferNeighbourRef(groups, tN, ctx) {
    const P = this.P;
    const qg = groups.filter(g => g.top.type === "QURAN" && g.ev.pass).sort((a, b) => a.top.tStart - b.top.tStart);
    for (let k = 0; k < qg.length; k++) {
      const g = qg[k], t0 = g.ev.t0;
      for (const d of [-1, +1]) {
        const nb = qg[k + d];
        if (!nb || nb.members.length !== 1) continue;
        const gap = d < 0 ? t0.tStart - nb.ev.t0.tEnd : nb.ev.t0.tStart - t0.tEnd;
        if (gap < 0 || gap > P.refNeighbourGap) continue;
        const nu = nb.ev.t0.unit;
        // the same ayah continued, or the ayah that comes next in reading order
        const want = [nu, this.units.get(`${nu.surah}:${nu.ayah - d}`)].filter(Boolean);
        if (g.members.length === 1 && want.includes(t0.unit)) break;
        let r = g.members.find(m => want.includes(m.unit)) || null;
        if (!r) {
          for (const u of want) {
            let x = null;
            try {
              // up to 6 words around the finding, never back into the neighbour; the same ayah continues after (before)
              // the part of it the neighbour already matched
              const len = u.length, nq = nb.ev.t0.qSegments;
              const lo = d < 0 ? Math.max(t0.tStart - 6, nb.ev.t0.tEnd) : t0.tStart - 6;
              const hi = d > 0 ? Math.min(t0.tEnd + 5, nb.ev.t0.tStart - 1) : t0.tEnd + 5;
              const jlo = u === nu && d < 0 ? nq[nq.length - 1][1] : 0, jhi = u === nu && d > 0 ? nq[0][0] - 1 : len - 1;
              if (jhi < jlo || hi < lo) continue;
              const al = this._align(u.idx, ctx, ctx.fm, { i0: lo + 4, i1: hi - 6, j0: jlo + 6, j1: jhi - 8 });
              if (al) x = this._describe(u.idx, al, ctx, ctx.fm);
            } catch (e) { x = null; }
            if (!x) continue;
            if (wv5_common(t0, x) / t0.ntok >= 0.8 && x.S >= t0.S - this._delta(t0.S)) { r = x; break; }
          }
        }
        if (!r || r.S < t0.S - this._delta(t0.S)) continue;
        r.adj = r.S;
        g.members = [r]; g.bonus += P.continuityBonus; g.chained = true;
        const S = r.S + g.bonus + (g.cue === 2 ? P.cueBonusStrong : (g.cue ? P.cueBonus : 0));
        g.ev = Object.assign({}, g.ev, { t0: r, th: this._thr(r, g.cue), S });
        break;
      }
    }
  }

  _passesGuards(g, t, S, tokens, tN) {
    const P = this.P, unit = t.unit, cue = g.cue;
    if (unit.isOutsideCorpus) return t.matched >= 4;
    if (t.type === "QURAN") {
      if (unit.length === 1) return cue && t.matched >= 1;
      // v5: a complete 2-word ayah of rare words passes without a cue (review note 17: طه:41 «واصطنعتك لنفسي»)
      if (unit.length <= 2) return t.coverage >= 0.99 && (cue || (P.fix.short && S >= P.shortNoCue));
      const shortVerse = unit.length <= 4;
      if (shortVerse) return t.coverage >= 0.99 && (cue || t.content >= P.guard.shortContent);
      if (t.matched < P.guard.quranMatched || t.content < P.guard.quranContent) return false;
      return true;
    }
    if (t.type === "HADITH") {
      if (t.matched < P.guard.hadithMatched || t.content < P.guard.hadithContent || t.exactRun < P.guard.hadithRun) return false;
      let nasab = 0;
      for (let k = t.tStart; k < t.tEnd; k++) if (tN[k] === "بن" || tN[k] === "ابن") nasab++;
      if (nasab >= 2 && t.content < 7) return false;
      const pre = tN.slice(Math.max(0, t.tStart - 2), t.tStart).join(" ");
      if ((pre.endsWith("حدثنا") || pre.endsWith("اخبرنا") || pre === "الباب عن") && t.content < 5) return false;
      return true;
    }
    // ADHKAR (lowest priority): needs an explicit dhikr cue, or a long contiguous match, or a complete short dhikr
    if (wv5_cueQuranBlocks(tN, t)) return false;
    if (cue) return t.matched >= 4 && t.exactRun >= 3 && t.content >= 2;
    return t.content >= 3 && t.exactRun >= 5 && (t.coverage >= 0.8 || S >= P.th.ADHKAR.ver);
  }
}

function wv5_cueQuranBlocks(tN, t) {
  return QuotationMatcherJS.prototype._hasCitationCue(tN, t.tStart, "QURAN", t.tEnd);
}

export { WahyEngineV5 };
