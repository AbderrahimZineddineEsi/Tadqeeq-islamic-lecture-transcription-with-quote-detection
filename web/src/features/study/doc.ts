// The study page's data (server/wahy/features/study/document.py) and the small rules for reading it. Pure functions, so
// the page, its tests and the copy button all say the same thing.

export type Word = [text: string, start: number, punctuation: string];
export type SpanKind = "matn" | "bold" | "quote" | "unmatched" | "half";
export type Span = { kind: SpanKind; i: number; j: number; ref?: string; as?: "ayah" | "hadith"; confirmed?: boolean };
export type BlockType = "heading" | "matn" | "para" | "lead" | "item" | "question" | "answer" | "poem";
export type Difference = { heard: string; book: string; kind: "changed" | "added" | "missing"; i: number; j: number };
export type Printed = { lines: string[][]; differs: { book: string; heard: string }[]; coverage: number };
export type Block = {
  id: string; type: BlockType; i: number; j: number; spans: Span[];
  title?: string; level?: number; kind?: string; basis?: "spoken" | "machine" | "owner"; intro?: number; last?: boolean; verse?: boolean; printed?: Printed;
};
export type Grading = { grade: string; raw: string; by: string; work: string; number: string; source: string };
export type Quote = {
  id: string; i: number; j: number; type: "quran" | "hadith" | "dhikr"; unit: string; ref: string; places: string[]; verified: boolean;
  said: string; book: string; as_book: boolean; differs: Difference[]; full: string; matn: [number, number] | null; sahihayn: boolean; gradings: Grading[]; weak: boolean;
};
export type DoubtKind = "skipped" | "ruling" | "reader" | "two" | "unclear";
export type Doubt = { i: number; kind: DoubtKind; others: string[]; why: string; t: number; state: "open" | "done" };
export type Fix = { i: number; j: number; text: string; old: string; at: string };
export type Doc = {
  info: { title?: string; sheikh?: string; duration?: number; made_at?: string; quotes_stale?: boolean; models?: { witness?: string | null } };
  words: Word[]; blocks: Block[]; toc: { id: string; title: string; level: number; kind: string; t: number }[];
  quotes: Record<string, Quote>; maybe: { i: number; j: number; type: string; ref: string; said: string; book: string }[];
  doubts: Doubt[]; fixes: Fix[]; quiet: number[];
  refused?: { i: number; j: number; ref: string }[]; // quotes the reader took back; pages made before have none
  counts: { words: number; quran: number; hadith: number; differs: number; weak: number; unmatched: number; doubts: number; fixes: number };
};

export type Run = { i: number; j: number; span: Span | null };

/** A block cut at its spans; together the runs hold every word of the block once. */
export function runsOf(block: Block): Run[] {
  const runs: Run[] = [];
  let at = block.i;
  for (const span of block.spans) {
    if (span.kind === "half") continue;
    if (span.i > at) runs.push({ i: at, j: span.i, span: null });
    runs.push({ i: span.i, j: span.j, span });
    at = span.j;
  }
  if (at < block.j) runs.push({ i: at, j: block.j, span: null });
  return runs;
}

export type Shown = { k: number; text: string; mark: string; fix?: Fix; quiet: boolean };

/** What is shown for each heard word: the owner's correction in place of the words it replaces. */
export function shownWords(doc: Pick<Doc, "words" | "fixes" | "quiet">): (Shown | null)[] {
  const quiet = new Set(doc.quiet);
  const out: (Shown | null)[] = doc.words.map(([text, , mark], k) => ({ k, text, mark, quiet: quiet.has(k) }));
  for (const fix of doc.fixes) {
    out[fix.i] = { k: fix.i, text: fix.text, mark: doc.words[fix.j - 1]?.[2] ?? "", fix, quiet: false };
    for (let k = fix.i + 1; k < fix.j; k++) out[k] = null;
  }
  return out;
}

export function textOf(shown: (Shown | null)[], i: number, j: number): string {
  return shown
    .slice(i, j)
    .filter((w): w is Shown => w !== null && !w.quiet)
    .map((w) => w.text + w.mark)
    .join(" ");
}

/** The heard word being said at `seconds`: the last one that has started. */
export function wordAt(words: Word[], seconds: number): number {
  let low = 0;
  let high = words.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((words[middle]?.[1] ?? 0) <= seconds) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

export const ayahRef = (ref: string) => ref.replace(/^\[|\]$/g, "");

/** A passage with where it comes from, ready to paste into notes. */
export function citation(doc: Doc, shown: (Shown | null)[], i: number, j: number): string {
  const source = [doc.info.sheikh, doc.info.title, clock(doc.words[i]?.[1] ?? 0)].filter(Boolean).join("، ");
  return `${textOf(shown, i, j)}\n(${source}. تفريغ آلي)`;
}
