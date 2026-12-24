/**
 * Baselines: the counts a ratchet is not allowed to exceed.
 *
 * @packageDocumentation
 */

import { readFileSync, writeFileSync } from "node:fs";
import { RULES } from "./measure.js";
import type { Counts, Rule } from "./measure.js";

/** A rule whose count differs from the baseline. */
export interface Change {
  /** The rule. */
  rule: Rule;
  /** The count in the baseline. */
  baseline: number;
  /** The current count. */
  current: number;
}

/** The comparison of current counts with a baseline. */
export interface Comparison {
  /** Rules that got worse. A ratchet fails when this is not empty. */
  regressions: Change[];
  /** Rules that got better. The baseline can be tightened. */
  improvements: Change[];
}

/**
 * Compare current counts with a baseline.
 *
 * @param baseline - The allowed counts.
 * @param current - The measured counts.
 */
export function compareToBaseline(baseline: Counts, current: Counts): Comparison {
  const comparison: Comparison = { regressions: [], improvements: [] };
  for (const rule of RULES) {
    const change = { rule, baseline: baseline[rule], current: current[rule] };
    if (change.current > change.baseline) comparison.regressions.push(change);
    else if (change.current < change.baseline) comparison.improvements.push(change);
  }
  return comparison;
}

/**
 * Read a baseline file.
 *
 * @param file - Path to a JSON file written by {@link writeBaseline}.
 * @returns The counts, or `null` when the file does not exist.
 * @throws {Error} When the file exists but is not a valid baseline.
 */
function readTextIfPresent(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function requireNonNegativeInt(record: Record<string, unknown>, rule: Rule, file: string): number {
  const value = record[rule];
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  throw new Error(`Baseline ${file} is invalid: "${rule}" must be a non-negative integer.`);
}

/** Read and validate a ratchet baseline JSON file, returning `null` if absent. */
export function readBaseline(file: string): Counts | null {
  const text = readTextIfPresent(file);
  if (text === null) return null;
  const parsed: unknown = JSON.parse(text);
  const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const counts = {} as Counts;
  for (const rule of RULES) counts[rule] = requireNonNegativeInt(record, rule, file);
  return counts;
}

/** Write counts as a baseline file. */
export function writeBaseline(file: string, counts: Counts): void {
  const ordered = Object.fromEntries(RULES.map((rule) => [rule, counts[rule]]));
  writeFileSync(file, `${JSON.stringify(ordered, null, 2)}\n`);
}
