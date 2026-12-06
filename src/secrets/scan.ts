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
import { isEnvFile, isPlaceholder, LINE_PATTERNS } from "./patterns.js";
import type { SecretKind } from "./patterns.js";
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
  /** Scan every file under the root instead of only files tracked by git. */
  all?: boolean;
  /**
   * Scan what is staged for the next commit (the index, not the working tree), for use in a
   * pre-commit hook. Needs a git work tree and cannot be combined with `all`.
   */
  staged?: boolean;
  /** Skip files larger than this many bytes. Default: 5,000,000. */
  maxFileBytes?: number;
}

/** The result of a scan. */
export interface ScanResult {
  /** Findings, in file and line order. */
  findings: SecretFinding[];
  /** Number of files whose text was scanned. */
  filesScanned: number;
  /** Number of files skipped, for any reason in `skippedByReason`. */
  filesSkipped: number;
  /** How many files were skipped for each reason; the counts add up to `filesSkipped`. */
  skippedByReason: Record<SkipReason, number>;
}

/** A line carrying this marker is never reported. Use it for test fixtures and documentation. */
export const ALLOW_MARKER = "guardrails:allow";

const DEFAULT_MAX_FILE_BYTES = 5_000_000;

/** Characters that are not ASCII: only lines containing one can change when normalised. */
const NON_ASCII = /[^\p{ASCII}]/u;

/** Invisible format characters: zero-width spaces and joiners, soft hyphens, bidirectional controls, tag characters. */
const FORMAT_CHARACTERS = /\p{Cf}/gu;

/**
 * The forms of a line to match against: as written, and, when it has non-ASCII
 * characters, with invisible format characters removed and compatibility forms
 * (full-width letters, ligatures) folded to ASCII. Both are tried because folding
 * can change what precedes a key and so what the pattern's boundary sees.
 */
function lineForms(line: string): string[] {
  if (!NON_ASCII.test(line)) return [line];
  const folded = line.replace(FORMAT_CHARACTERS, "").normalize("NFKC");
  return folded === line ? [line] : [line, folded];
}

/**
 * Scan one file's text. Pure: no file access.
 *
 * @param file - The file's path, used for dotenv detection and in findings.
 * @param text - The file's contents.
 * @returns One finding per kind per line, in line order.
 */
export function scanText(file: string, text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const dotenv = isEnvFile(file);
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.includes(ALLOW_MARKER)) return;
    const kinds = new Set<SecretKind>();
    const forms = lineForms(line);
    for (const { kind, pattern } of LINE_PATTERNS) {
      for (const form of forms) {
        pattern.lastIndex = 0;
        if (pattern.test(form)) kinds.add(kind);
      }
    }
    if (dotenv) {
      const assignment = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (assignment && !isPlaceholder(assignment[1] as string, assignment[2] as string)) {
        kinds.add("env-assignment");
      }
    }
    for (const kind of kinds) findings.push({ file, line: index + 1, kind });
  });
  return findings;
}

/** A file and what reading it gave. */
interface Candidate {
  file: string;
  outcome: ReadOutcome;
}

/** The files to scan under the options given, each already read. */
function* candidates(root: string, options: ScanOptions, maxBytes: number): Generator<Candidate> {
  if (options.staged === true) {
    for (const staged of stagedFiles(root, maxBytes)) {
      yield { file: staged.path, outcome: "content" in staged ? classifyContent(staged.content) : { skipped: staged.skipped } };
    }
    return;
  }
  const files = (options.all === true ? null : gitTrackedFiles(root)) ?? listFiles(root, root, { includeSpecial: true });
  for (const file of files) yield { file, outcome: readScannable(path.join(root, file), maxBytes) };
}

/**
 * Scan a repository for secrets.
 *
 * By default only files tracked by git are scanned (what would be pushed). Outside
 * a git repository, or with `all`, every file under `root` is scanned, except
 * `node_modules`, `.git` and build output. With `staged`, the files staged in the
 * index are scanned as they will be committed. Symbolic links are never followed, in
 * any mode; each is counted as skipped (see `read.ts`).
 *
 * @param root - The repository root.
 * @param options - Scan options.
 * @throws {Error} When `staged` is combined with `all`, or `root` is not in a git work tree.
 */
export function scanSecrets(root: string, options: ScanOptions = {}): ScanResult {
  if (options.staged === true && options.all === true) throw new Error("--staged and --all cannot be combined: staged scans only what is about to be committed.");
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const findings: SecretFinding[] = [];
  const skippedByReason = Object.fromEntries(SKIP_REASONS.map((reason) => [reason, 0])) as Record<SkipReason, number>;
  let filesScanned = 0;
  for (const { file, outcome } of candidates(root, options, maxBytes)) {
    if ("skipped" in outcome) {
      skippedByReason[outcome.skipped] += 1;
      continue;
    }
    filesScanned += 1;
    findings.push(...scanText(file, outcome.text));
  }
  const filesSkipped = SKIP_REASONS.reduce((total, reason) => total + skippedByReason[reason], 0);
  return { findings, filesScanned, filesSkipped, skippedByReason };
}
