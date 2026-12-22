/**
 * Code-smell counts for a ratchet: a count that may fall but must not rise.
 *
 * @packageDocumentation
 */
import type { TypeScriptApi } from "../typescript.js";
/** The measured smells. */
export declare const RULES: readonly ["emptyCatch", "requireInFunction", "longFunction", "dangerousCall"];
/** One of {@link RULES}. */
export type Rule = (typeof RULES)[number];
/** Counts per rule. */
export type Counts = Record<Rule, number>;
/** Measurements for a set of files. */
export interface SmellReport {
    /** Sum over all files. */
    totals: Counts;
    /** Counts per file, only for files with at least one smell. */
    files: Record<string, Counts>;
}
/** Options for measuring. */
export interface MeasureOptions {
    /** A function longer than this many lines is a smell. Default: 100. */
    maxFunctionLines?: number;
    /** Count `longFunction` at all. Default: true. {@link measureProject} sets it per file from `longFunctionDirs`. */
    countLongFunctions?: boolean;
}
/**
 * Count smells in one file's text.
 *
 * - `emptyCatch`: a `catch` block with no statements. A comment inside does not make it non-empty.
 * - `requireInFunction`: a `require(...)` call inside a function body rather than at module level.
 * - `longFunction`: a function, method or arrow function longer than `maxFunctionLines`
 *   (not counted when `countLongFunctions` is false).
 * - `dangerousCall`: `eval`, `new Function`, a `child_process` launch (`exec`, `execSync`,
 *   `execFile`, `execFileSync`, `spawn`, `spawnSync`), or a page-injection sink written inside a
 *   template literal: `innerHTML =`, `insertAdjacentHTML(`, `eval(` or `new Function(`. Each
 *   occurrence counts once; a sink in a comment or an ordinary string is not seen.
 *
 * @param ts - The TypeScript compiler API.
 * @param file - File name, used to choose the parser mode.
 * @param text - The file's contents.
 * @param options - Thresholds.
 */
export declare function measureText(ts: TypeScriptApi, file: string, text: string, options?: MeasureOptions): Counts;
/** Options for {@link measureProject}. */
export interface ProjectOptions extends MeasureOptions {
    /** Directories (relative to the root) to measure; `.` is the whole root. Default: `["src"]`. */
    srcDirs?: readonly string[];
    /**
     * Directories (relative to the root) in which `longFunction` is counted; functions in other
     * measured files are not counted. Default: every measured file. Each directory must exist and
     * hold at least one measured file, so a typo cannot make the count silently zero.
     */
    longFunctionDirs?: readonly string[];
}
/**
 * Measure every TypeScript and JavaScript file under the source directories.
 *
 * @param root - The project root.
 * @param options - Source directories and thresholds.
 * @throws {Error} When TypeScript is not installed (see {@link loadTypeScript}), or a source
 *   directory is missing, outside the root or empty (see {@link resolveSourceDirs}).
 */
export declare function measureProject(root: string, options?: ProjectOptions): SmellReport;
