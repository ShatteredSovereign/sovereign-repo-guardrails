/**
 * Baselines: the counts a ratchet is not allowed to exceed.
 *
 * @packageDocumentation
 */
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
export declare function compareToBaseline(baseline: Counts, current: Counts): Comparison;
/** Read and validate a ratchet baseline JSON file, returning `null` if absent. */
export declare function readBaseline(file: string): Counts | null;
/** Write counts as a baseline file atomically via temp-file + fsync + rename. */
export declare function writeBaseline(file: string, counts: Counts): void;
