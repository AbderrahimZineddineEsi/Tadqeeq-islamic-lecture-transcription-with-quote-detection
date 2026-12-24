// The decision model of engine v6: boosted trees and a logistic regression, averaged. Trained by
// scripts/engine_v6/train.py on labelled lectures, stored as plain numbers and evaluated here (no library).
import fs from "node:fs";
import path from "node:path";
import { MODEL_DIR } from "./v6-speech.ts";

/** One tree node: [feature, threshold, left, right] or [value]. Values equal to the threshold go left. */
type Node = [number, number, number, number] | [number];
interface Model {
  trees: { base: number; trees: Node[][] };
  linear: { mean: number[]; scale: number[]; weights: number[]; bias: number } | null;   // verses: trees alone
}
interface Stored {
  features: string[];
  models: Record<"QURAN" | "HADITH", Model>;   // verses and hadiths are judged by their own model
  bars: Record<"QURAN" | "HADITH", { certain: number; accept: number; check: number }>;
}

const logistic = (x: number) => 1 / (1 + Math.exp(-x));

export class DecisionModel {
  readonly bars: Stored["bars"];
  private stored: Stored;

  constructor(features: readonly string[], file = path.join(MODEL_DIR, "decision.json")) {
    this.stored = JSON.parse(fs.readFileSync(file, "utf8"));
    this.bars = this.stored.bars;
    if (this.stored.features.join() !== features.join()) {
      throw new Error("engine v6: decision.json was trained on other features; run scripts/engine_v6/train.py again");
    }
  }

  /** The probability that a candidate is a real quote. */
  probability(kind: "QURAN" | "HADITH", x: readonly number[]): number {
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
}
