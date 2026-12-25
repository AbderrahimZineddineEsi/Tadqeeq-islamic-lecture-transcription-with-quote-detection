// The decision model of engines v6 and v7, trained by scripts/engine_v6/train.py on labelled lectures and stored
// as plain numbers (no library): models/v6/decision.json and models/v7/decision.json. v6 has the first stage only.
//   first   judges every candidate by itself: boosted trees, for hadiths averaged with a logistic regression
//   second  judges the findings that are left once candidates for the same words are one finding: a forest that also
//           sees the findings around it.
import fs from "node:fs";
import path from "node:path";
import { MODEL_DIR } from "./v6-speech.ts";

type Kind = "QURAN" | "HADITH";
/** One tree node: [feature, threshold, left, right] or [value]. Values equal to the threshold go left. */
type Node = [number, number, number, number] | [number];
interface Model {
  trees: { base: number; trees: Node[][] };
  linear: { mean: number[]; scale: number[]; weights: number[]; bias: number } | null;   // verses: trees alone
}
/** All trees in flat lists. Node n: feature[n] < 0 = an answer, value[n]; else go left when x[feature[n]] <= value[n]. */
interface Lists { roots: number[]; feature: number[]; value: number[]; left: number[]; right: number[] }
interface Bars { certain: number; accept: number; check: number }
interface Stored {
  features: string[];
  models: Record<Kind, Model>;   // verses and hadiths are judged by their own model
  bars: Record<Kind, Bars>;
  second?: { features: string[]; pool: Record<Kind, number>; models: Record<Kind, Lists>; bars: Record<Kind, Bars> };
}

const logistic = (x: number) => 1 / (1 + Math.exp(-x));

/** Trees in typed arrays, one tree after the other: an engine asks them three million questions per 1,000 spoken words. */
class Forest {
  private readonly roots: Int32Array;
  private readonly next: Int32Array;       // node -> the node to go to when x[feature] <= value, the one behind it when not; -1 = an answer
  private readonly feature: Uint8Array;
  private readonly value: Float64Array;    // the threshold or the answer

  /** `roots`: the first node of every tree; `node`: a node as the file has it. */
  constructor(roots: number[], node: (n: number) => Node) {
    const order: number[] = [], next: number[] = [], feature: number[] = [], value: number[] = [];
    this.roots = Int32Array.from(roots, (root) => {
      const start = order.length;
      order.push(root);
      for (let k = start; k < order.length; k++) {
        const x = node(order[k]), leaf = x.length === 1;
        next.push(leaf ? -1 : order.length); feature.push(leaf ? 0 : x[0]); value.push(leaf ? x[0] : x[1]);
        if (!leaf) order.push(x[2], x[3]);
      }
      return start;
    });
    this.next = Int32Array.from(next); this.feature = Uint8Array.from(feature); this.value = Float64Array.from(value);
  }

  /** The answers of all trees, added to `sum` one by one. */
  sum(x: Float64Array, sum: number): number {
    const { roots, next, feature, value } = this;
    for (let k = 0; k < roots.length; k++) {
      let n = roots[k];
      for (let go = next[n]; go >= 0; go = next[n]) n = go + Number(!(x[feature[n]] <= value[n]));
      sum += value[n];
    }
    return sum;
  }
}

const fromTrees = (trees: Node[][]): Forest => {
  const start = [0];
  for (const t of trees) start.push(start[start.length - 1] + t.length);
  const all = trees.flatMap((t, k) => t.map((x): Node => (x.length === 1 ? x : [x[0], x[1], x[2] + start[k], x[3] + start[k]])));
  return new Forest(start.slice(0, -1), (n) => all[n]);
};
const fromLists = (l: Lists): Forest => new Forest(l.roots, (n) => (l.feature[n] < 0 ? [l.value[n]] : [l.feature[n], l.value[n], l.left[n], l.right[n]]));

export class DecisionModel {
  private stored: Stored;
  private readonly trees: Record<Kind, Forest>;
  private readonly secondTrees: Record<Kind, Forest> | null;
  private readonly x: Float64Array;        // the measurements that are judged now

  constructor(version: "v6" | "v7", features: readonly string[], secondFeatures: readonly string[]) {
    this.stored = JSON.parse(fs.readFileSync(path.join(MODEL_DIR, "..", version, "decision.json"), "utf8"));
    const { second } = this.stored;
    if (this.stored.features.join() !== features.join() || (second && second.features.join() !== secondFeatures.join())) {
      throw new Error(`engine ${version}: decision.json was trained on other features; run scripts/engine_v6/train.py again`);
    }
    const { QURAN, HADITH } = this.stored.models;
    this.trees = { QURAN: fromTrees(QURAN.trees.trees), HADITH: fromTrees(HADITH.trees.trees) };
    this.secondTrees = second ? { QURAN: fromLists(second.models.QURAN), HADITH: fromLists(second.models.HADITH) } : null;
    this.x = new Float64Array(Math.max(features.length, secondFeatures.length));
  }

  get hasSecond(): boolean { return Boolean(this.stored.second); }

  /** Above `accept` a finding is shown, above `check` it is shown as "please check". The last stage has the last word. */
  get bars(): Stored["bars"] { return this.hasSecond ? this.stored.second!.bars : this.stored.bars; }

  /** Where the first stage puts a verse that v5 finds. */
  get firstBar(): number { return this.stored.bars.QURAN.accept; }

  /** The first stage's bar: what stays below it is never judged again. */
  get pool(): Record<Kind, number> { return this.stored.second?.pool ?? { QURAN: 0.03, HADITH: 0.05 }; }

  /** First stage: the probability that a candidate is a real quote. */
  probability(kind: Kind, x: readonly number[]): number {
    const { trees, linear } = this.stored.models[kind];
    this.x.set(x);
    const sum = this.trees[kind].sum(this.x, trees.base);
    if (!linear) return logistic(sum);
    let line = linear.bias;
    for (let i = 0; i < x.length; i++) line += linear.weights[i] * (x[i] - linear.mean[i]) / linear.scale[i];
    return (logistic(sum) + logistic(line)) / 2;
  }

  /** Second stage: the probability that a finding is a real quote. */
  second(kind: Kind, x: readonly number[]): number {
    this.x.set(x);
    return this.secondTrees![kind].sum(this.x, 0) / this.stored.second!.models[kind].roots.length;
  }
}
