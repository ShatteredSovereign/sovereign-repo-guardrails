/**
 * Baselines: the counts a ratchet is not allowed to exceed.
 *
 * @packageDocumentation
 */
import { readFileSync, writeFileSync } from "node:fs";
import { RULES } from "./measure.js";
/**
 * Compare current counts with a baseline.
 *
 * @param baseline - The allowed counts.
 * @param current - The measured counts.
 */
export function compareToBaseline(baseline, current) {
    const comparison = { regressions: [], improvements: [] };
    for (const rule of RULES) {
        const change = { rule, baseline: baseline[rule], current: current[rule] };
        if (change.current > change.baseline)
            comparison.regressions.push(change);
        else if (change.current < change.baseline)
            comparison.improvements.push(change);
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
function readTextIfPresent(file) {
    try {
        return readFileSync(file, "utf8");
    }
    catch (error) {
        if (error.code === "ENOENT")
            return null;
        throw error;
    }
}
function requireNonNegativeInt(record, rule, file) {
    const value = record[rule];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0)
        return value;
    throw new Error(`Baseline ${file} is invalid: "${rule}" must be a non-negative integer.`);
}
/** Read and validate a ratchet baseline JSON file, returning `null` if absent. */
export function readBaseline(file) {
    const text = readTextIfPresent(file);
    if (text === null)
        return null;
    const parsed = JSON.parse(text);
    const record = typeof parsed === "object" && parsed !== null ? parsed : {};
    const counts = {};
    for (const rule of RULES)
        counts[rule] = requireNonNegativeInt(record, rule, file);
    return counts;
}
/** Write counts as a baseline file. */
export function writeBaseline(file, counts) {
    const ordered = Object.fromEntries(RULES.map((rule) => [rule, counts[rule]]));
    writeFileSync(file, `${JSON.stringify(ordered, null, 2)}\n`);
}
