// The Quran and the hadith books as numbers. Every word has a number and every text is a stretch of one long array,
// so the engines compare numbers instead of strings. Engines v5 and v6 (normal and loose) share one copy.
//
// The texts themselves (vocalised words, whole hadiths) are not copied: a Unit reads them from the raw books when
// they are asked for, which is only for the few texts that are shown.
import { SURAH_NAMES_AR } from "./shared.js";
import { WORD_TOKEN_RE, expandHonorificLigatures, normalizeArabic, stripIsnad, tokenizeText } from "./v3.js";
import { WordTable, textsAt, type Arrays } from "./numbers.ts";
import type { Ayah, CustomQuote, Dhikr, Hadith } from "./types.ts";

export const QURAN = 0, HADITH = 1, ADHKAR = 2;
const TYPE_NAMES = ["QURAN", "HADITH", "ADHKAR"] as const;
const FROM_AYAT = 0, FROM_HADITHS = 1, FROM_ADHKAR = 2, FROM_OUTSIDE = 3;

/** The books as the caller has them. */
export interface RawBooks { ayat: Ayah[]; hadiths: Hadith[]; adhkar: Dhikr[]; outside: CustomQuote[] }

/** One text of the books: an ayah, a hadith, a dhikr or a custom quote. The words are made when they are asked for. */
export class Unit {
  readonly idx: number;
  readonly typeCode: number;                 // QURAN, HADITH or ADHKAR
  readonly sourceType: "QURAN" | "HADITH" | "ADHKAR";
  readonly unitId: string;
  readonly surah: number;
  readonly ayah: number;
  readonly displayRef: string;
  readonly bookKey?: string;
  readonly category?: string;
  readonly dhikrRef?: string;
  readonly isOutsideCorpus?: boolean;
  private readonly books: Books;

  constructor(books: Books, idx: number) {
    const raw: any = books.raw(idx), from = books.origin(idx), type = books.type[idx];
    this.books = books; this.idx = idx; this.typeCode = type; this.sourceType = TYPE_NAMES[type];
    this.surah = type === QURAN ? raw.s : 0; this.ayah = type === QURAN ? raw.a : 0;
    this.unitId = idOf(books, idx);
    this.displayRef = type === QURAN ? `${(SURAH_NAMES_AR as any)[raw.s] || `سورة ${raw.s}`}: ${raw.a}` : type === ADHKAR ? "ذكر" : raw.ref;
    if (type === HADITH) this.bookKey = (from === FROM_OUTSIDE ? { book: "Outside", ...raw } : raw).book || String(raw.id).split(":")[0] || "Builtin";
    if (from === FROM_OUTSIDE) this.isOutsideCorpus = true;
    if (type === ADHKAR) { this.bookKey = "Adhkar"; this.category = raw.category || ""; this.dhikrRef = raw.ref || ""; }
  }

  /** How many words the text has. */
  get length(): number { return this.books.start[this.idx + 1] - this.books.start[this.idx]; }
  get normWords(): string[] { return this.books.normWords(this.idx); }
  get vocalizedWords(): string[] { return this.books.vocalizedWords(this.idx); }
  get fullText(): string { return this.books.raw(this.idx).t; }
}

const KEPT = 2000;   // texts whose words stay in memory: a lecture asks for the same ones again and again

export class Books {
  readonly vocabulary: WordTable;
  readonly W: Int32Array;               // the words of all texts, one after the other
  readonly start: Int32Array;           // text -> its first word in W; one more at the end
  readonly type: Uint8Array;            // text -> QURAN, HADITH or ADHKAR
  readonly count: number;
  private from: Uint8Array;             // text -> the list of the raw books it is from
  private entry: Int32Array;            // text -> its place in that list
  private lists: RawBooks;
  private readonly blocks: Int32Array;  // see textsAt()
  private units: Unit[] = [];
  private norm = new Map<number, string[]>();
  private vocalized = new Map<number, string[]>();
  private made = new Map<string, unknown>();

  constructor(lists: RawBooks, arrays?: Arrays) {
    this.lists = lists;
    const a: any = arrays ?? read(lists);
    this.vocabulary = new WordTable(a, "word"); this.W = a.W; this.start = a.start; this.type = a.type; this.from = a.from; this.entry = a.entry;
    this.count = this.type.length;
    this.blocks = textsAt(this.start);
  }

