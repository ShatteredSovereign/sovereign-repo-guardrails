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
import { stagedFiles } from "../gitIndex.js";
import { hasCredential, isEnvFile, isPlaceholder, LINE_PATTERNS } from "./patterns.js";
import type { SecretKind } from "./patterns.js";
import { privateKeyBlockLines } from "./privateKey.js";
import { classifyContent, readScannable, SKIP_REASONS } from "./read.js";
import type { ReadOutcome, SkipReason } from "./read.js";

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
  const above = lines[index - 1];
  return above !== undefined && REASONED_COMMENT_LINE.test(above);
}

/** Characters that are not ASCII: only lines containing one can change when normalised. */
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
 * Reads exactly what `/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/` matched, but with one
 * forward scan and no backtracking, so a hostile line cannot make it slow. The pattern is tried
 * with the optional `export` prefix first (it is greedy), then without it.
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

/**
 * The kinds of secret one line shows. The line is matched as written and, when it has
 * non-ASCII characters, folded too: both are tried because folding can change what
 * precedes a key and so what the pattern's boundary sees.
 */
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
export function scanText(file: string, text: string): SecretFinding[] {
  const lines = text.split(/\r?\n/);
  const folded = lines.map(foldLine);
  const dotenv = isEnvFile(file);
  const findings: SecretFinding[] = [];
  lines.forEach((line, index) => {
    const kinds = lineKinds(line, folded[index] as string, dotenv);
    if (kinds.size === 0 || isWaived(lines, index)) return;
    for (const kind of kinds) findings.push({ file, line: index + 1, kind });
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

/** The files to scan under the options given, each already read. */
function stagedCandidate(staged: ReturnType<typeof stagedFiles> extends Generator<infer T> ? T : never): Candidate {
  return { file: staged.path, outcome: "content" in staged ? classifyContent(staged.content) : { skipped: staged.skipped } };
}

function* candidates(root: string, options: ScanOptions, maxBytes: number): Generator<Candidate> {
  if (options.staged === true) {
    for (const staged of stagedFiles(root, maxBytes)) yield stagedCandidate(staged);
    return;
  }
  const files = (options.all === true ? null : gitTrackedFiles(root)) ?? listFiles(root, root, { includeSpecial: true });
  for (const file of files) yield { file, outcome: readScannable(path.join(root, file), maxBytes) };
}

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
export function scanSecrets(root: string, options: ScanOptions = {}): ScanResult & { incompleteFiles: readonly IncompleteFile[]; complete: boolean } {
  if (options.staged === true && options.all === true) throw new Error("--staged and --all cannot be combined: staged scans only what is about to be committed.");
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const findings: SecretFinding[] = [];
  const incompleteFiles: IncompleteFile[] = [];
  const skippedByReason = Object.fromEntries(SKIP_REASONS.map((reason) => [reason, 0])) as Record<SkipReason, number>;
  let filesScanned = 0;
  for (const { file, outcome } of candidates(root, options, maxBytes)) {
    if ("skipped" in outcome) {
      skippedByReason[outcome.skipped] += 1;
      if (isIncompleteReason(outcome.skipped)) incompleteFiles.push({ file, reason: outcome.skipped });
      continue;
    }
    filesScanned += 1;
    findings.push(...scanText(file, outcome.text));
  }
  const filesSkipped = SKIP_REASONS.reduce((total, reason) => total + skippedByReason[reason], 0);
  return { findings, filesScanned, filesSkipped, skippedByReason, incompleteFiles, complete: incompleteFiles.length === 0 };
}
