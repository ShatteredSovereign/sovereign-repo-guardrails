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
export function validateGitRef(ref: string): string {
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
export function validateMaxCommits(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid --max-commits value: ${String(value)} (expected a positive integer).`);
  }
  return value;
}

function runGit(root: string, subcommand: string, args: readonly string[]): string {
  try {
    return execFileSync("git", ["-c", "core.quotepath=false", subcommand, ...args], {
      cwd: root,
      encoding: "utf8",
      shell: false,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_DIFF_BUFFER,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const err = error as { stderr?: Buffer | string; message: string };
    const detail = String(err.stderr ?? err.message).trim();
    throw new Error(`git ${subcommand} failed: ${detail}`, { cause: error });
  }
}

/** Verify that `ref` resolves to a commit in `root`. */
function verifyRefExists(root: string, ref: string): void {
  validateGitRef(ref);
  runGit(root, "rev-parse", ["--verify", "--end-of-options", `${ref}^{commit}`]);
}

function parseDiffHeaderPath(line: string): string | undefined {
  const marker = " b/";
  const idx = line.lastIndexOf(marker);
  return idx >= 0 ? line.slice(idx + marker.length) : undefined;
}

function parsePlusPath(line: string): string | undefined {
  return line.startsWith("+++ b/") ? line.slice("+++ b/".length) : undefined;
}

interface MutableDiffFile {
  file: string;
  binary: boolean;
  hunks: { startLine: number; lines: string[] }[];
  currentHunk: { startLine: number; lines: string[] } | undefined;
}

function flushFile(target: DiffFileEntry[], current: MutableDiffFile | undefined, commit?: string): void {
  if (current === undefined) return;
  const hunks = current.hunks.filter((hunk) => hunk.lines.length > 0);
  if (!current.binary && hunks.length === 0) return;
  target.push({
    file: current.file,
    ...(commit !== undefined ? { commit } : {}),
    binary: current.binary,
    hunks,
  });
}

function startHunk(current: MutableDiffFile, line: string): void {
  const match = HUNK_HEADER.exec(line);
  if (match === null) { current.currentHunk = undefined; return; }
  const hunk = { startLine: Number(match[1]), lines: [] as string[] };
  current.hunks.push(hunk);
  current.currentHunk = hunk;
}

function consumeDiffLine(current: MutableDiffFile, line: string): void {
  if (line.startsWith("+++ ")) {
    const plusPath = parsePlusPath(line);
    if (plusPath !== undefined) current.file = plusPath;
    return;
  }
  if (line.startsWith("Binary files ")) { current.binary = true; return; }
  if (line.startsWith("@@ ")) { startHunk(current, line); return; }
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
export function parseUnifiedDiff(diffText: string, commit?: string): DiffFileEntry[] {
  const entries: DiffFileEntry[] = [];
  let current: MutableDiffFile | undefined;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      flushFile(entries, current, commit);
      const file = parseDiffHeaderPath(line);
      current = file === undefined ? undefined : { file, binary: false, hunks: [], currentHunk: undefined };
      continue;
    }
    if (current !== undefined) consumeDiffLine(current, line);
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
export function readDiffRange(root: string, baseRef: string): DiffFileEntry[] {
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
export function listHistoryCommits(root: string, maxCommits: number): HistoryCommitList {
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
export function readCommitDiff(root: string, sha: string): DiffFileEntry[] {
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
