/**
 * Git diff-range (`--base <ref>`) and commit-history (`--history`) readers for secret scanning.
 *
 * Uses `execFileSync("git", ..., { shell: false })` with strict ref validation and `--`
 * path separators to prevent option injection and shell interpolation.
 *
 * @packageDocumentation
 */
import { execFileSync } from "node:child_process";
/** Default maximum number of commits scanned by `--history`. */
export const DEFAULT_MAX_COMMITS = 500;
const MAX_DIFF_BUFFER = 64 * 1024 * 1024;
const GIT_TIMEOUT_MS = 30_000;
// eslint-disable-next-line no-control-regex -- rejecting control bytes in git refs is intentional.
const UNSAFE_REF_CHARS = /[\s\x00-\x1f\x7f;&|`$<>\\'"*?[]/;
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
/**
 * Validate a git ref passed to `--base`, rejecting empty strings, leading `-`
 * (git option injection), range syntax `..`, control characters, whitespace, and shell metacharacters.
 *
 * @param ref - Caller-supplied git ref.
 */
export function validateGitRef(ref) {
    if (ref.length === 0 || ref.startsWith("-") || ref.includes("..") || UNSAFE_REF_CHARS.test(ref)) {
        throw new Error(`Invalid git ref: ${JSON.stringify(ref)}`);
    }
    return ref;
}
/**
 * Validate a caller-supplied `--max-commits` bound.
 *
 * @param value - Positive integer commit limit.
 */
export function validateMaxCommits(value) {
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`Invalid --max-commits value: ${String(value)} (expected a positive integer).`);
    }
    return value;
}
function runGit(root, subcommand, args) {
    try {
        return execFileSync("git", ["-c", "core.quotepath=false", subcommand, ...args], {
            cwd: root,
            encoding: "utf8",
            shell: false,
            timeout: GIT_TIMEOUT_MS,
            maxBuffer: MAX_DIFF_BUFFER,
            stdio: ["ignore", "pipe", "pipe"],
        });
    }
    catch (error) {
        const err = error;
        const detail = String(err.stderr ?? err.message).trim();
        throw new Error(`git ${subcommand} failed: ${detail}`, { cause: error });
    }
}
/** Verify that `ref` resolves to a commit in `root`. */
function verifyRefExists(root, ref) {
    validateGitRef(ref);
    runGit(root, "rev-parse", ["--verify", "--end-of-options", `${ref}^{commit}`]);
}
function parseDiffHeaderPath(line) {
    const marker = " b/";
    const idx = line.lastIndexOf(marker);
    return idx >= 0 ? line.slice(idx + marker.length) : undefined;
}
function parsePlusPath(line) {
    return line.startsWith("+++ b/") ? line.slice("+++ b/".length) : undefined;
}
function flushFile(target, current, commit) {
    if (current === undefined)
        return;
    const hunks = current.hunks.filter((hunk) => hunk.lines.length > 0);
    if (!current.binary && hunks.length === 0)
        return;
    target.push({
        file: current.file,
        ...(commit !== undefined ? { commit } : {}),
        binary: current.binary,
        hunks,
    });
}
function startHunk(current, line) {
    const match = HUNK_HEADER.exec(line);
    if (match === null) {
        current.currentHunk = undefined;
        return;
    }
    const hunk = { startLine: Number(match[1]), lines: [] };
    current.hunks.push(hunk);
    current.currentHunk = hunk;
}
function consumeDiffLine(current, line) {
    if (line.startsWith("+++ ")) {
        const plusPath = parsePlusPath(line);
        if (plusPath !== undefined)
            current.file = plusPath;
        return;
    }
    if (line.startsWith("Binary files ")) {
        current.binary = true;
        return;
    }
    if (line.startsWith("@@ ")) {
        startHunk(current, line);
        return;
    }
    if (line.startsWith("+") && current.currentHunk !== undefined) {
        current.currentHunk.lines.push(line.slice(1));
    }
}
/**
 * Parse `git diff --unified=0` output into per-file added hunks with 1-based line numbers.
 *
 * @param diffText - Raw unified diff text.
 * @param commit - Optional commit SHA to attach to every entry.
 */
export function parseUnifiedDiff(diffText, commit) {
    const entries = [];
    let current;
    for (const line of diffText.split(/\r?\n/)) {
        if (line.startsWith("diff --git ")) {
            flushFile(entries, current, commit);
            const file = parseDiffHeaderPath(line);
            current = file === undefined ? undefined : { file, binary: false, hunks: [], currentHunk: undefined };
            continue;
        }
        if (current !== undefined)
            consumeDiffLine(current, line);
    }
    flushFile(entries, current, commit);
    return entries;
}
/**
 * Read added/modified hunks in `<baseRef>...HEAD`.
 *
 * @param root - Git repository root.
 * @param baseRef - Base git ref (validated before invoking git).
 */
export function readDiffRange(root, baseRef) {
    verifyRefExists(root, baseRef);
    const diff = runGit(root, "diff", [
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        `${baseRef}...HEAD`,
        "--",
    ]);
    return parseUnifiedDiff(diff);
}
/**
 * List up to `maxCommits` commits reachable from `HEAD`, reporting whether older commits exist.
 *
 * @param root - Git repository root.
 * @param maxCommits - Maximum commits to include.
 */
export function listHistoryCommits(root, maxCommits) {
    const limit = validateMaxCommits(maxCommits);
    const output = runGit(root, "rev-list", [`--max-count=${String(limit + 1)}`, "HEAD"]);
    const shas = output.split(/\r?\n/).filter((line) => line.length > 0);
    return { commits: shas.slice(0, limit), truncated: shas.length > limit };
}
/**
 * Read added hunks introduced by a single commit (including the root commit).
 *
 * @param root - Git repository root.
 * @param sha - Commit SHA.
 */
export function readCommitDiff(root, sha) {
    const diff = runGit(root, "show", [
        "--format=",
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        "--root",
        sha,
        "--",
    ]);
    return parseUnifiedDiff(diff, sha);
}
