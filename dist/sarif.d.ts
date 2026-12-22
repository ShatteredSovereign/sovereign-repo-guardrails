/**
 * SARIF 2.1.0 output for `secrets` and `ratchet`, the format GitHub code
 * scanning and most CI dashboards read. The CLI prints it for `--format sarif`.
 *
 * Mapping:
 * - `secrets`: one rule per secret kind, one result per finding, placed on the
 *   finding's file and line. A finding holds only file, line and kind, so no
 *   matched text can reach the log; this module never reads a scanned file.
 * - `ratchet`: one rule per smell, one result per regression (a count above
 *   the baseline), placed on the baseline file. The ratchet counts smells per
 *   file but keeps no line numbers, so a result names the rule and the counts,
 *   not a line.
 *
 * File paths and command arguments come from the scanned repository. Paths
 * become percent-encoded relative URIs, and only when they stay inside the
 * root; text in messages has control, bidi and invisible characters shown as
 * markers and lone surrogates replaced.
 *
 * @packageDocumentation
 */
import path from "node:path";
import type { Change } from "./ratchet/baseline.js";
import type { Counts } from "./ratchet/measure.js";
import type { ScanResult } from "./secrets/scan.js";
/** One path implementation, so tests can exercise Windows and POSIX rules on any system. */
type PathApi = typeof path.posix;
/** Options shared by both serializers. */
export interface SarifOptions {
    /** Repository root the file paths are relative to. */
    root: string;
    /** Path rules for `root` and absolute paths; the host's by default. */
    pathApi?: PathApi;
    /**
     * Folder the emitted URIs are relative to, when it differs from the scan root: the repository
     * root in CI, when the scan root is a sub-folder of it. Must contain the scan root.
     */
    uriBase?: string;
}
/** Options for {@link secretsToSarif}. */
export interface SecretsSarifOptions extends SarifOptions {
    /** Command arguments to record in the invocation, without `--format` or `--json`. Default: none. */
    args?: readonly string[];
}
/** A ratchet run, as the CLI computed it. */
export interface RatchetSarifInput {
    /** Current totals per rule. */
    totals: Counts;
    /** Rules whose count rose above the baseline. */
    regressions: readonly Change[];
    /** Rules whose count fell below the baseline. */
    improvements: readonly Change[];
    /** Baseline file path as given on the command line or resolved; may be absolute. */
    baselineFile: string;
}
/** A SARIF 2.1.0 log. */
export interface SarifLog {
    /** The schema the log follows. */
    $schema: string;
    /** SARIF version, always `2.1.0`. */
    version: "2.1.0";
    /** Exactly one run. */
    runs: unknown[];
}
/** The SARIF version written. */
export declare const SARIF_VERSION = "2.1.0";
/**
 * Untrusted text made safe to show: hidden characters as markers, cut to a limit, no lone surrogates.
 *
 * @param text - Text from the scanned repository.
 * @param max - Longest text kept, in UTF-16 units.
 */
export declare function cleanText(text: string, max?: number): string;
/**
 * `file` as a percent-encoded URI relative to `root`, or undefined when it is not
 * strictly inside the root. A path with a `..` segment, or an absolute path outside
 * the root, comes back undefined rather than as a traversal. Finding paths use `/`
 * on every system.
 *
 * @param file - A path from a finding or the command line.
 * @param root - The repository root.
 * @param p - Path rules for absolute paths; the host's by default.
 */
export declare function relativeUri(file: string, root: string, p?: PathApi): string | undefined;
/**
 * A `secrets` scan as a SARIF 2.1.0 log.
 *
 * @param result - The scan result. Its findings hold no matched text.
 * @param options - Root, and the arguments to record.
 */
export declare function secretsToSarif(result: ScanResult, options: SecretsSarifOptions): SarifLog;
/**
 * A `ratchet` run as a SARIF 2.1.0 log: one warning per regression, located on the baseline file.
 *
 * @param input - Totals and the comparison with the baseline.
 * @param options - Root.
 */
export declare function ratchetToSarif(input: RatchetSarifInput, options: SarifOptions): SarifLog;
/**
 * A log as JSON text, with a trailing newline.
 *
 * @param sarif - The log.
 */
export declare function formatSarif(sarif: SarifLog): string;
export {};
