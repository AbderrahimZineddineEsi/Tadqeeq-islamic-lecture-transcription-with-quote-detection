// The building blocks of the engines' indexes: words as numbers, and sorting numbers by a small key. Typed arrays only.

/** A record of typed arrays: what an index is made of, so it can be saved, loaded and shared between threads. */
export type Arrays = Record<string, Uint8Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array>;

/** Gives every different word a number, from 0 up. Typed arrays only: 130,000 words take 3 MB (a Map takes 15). */
export class WordTable {
  size = 0;
  private codes: Uint16Array;          // the letters of all words, one after the other
  private start: Uint32Array;          // word -> its first letter; one more at the end
  private slots: Int32Array;           // hash -> word + 1
  private strings: string[] = [];      // made when asked for

  /** An empty table, or the one saved in `arrays` under `name`. */
  constructor(arrays?: Arrays, name = "") {
    this.codes = (arrays?.[`${name}.codes`] as Uint16Array) ?? new Uint16Array(4096);
    this.start = (arrays?.[`${name}.start`] as Uint32Array) ?? new Uint32Array(1024);
    this.slots = (arrays?.[`${name}.slots`] as Int32Array) ?? new Int32Array(1024);
    this.size = arrays ? this.start.length - 1 : 0;
  }

  /** The arrays without the room left for more words. */
  arrays(name: string): Arrays {
    return {
      [`${name}.codes`]: this.codes.slice(0, this.start[this.size]), [`${name}.start`]: this.start.slice(0, this.size + 1),
      [`${name}.slots`]: this.slots,
    };
  }

  /** The number of a word, or -1. */
  find(w: string): number {
    const { codes, start, slots } = this, n = w.length, mask = slots.length - 1;
    let h = 0;
    for (let i = 0; i < n; i++) h = Math.imul(h ^ w.charCodeAt(i), 0x01000193);
    look: for (let s = (h ^ (h >>> 15)) & mask; ; s = (s + 1) & mask) {
      const id = slots[s] - 1;
      if (id < 0) return -1;
      const a = start[id];
      if (start[id + 1] - a !== n) continue;
      for (let i = 0; i < n; i++) if (codes[a + i] !== w.charCodeAt(i)) continue look;
      return id;
    }
  }

  at(id: number): string {
    return (this.strings[id] ??= String.fromCharCode(...this.codes.subarray(this.start[id], this.start[id + 1])));
  }

  length(id: number): number {
    return this.start[id + 1] - this.start[id];
  }

  add(w: string): number {
    const buffer = new Uint16Array(w.length);
    for (let i = 0; i < w.length; i++) buffer[i] = w.charCodeAt(i);
    return this.addCodes(buffer, w.length);
  }

  /** The number of the word in the first n places of `buffer`, a new one if it is new. */
  addCodes(buffer: Uint16Array, n: number): number {
    let { codes, start, slots } = this;
    let h = 0;
    for (let i = 0; i < n; i++) h = Math.imul(h ^ buffer[i], 0x01000193);
    h ^= h >>> 15;
    let mask = slots.length - 1, s = h & mask;
    look: for (; slots[s]; s = (s + 1) & mask) {
      const id = slots[s] - 1, a = start[id];
      if (start[id + 1] - a !== n) continue;
      for (let i = 0; i < n; i++) if (codes[a + i] !== buffer[i]) continue look;
      return id;
    }
    const id = this.size++, a = start[id];
    if (id + 2 > start.length) { start = new Uint32Array(2 * start.length); start.set(this.start); this.start = start; }
    if (a + n > codes.length) { codes = new Uint16Array(2 * codes.length + n); codes.set(this.codes); this.codes = codes; }
    codes.set(buffer.subarray(0, n), a);
    start[id + 1] = a + n;
    slots[s] = id + 1;
    if (2 * this.size > slots.length) this.grow();
    return id;
  }

  private grow(): void {
    const slots = new Int32Array(2 * this.slots.length), mask = slots.length - 1;
    for (let id = 0; id < this.size; id++) {
      let h = 0;
      for (let i = this.start[id]; i < this.start[id + 1]; i++) h = Math.imul(h ^ this.codes[i], 0x01000193);
      let s = (h ^ (h >>> 15)) & mask;
      while (slots[s]) s = (s + 1) & mask;
      slots[s] = id + 1;
    }
    this.slots = slots;
  }
}

export function hashOf(w: string, seed = 0): number {
  let h = seed;
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 0x01000193);
  return h ^ (h >>> 15);
}

/** `items` in the order of their keys (0 to n - 1); items with the same key keep their order. */
export function sortedBy(items: Int32Array, key: (item: number) => number, n: number): Int32Array {
  const next = new Int32Array(n + 1), out = new Int32Array(items.length);
  for (let i = 0; i < items.length; i++) next[key(items[i]) + 1]++;
  for (let k = 0; k < n; k++) next[k + 1] += next[k];
  for (let i = 0; i < items.length; i++) out[next[key(items[i])]++] = items[i];
  return out;
}

/** The text at every 32nd place, when text u begins at start[u]: from there it is a step or two to the text of any place. */
export function textsAt(start: Int32Array): Int32Array {
  const count = start.length - 1, blocks = new Int32Array((start[count] >> 5) + 1);
  for (let k = 0, u = 0; k < blocks.length; k++) { while (u + 1 < count && start[u + 1] <= k << 5) u++; blocks[k] = u; }
  return blocks;
}
