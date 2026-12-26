/**
 * Secret scanning: finds text shaped like credentials in a repository's files.
 *
 * A finding names the file, line and kind. It never contains the matched text,
 * so scan output is safe to paste into logs and issues.
 *
 * @packageDocumentation
 */

import path from "node:path";
import { gitTrackedFiles, listFiles } from "../files.js";
import { assertSafeRelativePath } from "../paths.js";
import { stagedFiles } from "../gitIndex.js";
import { DEFAULT_ENTROPY_THRESHOLD, hasHighEntropySecret, validateEntropyThreshold } from "./entropy.js";
import { DEFAULT_MAX_COMMITS, listHistoryCommits, readCommitDiff, readDiffRange, validateGitRef, validateMaxCommits } from "./gitScan.js";
import type { DiffFileEntry } from "./gitScan.js";
import { hasCredential, isEnvFile, isPlaceholder, LINE_PATTERNS } from "./patterns.js";
import type { SecretKind } from "./patterns.js";
import { privateKeyBlockLines } from "./privateKey.js";
import { classifyContent, readScannable, SKIP_REASONS } from "./read.js";
import type { ReadOutcome, SkipReason } from "./read.js";
import { loadRulesFile, matchCustomRules } from "./rules.js";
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

function isIncompleteReason(reason: SkipReason): reason is IncompleteSkipReason {
  return reason === "unreadable" || reason === "too-large";
}

/** True when any candidate file was skipped as `unreadable` or `too-large`. */
export function isScanIncomplete(result: ScanResult): boolean {
  return result.skippedByReason.unreadable > 0 || result.skippedByReason["too-large"] > 0;
}

const DEFAULT_MAX_FILE_BYTES = 5_000_000;

/** A line carrying this marker is never reported. Use it for test fixtures and documentation. */
export const ALLOW_MARKER = "guardrails:allow";

/** The reasoned waiver: `secret-scan: allow` followed by at least one non-space character. */
const REASONED_WAIVER = /secret-scan:\s*allow\s+\S/;

