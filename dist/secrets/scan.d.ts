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
import type { CompiledRuleset } from "./rules.js";
/** A line that looks like it contains a secret. */
export interface SecretFinding {
    /** Path relative to the scan root, with forward slashes. */
    file: string;
    /** 1-based line number. */
    line: number;
    /** What the line looks like. */
    kind: SecretKind;
    /** Commit SHA when the finding came from a `--history` scan. */
    commit?: string;
    /** Custom rule identifier when `kind` is `"custom-rule"`. */
    ruleId?: string;
}
/** Options controlling how text lines are matched in {@link scanText}. */
export interface TextScanOptions {
    /** Optional compiled custom ruleset (JSON or gitleaks-compatible TOML). */
    ruleset?: CompiledRuleset;
    /** Enable opt-in Shannon entropy detection (default: false). */
    entropy?: boolean;
    /** Minimum Shannon entropy in bits per character when `entropy` is true (default: 4.5). */
    entropyThreshold?: number;
}
/** Options for {@link scanSecrets}. */
export interface ScanOptions {
    /** Scan every file under the root instead of tracked and untracked non-ignored files. */
    all?: boolean;
    /**
     * Scan what is staged for the next commit (the index, not the working tree), for use in a
     * pre-commit hook. Needs a git work tree and cannot be combined with `all`, `history`, or `base`.
     */
    staged?: boolean;
    /** Scan git commit history (bounded by `maxCommits`). Cannot be combined with `all`, `staged`, or `base`. */
    history?: boolean;
    /** Maximum commits to scan when `history` is true (default: 500). */
    maxCommits?: number;
    /** Scan only added/modified lines in `<base>...HEAD`. Cannot be combined with `all`, `staged`, or `history`. */
    base?: string;
    /** Path to a custom rules file (JSON or gitleaks-compatible TOML). */
    rulesPath?: string;
    /** Pre-compiled custom ruleset (alternative to `rulesPath` for programmatic callers). */
    ruleset?: CompiledRuleset;
    /** Enable opt-in Shannon entropy detection (default: false). */
    entropy?: boolean;
    /** Minimum Shannon entropy in bits per character when `entropy` is true (default: 4.5). */
    entropyThreshold?: number;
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
    /** Number of commits scanned when `history` mode was used. */
    commitsScanned?: number;
    /** True when `history` mode stopped at `maxCommits` and older commits remain unscanned. */
    historyTruncated?: boolean;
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
 * @param options - Optional custom ruleset and entropy settings.
 * @returns One finding per kind per line, in line order.
 */
export declare function scanText(file: string, text: string, options?: TextScanOptions): SecretFinding[];
/**
 * Scan a repository for secrets.
 *
 * By default, files tracked by git and untracked files that are not gitignored are
 * scanned. Outside a git repository, or with `all`, every file under `root` is
 * scanned, except `node_modules`, `.git` and build output. With `staged`, the files staged in the
 * index are scanned as they will be committed. With `base`, only added/modified lines in
 * `<base>...HEAD` are scanned. With `history`, git commit history up to `maxCommits` is scanned.
 * Symbolic links are never followed, in any mode; each is counted as skipped (see `read.ts`).
 *
 * @param root - The repository root.
 * @param options - Scan options.
 * @throws {Error} When incompatible scan modes are combined, rules fail validation, or git fails.
 */
export declare function scanSecrets(root: string, options?: ScanOptions): ScanResult & {
    incompleteFiles: readonly IncompleteFile[];
    complete: boolean;
};
