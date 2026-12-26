// The decision model of engines v6 and v7, trained by scripts/engine_v6/train.py on labelled lectures and stored
// as plain numbers (no library): models/v6/decision.json and models/v7/decision.json. It judges every candidate by itself:
// boosted trees, for hadiths averaged with a logistic regression.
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
interface Bars { certain: number; accept: number; check: number }
interface Stored {
  features: string[];
  models: Record<Kind, Model>;   // verses and hadiths are judged by their own model
  bars: Record<Kind, Bars>;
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

export class DecisionModel {
  private stored: Stored;
  private readonly trees: Record<Kind, Forest>;
  private readonly x: Float64Array;        // the measurements that are judged now

  constructor(version: "v6" | "v7", features: readonly string[]) {
    this.stored = JSON.parse(fs.readFileSync(path.join(MODEL_DIR, "..", version, "decision.json"), "utf8"));
    if (this.stored.features.join() !== features.join()) {
      throw new Error(`engine ${version}: decision.json was trained on other features; run scripts/engine_v6/train.py again`);
    }
    const { QURAN, HADITH } = this.stored.models;
    this.trees = { QURAN: fromTrees(QURAN.trees.trees), HADITH: fromTrees(HADITH.trees.trees) };
    this.x = new Float64Array(features.length);
  }

  /** Above `accept` a finding is shown, above `check` it is shown as "please check". */
  get bars(): Stored["bars"] { return this.stored.bars; }

  /** The probability that a candidate is a real quote. */
  probability(kind: Kind, x: readonly number[]): number {
    const { trees, linear } = this.stored.models[kind];
    this.x.set(x);
    const sum = this.trees[kind].sum(this.x, trees.base);
    if (!linear) return logistic(sum);
    let line = linear.bias;
    for (let i = 0; i < x.length; i++) line += linear.weights[i] * (x[i] - linear.mean[i]) / linear.scale[i];
    return (logistic(sum) + logistic(line)) / 2;
  }
}
