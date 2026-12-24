// Word helpers of engine v6: honorifics that never count as evidence, sound keys, and a letter distance that knows
// which letters a speech recogniser confuses. All functions take words already normalised by tokenizeText (v3.js).

const HONORIFICS = [
  "صلي الله عليه وعلي اله وسلم", "صلي الله عليه واله وسلم", "صلي الله عليه وسلم", "عليه الصلاه والسلام",
  "صلوات الله وسلامه عليه", "عليه السلام", "عليهم السلام", "رضي الله تعالي عنه", "رضي الله تعالي عنهما",
  "رضي الله تعالي عنها", "رضي الله عنهما", "رضي الله عنهم", "رضي الله عنها", "رضي الله عنه", "رحمه الله تعالي",
  "رحمه الله", "عز وجل", "جل وعلا", "سبحانه وتعالي", "تبارك وتعالي",
].map((s) => s.split(" "));
const BY_FIRST = new Map<string, string[][]>();
for (const h of HONORIFICS) BY_FIRST.set(h[0], [...(BY_FIRST.get(h[0]) ?? []), h]);

/** Indices of the words that stay once honorifics are taken out. */
export function withoutHonorifics(words: readonly string[]): number[] {
  const keep: number[] = [];
  for (let i = 0; i < words.length;) {
    let skip = 0;
    for (const h of BY_FIRST.get(words[i]) ?? []) {
      if (h.every((w, k) => words[i + k] === w)) { skip = h.length; break; }   // longest forms come first
    }
    if (skip) i += skip; else keep.push(i++);
  }
  return keep;
}

/** Letters that sound alike to a recogniser share one letter. */
const SOUND: Record<string, string> = { ص: "س", ث: "س", ظ: "ض", ذ: "د", ط: "ت", ق: "ك", ح: "ه", ة: "ه" };
export const sound = (c: string): string => SOUND[c] ?? c;
const soundCode = new Uint16Array(65536);
for (let i = 0; i < 65536; i++) soundCode[i] = i;
for (const [c, s] of Object.entries(SOUND)) soundCode[c.charCodeAt(0)] = s.charCodeAt(0);
const row = new Float32Array(64);

/** The consonants of a word without its prefixes, long vowels and pronoun ending: «وبالصلاه» and «الصلاة» meet. */
export function soundKey(word: string): string {
  let s = word;
  if (s.length > 4 && (s[0] === "و" || s[0] === "ف")) s = s.slice(1);
  if (s.length > 4 && /^[بكل]ال/.test(s)) s = s.slice(1);
  if (s.length > 4 && (s.startsWith("لل") || s.startsWith("ال"))) s = s.slice(2);
  let key = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && "اويء".includes(s[i])) continue;
    const c = sound(s[i]);
    if (key[key.length - 1] !== c) key += c;
  }
  if (key.length > 3) key = key.replace(/(هما|هم|كم|ها|نا|ن|ه|ت|ك)$/, "");
  return key || s;
}

/** Letter distance, half price for letters that sound alike; more than `max` is returned as max + 1. */
export function letterDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max || b.length >= row.length) return max + 1;
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const x = a.charCodeAt(i - 1), heard = soundCode[x];
    let diagonal = row[0], best = (row[0] = i);
    for (let j = 1; j <= b.length; j++) {
      const above = row[j], y = b.charCodeAt(j - 1);
      const swap = x === y ? 0 : heard === soundCode[y] ? 0.5 : 1;
      const v = Math.min(diagonal + swap, above + 1, row[j - 1] + 1);
      row[j] = v;
      diagonal = above;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
  }
  return row[b.length];
}