  arrays(): Arrays {
    return { ...this.vocabulary.arrays("word"), W: this.W, start: this.start, type: this.type, from: this.from, entry: this.entry };
  }

  /** An index over these books, made once and shared by every engine that asks for it with the same settings. */
  index<T>(name: string, make: () => T): T {
    if (!this.made.has(name)) this.made.set(name, make());
    return this.made.get(name) as T;
  }

  unit(i: number): Unit { return (this.units[i] ??= new Unit(this, i)); }
  origin(i: number): number { return this.from[i]; }
  raw(i: number): any {
    const { ayat, hadiths, adhkar, outside } = this.lists;
    return [ayat, hadiths, adhkar, outside][this.from[i]][this.entry[i]];
  }

  /** The text that holds place p of W. */
  textAt(p: number): number {
    let u = this.blocks[p >> 5];
    while (this.start[u + 1] <= p) u++;
    return u;
  }

  /** The texts by id, used like a Map (the last one, if the books use an id twice). */
  get byId(): UnitsById { return this.index("ids", () => new UnitsById(this)); }

  normWords(i: number): string[] {
    return kept(this.norm, i, () => Array.from(this.W.subarray(this.start[i], this.start[i + 1]), (id) => this.vocabulary.at(id)));
  }
  vocalizedWords(i: number): string[] {
    return kept(this.vocalized, i, () => spoken(this.from[i], this.raw(i)).map((t) => t.raw));
  }
}

function kept<T>(store: Map<number, T>, i: number, make: () => T): T {
  let x = store.get(i);
  if (x === undefined) {
    if (store.size >= KEPT) store.delete(store.keys().next().value!);
    store.set(i, (x = make()));
  }
  return x;
}

export class UnitsById {
  private readonly ids = new WordTable();
  private readonly text: number[] = [];
  private readonly books: Books;

  constructor(books: Books) {
    this.books = books;
    for (let i = 0; i < books.count; i++) this.text[this.ids.add(idOf(books, i))] = i;
  }
  get size(): number { return this.ids.size; }
  indexOf(id: string): number { const k = typeof id === "string" ? this.ids.find(id) : -1; return k < 0 ? -1 : this.text[k]; }
  has(id: string): boolean { return this.indexOf(id) >= 0; }
  get(id: string): Unit | undefined { const i = this.indexOf(id); return i < 0 ? undefined : this.books.unit(i); }
  *keys(): Generator<string> { for (let k = 0; k < this.ids.size; k++) yield this.ids.at(k); }
  *values(): Generator<Unit> { for (const i of this.text) yield this.books.unit(i); }
}

function idOf(books: Books, i: number): string {
  const raw = books.raw(i);
  return books.type[i] === QURAN ? `${raw.s}:${raw.a}` : raw.id;
}

// ---------------------------------------------------------------- which words of a raw text count

interface Token { raw: string; norm: string }

/** The words of a raw text that the engine compares: a verse without the basmala some editions put before it, a
 *  hadith without its chain of narrators. */
function spoken(from: number, raw: any): Token[] {
  const tokens: Token[] = tokenizeText(textOf(from, raw));
  return from === FROM_AYAT && raw.a === 1 && raw.s !== 1 && raw.s !== 9 && tokens.length > 4
    && ["بسم", "الله", "الرحمن", "الرحيم"].every((w, k) => tokens[k].norm === w) ? tokens.slice(4) : tokens;
}

function textOf(from: number, raw: any): string {
  if (from === FROM_AYAT || from === FROM_ADHKAR) return raw.t;
  // a corpus that ships its own isnad/matn split (Open Hadith Data) is used as-is; otherwise guess the cut
  if (raw.matn) return expandHonorificLigatures(raw.matn);
  return from === FROM_OUTSIDE ? extractMatn(raw.t || "") : raw.book === "Builtin" ? raw.t : extractMatn(raw.body || raw.t);   // body: t without the compiler's notes
}

const TAKHRIJ_TAILS = [
  ["قال", "ابو", "عيسي"], ["قال", "الترمذي"], ["وفي", "الباب", "عن"], ["وهذا", "حديث", "حسن"],
  ["وهذا", "اسناد", "صحيح"], ["متفق", "عليه"], ["رواه", "السبعه"], ["اخرجه", "البخاري"],
  ["قال", "ابو", "داود"], ["قال", "الشيخ", "الالباني"], ["قال", "ابو", "عبد", "الرحمن"],
];

