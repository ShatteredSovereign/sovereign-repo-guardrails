/**
 * CLI formatting and option parsing for the `secrets` command.
 *
 * @packageDocumentation
 */

import path from "node:path";
import { formatSarif, secretsToSarif } from "./sarif.js";
import { SKIP_REASONS } from "./secrets/read.js";
import { isScanIncomplete, scanSecrets } from "./secrets/scan.js";
import type { IncompleteFile, ScanOptions, ScanResult } from "./secrets/scan.js";
import { ExitCode } from "./types.js";
import type { ExitCodeValue, Output } from "./types.js";

/** Subset of CLI flags consumed by the `secrets` command. */
export interface SecretsCliFlags {
  /** Scan every file including gitignored files. */
  all?: boolean;
  /** Scan the git staged index. */
  staged?: boolean;
  /** Scan git commit history. */
  history?: boolean;
  /** Maximum commits for `--history`. */
  "max-commits"?: string;
  /** Base git ref for `<ref>...HEAD` diff scanning. */
  base?: string;
  /** Path to custom JSON or TOML rules file. */
  rules?: string;
  /** Enable opt-in Shannon entropy detection. */
  entropy?: boolean;
  /** Custom entropy threshold. */
  "entropy-threshold"?: string;
  /** Optional SARIF root override. */
  "sarif-root"?: string;
}

const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

/** "0 skipped", or "3 skipped: 2 binary, 1 symlink". */
function skipSummary(result: ScanResult): string {
  const parts = SKIP_REASONS.filter((reason) => result.skippedByReason[reason] > 0).map(
    (reason) => `${String(result.skippedByReason[reason])} ${reason}`,
  );
  return parts.length === 0 ? "0 skipped" : `${String(result.filesSkipped)} skipped: ${parts.join(", ")}`;
}

function incompleteBreakdown(result: ScanResult): string {
  const parts: string[] = [];
  if (result.skippedByReason.unreadable > 0) parts.push(`${String(result.skippedByReason.unreadable)} unreadable`);
  if (result.skippedByReason["too-large"] > 0) parts.push(`${String(result.skippedByReason["too-large"])} too-large`);
  return parts.join(", ");
}

function printIncompleteScan(result: ScanResult & { incompleteFiles: readonly IncompleteFile[] }, write: (text: string) => void): void {
  const count = result.skippedByReason.unreadable + result.skippedByReason["too-large"];
  write(`INCOMPLETE SCAN: ${plural(count, "candidate file")} could not be scanned (${incompleteBreakdown(result)}):\n`);
  for (const item of result.incompleteFiles) write(`  ${item.reason}  ${item.file}\n`);
}

function formatFindingLine(finding: ScanResult["findings"][number]): string {
  const prefix = finding.commit !== undefined ? `${finding.commit.slice(0, 7)}  ` : "";
  const suffix = finding.ruleId !== undefined ? ` (${finding.ruleId})` : "";
  return `${prefix}${finding.file}:${String(finding.line)}  ${finding.kind}${suffix}\n`;
}

function printSecretsText(result: ScanResult & { incompleteFiles: readonly IncompleteFile[] }, io: Output): void {
  for (const finding of result.findings) io.out(formatFindingLine(finding));
  io.out(`${plural(result.findings.length, "finding")} in ${plural(result.filesScanned, "file")} scanned (${skipSummary(result)}).\n`);
  if (result.historyTruncated === true) {
    io.out(`History scan capped at ${String(result.commitsScanned)} commits (use --max-commits to scan deeper).\n`);
  }
  if (isScanIncomplete(result)) printIncompleteScan(result, io.out);
}

function secretsSarifArgs(flags: SecretsCliFlags): string[] {
  const args = ["secrets"];
  if (flags.all === true) args.push("--all");
  if (flags.staged === true) args.push("--staged");
  if (flags.history === true) args.push("--history");
  if (flags.base !== undefined) args.push("--base", flags.base);
  if (flags.rules !== undefined) args.push("--rules", flags.rules);
  if (flags.entropy === true) args.push("--entropy");
  return args;
}

function parseOptionalNumber(raw: string | undefined, flagName: string): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${flagName} value: ${raw}`);
  return parsed;
}

function buildScanOptions(flags: SecretsCliFlags): ScanOptions {
  const maxCommits = parseOptionalNumber(flags["max-commits"], "--max-commits");
  const entropyThreshold = parseOptionalNumber(flags["entropy-threshold"], "--entropy-threshold");
  const options: ScanOptions = { all: flags.all === true, staged: flags.staged === true, history: flags.history === true };
  if (maxCommits !== undefined) options.maxCommits = maxCommits;
  if (flags.base !== undefined) options.base = flags.base;
  if (flags.rules !== undefined) options.rulesPath = path.resolve(flags.rules);
  if (flags.entropy === true) options.entropy = true;
  if (entropyThreshold !== undefined) options.entropyThreshold = entropyThreshold;
  return options;
}

function emitSarif(
  result: ScanResult & { incompleteFiles: readonly IncompleteFile[] },
  root: string,
  flags: SecretsCliFlags,
  io: Output,
): void {
  const uriBase = flags["sarif-root"] !== undefined ? { uriBase: path.resolve(flags["sarif-root"]) } : {};
  io.out(formatSarif(secretsToSarif(result, { root, args: secretsSarifArgs(flags), ...uriBase })));
  if (isScanIncomplete(result)) printIncompleteScan(result, io.err);
}

/** Execute the `secrets` CLI subcommand and format its output. */
export function runSecretsCommand(
  root: string,
  flags: SecretsCliFlags,
  io: Output,
  format: "text" | "json" | "sarif",
): ExitCodeValue {
  const result = scanSecrets(root, buildScanOptions(flags));
  if (format === "sarif") emitSarif(result, root, flags, io);
  else if (format === "json") io.out(`${JSON.stringify(result, null, 2)}\n`);
  else printSecretsText(result, io);
  if (isScanIncomplete(result)) return ExitCode.Failure;
  return result.findings.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}
