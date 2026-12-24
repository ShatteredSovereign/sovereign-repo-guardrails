/**
 * Secret scanning: finds text shaped like credentials in a repository's files.
 *
 * A finding names the file, line and kind. It never contains the matched text,
 * so scan output is safe to paste into logs and issues.
 *
 * @packageDocumentation
 */
import type { SecretKind } from "./patterns.js";
import type { SkipReason } from "./read.js";
/** A line that looks like it contains a secret. */
export interface SecretFinding {
    /** Path relative to the scan root, with forward slashes. */
    file: string;
    /** 1-based line number. */
    line: number;
    /** What the line looks like. */
    kind: SecretKind;
}
/** Options for {@link scanSecrets}. */
export interface ScanOptions {
    /** Scan every file under the root instead of tracked and untracked non-ignored files. */
    all?: boolean;
    /**
     * Scan what is staged for the next commit (the index, not the working tree), for use in a
     * pre-commit hook. Needs a git work tree and cannot be combined with `all`.
     */
    staged?: boolean;
    /** Skip files larger than this many bytes. Default: 5,000,000. */
    maxFileBytes?: number;
}
/** Skip reasons that leave a secret scan incomplete and fail closed. */
export type IncompleteSkipReason = "unreadable" | "too-large";
/** A candidate file that could not be scanned, leaving the secret scan incomplete. */
export interface IncompleteFile {
    /** Path relative to the scan root, with forward slashes. */
    file: string;
    /** Why the file could not be scanned. */
    reason: IncompleteSkipReason;
}
/** Aggregated findings and file-skip accounting returned by {@link scanSecrets}. */
export interface ScanResult {
    /** Findings, in file and line order. */
    findings: SecretFinding[];
    /** Number of files whose text was scanned. */
    filesScanned: number;
    /** Number of files skipped, for any reason in `skippedByReason`. */
    filesSkipped: number;
    /** How many files were skipped for each reason; the counts add up to `filesSkipped`. */
    skippedByReason: Record<SkipReason, number>;
    /** Candidate files skipped as `unreadable` or `too-large`. */
    incompleteFiles?: readonly IncompleteFile[];
    /** True when every scannable candidate file was checked (no `unreadable` or `too-large` skips). */
    complete?: boolean;
}
/** True when any candidate file was skipped as `unreadable` or `too-large`. */
export declare function isScanIncomplete(result: ScanResult): boolean;
/** A line carrying this marker is never reported. Use it for test fixtures and documentation. */
export declare const ALLOW_MARKER = "guardrails:allow";
/**
 * True when the line at `index` is waived by an inline marker or a reasoned waiver on the line above.
 *
 * @param lines - The file's lines.
 * @param index - 0-based index of the line to check.
 */
export declare function isWaived(lines: readonly string[], index: number): boolean;
/**
 * Scan one file's text. Pure: no file access.
 *
 * A line is skipped when it is waived (see `waivers.ts`: `guardrails:allow`, or
 * `secret-scan: allow <reason>` on the line or in a comment line above it). A private key
 * is reported on its header line, and only when key material follows it (see `privateKey.ts`).
 *
 * @param file - The file's path, used for dotenv detection and in findings.
 * @param text - The file's contents.
 * @returns One finding per kind per line, in line order.
 */
export declare function scanText(file: string, text: string): SecretFinding[];
/**
 * Scan a repository for secrets.
 *
 * By default, files tracked by git and untracked files that are not gitignored are
 * scanned. Outside a git repository, or with `all`, every file under `root` is
 * scanned, except `node_modules`, `.git` and build output. With `staged`, the files staged in the
 * index are scanned as they will be committed. Symbolic links are never followed, in
 * any mode; each is counted as skipped (see `read.ts`).
 *
 * @param root - The repository root.
 * @param options - Scan options.
 * @throws {Error} When `staged` is combined with `all`, or `root` is not in a git work tree.
 */
export declare function scanSecrets(root: string, options?: ScanOptions): ScanResult & {
    incompleteFiles: readonly IncompleteFile[];
    complete: boolean;
};