/** The same waiver as the whole content of a comment line (`//`, `#`, `/*` or a block-comment `*`). */
const REASONED_COMMENT_LINE = /^\s*(?:\/\/|#|\/\*+|\*)\s*secret-scan:\s*allow\s+\S/;

/**
 * True when the line at `index` is waived by an inline marker or a reasoned waiver on the line above.
 *
 * @param lines - The file's lines.
 * @param index - 0-based index of the line to check.
 */
export function isWaived(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (line.includes(ALLOW_MARKER) || REASONED_WAIVER.test(line)) return true;
  return index > 0 && REASONED_COMMENT_LINE.test(lines[index - 1] as string);
}

const NON_ASCII = /[^\p{ASCII}]/u;

/** Invisible format characters: zero-width spaces and joiners, soft hyphens, bidirectional controls, tag characters. */
const FORMAT_CHARACTERS = /\p{Cf}/gu;

/** A line with invisible format characters removed and compatibility forms (full-width letters, ligatures) folded to ASCII. */
function foldLine(line: string): string {
  return NON_ASCII.test(line) ? line.replace(FORMAT_CHARACTERS, "").normalize("NFKC") : line;
}

/** Characters JavaScript's `\s` matches, which the old dotenv pattern skipped around `=` and after `export`. */
const SPACE = /^\s$/u;

/** Characters `.` does not match, so a dotenv value that holds one was never an assignment. */
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/;

/** Index of the first character at or after `from` that is not whitespace, or the length. */
function skipSpace(line: string, from: number): number {
  let i = from;
  while (i < line.length && SPACE.test(line.charAt(i))) i += 1;
  return i;
}

function isNameStart(c: string): boolean {
  return /[A-Za-z_]/.test(c);
}

function isNameChar(c: string): boolean {
  return /[A-Za-z0-9_]/.test(c);
}

/**
 * The name and raw value of a dotenv assignment line, or null when the line is not one.
 *
 * @param line - One line of a dotenv file, as split on `\r?\n`.
 */
function parseDotenvAssignment(line: string): { name: string; value: string } | null {
  if (line.startsWith("export")) {
    const afterExport = skipSpace(line, "export".length);
    if (afterExport > "export".length) {
      const parsed = parseAssignmentAt(line, afterExport);
      if (parsed !== null) return parsed;
    }
  }
  return parseAssignmentAt(line, 0);
}

function parseAssignmentAt(line: string, start: number): { name: string; value: string } | null {
  if (start >= line.length || !isNameStart(line.charAt(start))) return null;
  let i = start + 1;
  while (i < line.length && isNameChar(line.charAt(i))) i += 1;
  const name = line.slice(start, i);
  i = skipSpace(line, i);
  if (line.charAt(i) !== "=") return null;
  const value = line.slice(skipSpace(line, i + 1));
  return LINE_TERMINATOR.test(value) ? null : { name, value };
}

function matchesAnyForm(kind: SecretKind, pattern: RegExp, forms: readonly string[]): boolean {
  return forms.some((form) => hasCredential(kind, pattern, form));
}

function hasEnvSecret(line: string): boolean {
  const assignment = parseDotenvAssignment(line);
  return assignment !== null && !isPlaceholder(assignment.name, assignment.value);
}

function lineKinds(line: string, folded: string, dotenv: boolean): Set<SecretKind> {
  const kinds = new Set<SecretKind>();
  const forms = folded === line ? [line] : [line, folded];
  for (const { kind, pattern } of LINE_PATTERNS) {
    if (matchesAnyForm(kind, pattern, forms)) kinds.add(kind);
  }
  if (dotenv && hasEnvSecret(line)) kinds.add("env-assignment");
  return kinds;
}

interface LineScanInput {
  readonly file: string;
  readonly lineNumber: number;
  readonly foldedLine: string;
  readonly hadHigherSignal: boolean;
}

function scanLineExtras(input: LineScanInput, options: TextScanOptions): SecretFinding[] {
  const extra: SecretFinding[] = [];
  if (options.ruleset !== undefined) {
    for (const ruleId of matchCustomRules(options.ruleset, input.file, input.foldedLine)) {
      extra.push({ file: input.file, line: input.lineNumber, kind: "custom-rule", ruleId });
    }
  }
  if (options.entropy === true && !input.hadHigherSignal && extra.length === 0) {
    const threshold = options.entropyThreshold ?? DEFAULT_ENTROPY_THRESHOLD;
    if (hasHighEntropySecret(input.foldedLine, threshold)) extra.push({ file: input.file, line: input.lineNumber, kind: "high-entropy" });
  }
  return extra;
}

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
export function scanText(file: string, text: string, options: TextScanOptions = {}): SecretFinding[] {
  const lines = text.split(/\r?\n/);
  const folded = lines.map(foldLine);
  const dotenv = isEnvFile(file);
  const findings: SecretFinding[] = [];
  lines.forEach((line, index) => {
    if (isWaived(lines, index)) return;
    const foldedLine = folded[index] as string;
    const kinds = lineKinds(line, foldedLine, dotenv);
    for (const kind of kinds) findings.push({ file, line: index + 1, kind });
    findings.push(...scanLineExtras({ file, lineNumber: index + 1, foldedLine, hadHigherSignal: kinds.size > 0 }, options));
  });
  for (const line of privateKeyBlockLines(folded.join("\n"))) {
    if (!isWaived(lines, line - 1)) findings.push({ file, line, kind: "private-key" });
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** A file and what reading it gave. */
interface Candidate {
  file: string;
  outcome: ReadOutcome;
}

function stagedCandidate(staged: ReturnType<typeof stagedFiles> extends Generator<infer T> ? T : never): Candidate {
  return { file: staged.path, outcome: "content" in staged ? classifyContent(staged.content) : { skipped: staged.skipped } };
}

function* candidates(root: string, options: ScanOptions, maxBytes: number): Generator<Candidate> {
  if (options.staged === true) {
    for (const staged of stagedFiles(root, maxBytes)) yield stagedCandidate(staged);
    return;
  }
  const files = (options.all === true ? null : gitTrackedFiles(root)) ?? listFiles(root, root, { includeSpecial: true });
  for (const file of files) {
    assertSafeRelativePath(file, "scan path");
    yield { file, outcome: readScannable(path.join(root, file), maxBytes) };
  }
}

function activeScanModes(options: ScanOptions): string[] {
  const modes: string[] = [];
  if (options.staged === true) modes.push("--staged");
  if (options.all === true) modes.push("--all");
  if (options.history === true) modes.push("--history");
  if (options.base !== undefined) modes.push("--base");
  return modes;
}

function validateScanMode(options: ScanOptions): void {
  const active = activeScanModes(options);
  if (active.length > 1) {
    throw new Error(`${active[0] as string} and ${active[1] as string} cannot be combined: choose a single scan mode.`);
  }
  if (options.base !== undefined) validateGitRef(options.base);
  if (options.maxCommits !== undefined) validateMaxCommits(options.maxCommits);
  if (options.entropyThreshold !== undefined) validateEntropyThreshold(options.entropyThreshold);
  if (options.maxFileBytes !== undefined && (!Number.isFinite(options.maxFileBytes) || options.maxFileBytes < 0)) {
    throw new RangeError(`maxFileBytes must be a finite non-negative number (got ${String(options.maxFileBytes)}).`);
  }
}

function resolveTextOptions(options: ScanOptions): TextScanOptions {
  const ruleset = options.ruleset ?? (options.rulesPath !== undefined ? loadRulesFile(options.rulesPath) : undefined);
  return {
    ...(ruleset !== undefined ? { ruleset } : {}),
    ...(options.entropy === true ? { entropy: true } : {}),
    ...(options.entropyThreshold !== undefined ? { entropyThreshold: options.entropyThreshold } : {}),
  };
}

interface ScanAccumulator {
  findings: SecretFinding[];
  incompleteFiles: IncompleteFile[];
  skippedByReason: Record<SkipReason, number>;
  filesScanned: number;
}

function createAccumulator(): ScanAccumulator {
  return {
    findings: [],
    incompleteFiles: [],
    skippedByReason: Object.fromEntries(SKIP_REASONS.map((reason) => [reason, 0])) as Record<SkipReason, number>,
    filesScanned: 0,
  };
}

function finalizeAccumulator(
  acc: ScanAccumulator,
  extra?: { commitsScanned?: number; historyTruncated?: boolean },
): ScanResult & { incompleteFiles: readonly IncompleteFile[]; complete: boolean } {
  const filesSkipped = SKIP_REASONS.reduce((total, reason) => total + acc.skippedByReason[reason], 0);
  return {
    findings: acc.findings,
    filesScanned: acc.filesScanned,
    filesSkipped,
    skippedByReason: acc.skippedByReason,
    incompleteFiles: acc.incompleteFiles,
    complete: acc.incompleteFiles.length === 0,
    ...(extra?.commitsScanned !== undefined ? { commitsScanned: extra.commitsScanned } : {}),
    ...(extra?.historyTruncated !== undefined ? { historyTruncated: extra.historyTruncated } : {}),
  };
}

function scanDiffHunk(entry: DiffFileEntry, startLine: number, text: string, textOptions: TextScanOptions): SecretFinding[] {
  return scanText(entry.file, text, textOptions).map((finding) => ({
    ...finding,
    line: finding.line + startLine - 1,
    ...(entry.commit !== undefined ? { commit: entry.commit } : {}),
  }));
}

function scanSingleDiffEntry(entry: DiffFileEntry, acc: ScanAccumulator, maxBytes: number, textOptions: TextScanOptions): void {
  assertSafeRelativePath(entry.file, "diff path");
  if (entry.binary) { acc.skippedByReason.binary += 1; return; }
  const totalBytes = entry.hunks.reduce((sum, hunk) => sum + Buffer.byteLength(hunk.lines.join("\n"), "utf8"), 0);
  if (totalBytes > maxBytes) {
    acc.skippedByReason["too-large"] += 1;
    acc.incompleteFiles.push({ file: entry.file, reason: "too-large" });
    return;
  }
  acc.filesScanned += 1;
  for (const hunk of entry.hunks) {
    acc.findings.push(...scanDiffHunk(entry, hunk.startLine, hunk.lines.join("\n"), textOptions));
  }
}

function scanDiffEntries(
  entries: readonly DiffFileEntry[],
  acc: ScanAccumulator,
  maxBytes: number,
  textOptions: TextScanOptions,
): void {
  for (const entry of entries) scanSingleDiffEntry(entry, acc, maxBytes, textOptions);
}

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
export function scanSecrets(root: string, options: ScanOptions = {}): ScanResult & { incompleteFiles: readonly IncompleteFile[]; complete: boolean } {
  validateScanMode(options);
  const textOptions = resolveTextOptions(options);
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const acc = createAccumulator();
  if (options.base !== undefined) {
    scanDiffEntries(readDiffRange(root, options.base), acc, maxBytes, textOptions);
    return finalizeAccumulator(acc);
  }
  if (options.history === true) {
    const history = listHistoryCommits(root, options.maxCommits ?? DEFAULT_MAX_COMMITS);
    for (const sha of history.commits) scanDiffEntries(readCommitDiff(root, sha), acc, maxBytes, textOptions);
    return finalizeAccumulator(acc, { commitsScanned: history.commits.length, historyTruncated: history.truncated });
  }
  for (const { file, outcome } of candidates(root, options, maxBytes)) {
    if ("skipped" in outcome) {
      acc.skippedByReason[outcome.skipped] += 1;
      if (isIncompleteReason(outcome.skipped)) acc.incompleteFiles.push({ file, reason: outcome.skipped });
      continue;
    }
    acc.filesScanned += 1;
    acc.findings.push(...scanText(file, outcome.text, textOptions));
  }
  return finalizeAccumulator(acc);
}