/** Matn extraction: prefer the Prophetic quote marks used by the hadith-api editions; fall back to stripIsnad(). */
function extractMatn(rawText: string): string {
  const text = expandHonorificLigatures(rawText || "");
  const q = text.search(/["“«]/);
  let matn: string | null = null;
  if (q > 0) {
    const pre = text.slice(0, q).match(WORD_TOKEN_RE) || [];
    if (pre.length >= 3) {
      const after = text.slice(q + 1).replace(/["“”«»]/g, " ").replace(/\s+/g, " ").trim();
      if ((after.match(WORD_TOKEN_RE) || []).length >= 3) matn = after;
    }
  }
  if (matn === null) matn = stripIsnad(text) as string;
  const toks: any[] = tokenizeText(matn), norms = toks.map((t) => t.norm);
  for (let i = 4; i < norms.length - 1; i++) {
    for (const tail of TAKHRIJ_TAILS) if (tail.every((w, k) => norms[i + k] === w)) return matn.slice(0, toks[i - 1].charEnd);
  }
  return matn;
}

// ---------------------------------------------------------------- reading the books into numbers

/** Letter -> 0: not part of a word, 1: a sign that is dropped, else the letter it is written as (normalizeArabic). */
const LETTER = new Uint16Array(65536);
for (let c = 0; c < 65536; c++) {
  const s = String.fromCharCode(c);
  WORD_TOKEN_RE.lastIndex = 0;
  if (WORD_TOKEN_RE.test(s)) LETTER[c] = (normalizeArabic(s) as string).charCodeAt(0) || 1;
}
WORD_TOKEN_RE.lastIndex = 0;
const HAMZA = "ء".charCodeAt(0), ALEF = "ا".charCodeAt(0), YA = "ي".charCodeAt(0);

/** The words of all texts as numbers. A hadith is read letter by letter: the same words as tokenizeText() gives, 10
 *  times faster because no strings are made. Texts of fewer than two words are left out (the Quran has some, they stay). */
function read(lists: RawBooks): Arrays {
  const table = new WordTable(), word = new Uint16Array(4096);
  let W = new Int32Array(1 << 16), p = 0;
  const start = [0], type: number[] = [], from: number[] = [], entry: number[] = [];
  const push = (id: number) => {
    if (p === W.length) { const more = new Int32Array(2 * p); more.set(W); W = more; }
    W[p++] = id;
  };
  const end = (list: number, k: number, code: number) => { start.push(p); type.push(code); from.push(list); entry.push(k); };
  const text = (list: number, k: number, raw: any, code: number) => {
    const s = textOf(list, raw);
    if (!hasTwoWords(s)) return;
    for (let i = 0, n = 0; i <= s.length; i++) {
      const c = i < s.length ? LETTER[s.charCodeAt(i)] : 0;
      if (c > 1) {
        if (c === ALEF && n && word[n - 1] === HAMZA) word[n - 1] = ALEF; else word[n++] = c;   // «ءا» is written «ا»
      } else if (c === 0 && n) {
        const call = n <= 8 && ((word[0] === YA && word[1] === ALEF && word[2] === ALEF) || (word[1] === YA && word[2] === ALEF && word[3] === ALEF));
        push(call ? table.add(String.fromCharCode(...word.subarray(0, n)).replace(/^([وف]?)ياا(يها|يتها)$/, "$1يا$2")) : table.addCodes(word, n));
        n = 0;
      }
    }
    end(list, k, code);
  };
  lists.ayat.forEach((x, k) => { for (const t of spoken(FROM_AYAT, x)) push(table.add(t.norm)); end(FROM_AYAT, k, QURAN); });
  lists.hadiths.forEach((x, k) => text(FROM_HADITHS, k, x, HADITH));
  lists.adhkar.forEach((x, k) => text(FROM_ADHKAR, k, x, ADHKAR));
  lists.outside.forEach((x, k) => text(FROM_OUTSIDE, k, x, HADITH));
  return {
    ...table.arrays("word"), W: W.slice(0, p), start: Int32Array.from(start), type: Uint8Array.from(type), from: Uint8Array.from(from),
    entry: Int32Array.from(entry),
  };
}

function hasTwoWords(s: string): boolean {
  let words = 0, inside = false;
  for (let i = 0; i < s.length; i++) {
    const c = LETTER[s.charCodeAt(i)];
    if (c === 0) inside = false;
    else if (c > 1 && !inside) { inside = true; if (++words === 2) return true; }
  }
  return false;
}
