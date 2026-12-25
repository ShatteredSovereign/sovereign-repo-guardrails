/**
 * Git diff-range (`--base <ref>`) and commit-history (`--history`) readers for secret scanning.
 *
 * Uses `execFileSync("git", ..., { shell: false })` with strict ref validation and `--`
 * path separators to prevent option injection and shell interpolation.
 *
 * @packageDocumentation
 */
/** Default maximum number of commits scanned by `--history`. */
export declare const DEFAULT_MAX_COMMITS = 500;
/** One contiguous block of added lines from a unified diff. */
export interface DiffHunk {
    /** 1-based line number of the first added line in the target file. */
    readonly startLine: number;
    /** Added line texts without their leading `+`. */
    readonly lines: readonly string[];
}
/** One file's added hunks from a git diff or commit. */
export interface DiffFileEntry {
    /** POSIX path relative to the repository root. */
    readonly file: string;
    /** Full 40-char commit SHA when scanning history; omitted for diff-range scans. */
    readonly commit?: string;
    /** True when git reported this file as binary. */
    readonly binary: boolean;
    /** Contiguous hunks of added lines. */
    readonly hunks: readonly DiffHunk[];
}
/** Result of listing commits for a bounded history scan. */
export interface HistoryCommitList {
    /** Commit SHAs to scan, newest first. */
    readonly commits: readonly string[];
    /** True when more commits exist beyond `maxCommits`. */
    readonly truncated: boolean;
}
/**
 * Validate a git ref passed to `--base`, rejecting empty strings, leading `-`
 * (git option injection), range syntax `..`, control characters, whitespace, and shell metacharacters.
 *
 * @param ref - Caller-supplied git ref.
 */
export declare function validateGitRef(ref: string): string;
/**
 * Validate a caller-supplied `--max-commits` bound.
 *
 * @param value - Positive integer commit limit.
 */
export declare function validateMaxCommits(value: number): number;
/**
 * Parse `git diff --unified=0` output into per-file added hunks with 1-based line numbers.
 *
 * @param diffText - Raw unified diff text.
 * @param commit - Optional commit SHA to attach to every entry.
 */
export declare function parseUnifiedDiff(diffText: string, commit?: string): DiffFileEntry[];
/**
 * Read added/modified hunks in `<baseRef>...HEAD`.
 *
 * @param root - Git repository root.
 * @param baseRef - Base git ref (validated before invoking git).
 */
export declare function readDiffRange(root: string, baseRef: string): DiffFileEntry[];
/**
 * List up to `maxCommits` commits reachable from `HEAD`, reporting whether older commits exist.
 *
 * @param root - Git repository root.
 * @param maxCommits - Maximum commits to include.
 */
export declare function listHistoryCommits(root: string, maxCommits: number): HistoryCommitList;
/**
 * Read added hunks introduced by a single commit (including the root commit).
 *
 * @param root - Git repository root.
 * @param sha - Commit SHA.
 */
export declare function readCommitDiff(root: string, sha: string): DiffFileEntry[];
