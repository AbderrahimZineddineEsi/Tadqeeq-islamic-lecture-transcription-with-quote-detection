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
interface Forest { roots: number[]; feature: number[]; value: number[]; left: number[]; right: number[] }
interface Bars { certain: number; accept: number; check: number }
interface Stored {
  features: string[];
  models: Record<Kind, Model>;   // verses and hadiths are judged by their own model
  bars: Record<Kind, Bars>;
  second?: { features: string[]; pool: Record<Kind, number>; models: Record<Kind, Forest>; bars: Record<Kind, Bars> };
}

const logistic = (x: number) => 1 / (1 + Math.exp(-x));

export class DecisionModel {
  private stored: Stored;

  constructor(version: "v6" | "v7", features: readonly string[], secondFeatures: readonly string[]) {
    this.stored = JSON.parse(fs.readFileSync(path.join(MODEL_DIR, "..", version, "decision.json"), "utf8"));
    const { second } = this.stored;
    if (this.stored.features.join() !== features.join() || (second && second.features.join() !== secondFeatures.join())) {
      throw new Error(`engine ${version}: decision.json was trained on other features; run scripts/engine_v6/train.py again`);
    }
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
    let sum = trees.base;
    for (const tree of trees.trees) {
      let node = tree[0];
      while (node.length === 4) node = tree[x[node[0]] <= node[1] ? node[2] : node[3]];
      sum += node[0];
    }
    if (!linear) return logistic(sum);
    let line = linear.bias;
    for (let i = 0; i < x.length; i++) line += linear.weights[i] * (x[i] - linear.mean[i]) / linear.scale[i];
    return (logistic(sum) + logistic(line)) / 2;
  }

  /** Second stage: the probability that a finding is a real quote. */
  second(kind: Kind, x: readonly number[]): number {
    const { roots, feature, value, left, right } = this.stored.second!.models[kind];
    let sum = 0;
    for (let n of roots) {
      while (feature[n] >= 0) n = x[feature[n]] <= value[n] ? left[n] : right[n];
      sum += value[n];
    }
    return sum / roots.length;
  }
}
