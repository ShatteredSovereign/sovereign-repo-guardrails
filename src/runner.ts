/**
 * The command-line interface. {@link run} is the whole CLI with its inputs and
 * outputs injected, so it can be tested without spawning a process.
 *
 * @packageDocumentation
 */

import { statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { advisoriesAtOrAbove, auditDependencies, SEVERITIES } from "./audit/audit.js";
import type { AuditEntry, AuditRunner, Severity } from "./audit/audit.js";
import { findDeadExports } from "./deadExports/analyze.js";
import type { DeadExport } from "./deadExports/analyze.js";
import { compareToBaseline, readBaseline, writeBaseline } from "./ratchet/baseline.js";
import type { Comparison } from "./ratchet/baseline.js";
import { measureProject, RULES } from "./ratchet/measure.js";
import { formatSarif, ratchetToSarif, secretsToSarif } from "./sarif.js";
import type { Counts } from "./ratchet/measure.js";
import { processTerminalFacts, showStarLinks, STAR_LINKS_HELP, type TerminalFacts } from "./starLinks.js";
import { SKIP_REASONS } from "./secrets/read.js";
import { isScanIncomplete, scanSecrets } from "./secrets/scan.js";
import type { IncompleteFile, ScanResult } from "./secrets/scan.js";
import { ExitCode } from "./types.js";
import type { ExitCodeValue, Output } from "./types.js";

/** Things the CLI depends on that tests replace. */
export interface Dependencies {
  /** Runs `npm audit`. Default: the real npm. */
  auditRunner?: AuditRunner;
  /**
   * Terminal and CI facts that decide whether interactive `help`, `--help` and `-h` add the
   * Star/Feedback links. Default: this process (cliStarLinks.ts).
   */
  terminal?: (argv: readonly string[]) => TerminalFacts;
}

/** The usage text printed by `help` and on a usage error. */
export const USAGE = `Usage: sovereign-repo-guardrails <command> [options]

Commands:
  secrets        Find text shaped like credentials in tracked and untracked non-ignored files (never prints the text).
  dead-exports   List exports that no production code uses. Needs TypeScript.
  audit          Run npm audit for every package-lock.json and summarise it.
  ratchet        Fail when smell counts rise above a baseline. Needs TypeScript.
  feedback       Report a bug or request a feature (opens a pre-filled GitHub issue).
  check-update   Ask npm once whether a newer version is published (manual only; --apply, --dry-run, --json).
  update         Upgrade a global install (or print the exact upgrade command; --dry-run, --json).
  help           Show this message.
  --version, -v  Print the version and exit.

Options for every command:
  --root <dir>   Repository root (default: current directory).
  --json         Print machine-readable JSON.
  --format <f>   Output format: text (default), json (same as --json) or sarif (SARIF 2.1.0;
                 secrets and ratchet only).
  --sarif-root <dir>  With --format sarif: folder the file locations are relative to, when it
                 is not --root (for example the repository root when --root is a sub-folder).

secrets:
  --all          Scan every file under the root, including gitignored files.
  --staged       Scan what is staged for the next commit, as it will be committed (for a
                 pre-commit hook). Needs a git work tree; cannot be combined with --all.

dead-exports:
  --src <dir>    Directory whose exports are examined; repeatable (default: src; "." is
                 the whole root). Must exist and contain TypeScript or JavaScript.
  --entry <file> Public entry point whose exports are exempt; repeatable.
  --command-call <name>  Call that registers an editor command, such as registerCommand;
                 repeatable (default: registerCommand). An export that nothing imports but
                 whose name is the first string argument of such a call in another file is
                 listed as "command-only": not dead, not counted as used, for you to review.
  --no-command-calls  Do not look for command registrations.
  --fail         Exit 1 when any export is unused. Command-only exports do not fail it.

audit:
  --production   Ignore devDependencies.
  --fail-on <s>  Exit 1 at or above this severity: info, low, moderate, high, critical,
                 or none (default: high).

ratchet:
  --src <dir>             Directory to measure; repeatable (default: src; "." is the whole
                          root). Must exist and contain TypeScript or JavaScript.
  --baseline <file>       Baseline file (default: .guardrails-baseline.json).
  --max-function-lines <n>  Longest allowed function (default: 100).
  --long-function-dir <dir>  Count long functions only under this directory; repeatable
                          (default: every measured file). Must exist and hold measured files.
  --update                Write the baseline when nothing regressed, or when none exists.

Exit codes: 0 ok, 1 problems found, 2 the command could not run.
`;

const OPTIONS = {
  root: { type: "string" },
  json: { type: "boolean" },
  format: { type: "string" },
  "sarif-root": { type: "string" },
  all: { type: "boolean" },
  staged: { type: "boolean" },
  src: { type: "string", multiple: true },
  entry: { type: "string", multiple: true },
  fail: { type: "boolean" },
  production: { type: "boolean" },
  "fail-on": { type: "string" },
  baseline: { type: "string" },
  "max-function-lines": { type: "string" },
  "long-function-dir": { type: "string", multiple: true },
  "command-call": { type: "string", multiple: true },
  "no-command-calls": { type: "boolean" },
  update: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

/** True when `target` exists and is a directory. */
function isDirectory(target: string): boolean {
  return statSync(target, { throwIfNoEntry: false })?.isDirectory() === true;
}

const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

/** "0 skipped", or "3 skipped: 2 binary, 1 symlink". */
function skipSummary(result: ScanResult): string {
  const parts = SKIP_REASONS.filter((reason) => result.skippedByReason[reason] > 0).map((reason) => `${String(result.skippedByReason[reason])} ${reason}`);
  return parts.length === 0 ? "0 skipped" : `${String(result.filesSkipped)} skipped: ${parts.join(", ")}`;
}

interface CommandContext {
  readonly root: string;
  readonly flags: Flags;
  readonly io: Output;
  readonly dependencies: Dependencies;
  readonly format: Format;
}

function incompleteBreakdown(result: ScanResult): string {
  const parts: string[] = [];
  if (result.skippedByReason.unreadable > 0) parts.push(`${String(result.skippedByReason.unreadable)} unreadable`);
  if (result.skippedByReason["too-large"] > 0) parts.push(`${String(result.skippedByReason["too-large"])} too-large`);
  return parts.join(", ");
}

function printIncompleteScan(result: ScanResult & { incompleteFiles: readonly IncompleteFile[] }, write: (text: string) => void): void {
  const incomplete = result.incompleteFiles;
  const count = result.skippedByReason.unreadable + result.skippedByReason["too-large"];
  write(`INCOMPLETE SCAN: ${plural(count, "candidate file")} could not be scanned (${incompleteBreakdown(result)}):\n`);
  for (const item of incomplete) write(`  ${item.reason}  ${item.file}\n`);
}

function printSecretsText(result: ScanResult & { incompleteFiles: readonly IncompleteFile[] }, io: Output): void {
  for (const finding of result.findings) io.out(`${finding.file}:${String(finding.line)}  ${finding.kind}\n`);
  io.out(`${plural(result.findings.length, "finding")} in ${plural(result.filesScanned, "file")} scanned (${skipSummary(result)}).\n`);
  if (isScanIncomplete(result)) printIncompleteScan(result, io.out);
}

function printSecretsSarif(
  result: ScanResult & { incompleteFiles: readonly IncompleteFile[] },
  { root, flags, io }: CommandContext,
): void {
  const args = ["secrets", ...(flags.all === true ? ["--all"] : []), ...(flags.staged === true ? ["--staged"] : [])];
  io.out(formatSarif(secretsToSarif(result, { root, args, ...sarifBase(flags) })));
  if (isScanIncomplete(result)) printIncompleteScan(result, io.err);
}

function secretsExitCode(result: ScanResult): ExitCodeValue {
  if (isScanIncomplete(result)) return ExitCode.Failure;
  return result.findings.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}

function runSecrets(ctx: CommandContext): ExitCodeValue {
  const { root, flags, io, format } = ctx;
  const result = scanSecrets(root, { all: flags.all === true, staged: flags.staged === true });
  if (format === "sarif") printSecretsSarif(result, ctx);
  else if (format === "json") io.out(`${JSON.stringify(result, null, 2)}\n`);
  else printSecretsText(result, io);
  return secretsExitCode(result);
}

/** The command-registering calls to look for: `--command-call` values, none with `--no-command-calls`, else the default. */
function commandCalls(flags: Flags): { commandCalls: string[] } | Record<string, never> {
  if (flags["no-command-calls"] === true) return { commandCalls: [] };
  return flags["command-call"] ? { commandCalls: flags["command-call"] } : {};
}

function printDeadExports(dead: readonly DeadExport[], io: Output): void {
  const commandOnly = dead.filter((item) => item.category === "command-only");
  const rest = dead.filter((item) => item.category !== "command-only");
  for (const item of rest) io.out(`${item.file}:${String(item.line)}  ${item.name}  ${item.category}\n`);
  io.out(`${plural(rest.length, "dead export")}.\n`);
  if (commandOnly.length === 0) return;
  io.out("\nCommand-only, for review (nothing imports these; each is named in a command registration, so they are not counted as dead or as used):\n");
  for (const item of commandOnly) io.out(`${item.file}:${String(item.line)}  ${item.name}\n`);
  io.out(`${plural(commandOnly.length, "command-only export")}.\n`);
}

function runDeadExports({ root, flags, io, format }: CommandContext): ExitCodeValue {
  const dead = findDeadExports(root, {
    ...(flags.src ? { srcDirs: flags.src } : {}),
    ...(flags.entry ? { entryPoints: flags.entry } : {}),
    ...commandCalls(flags),
  });
  if (format === "json") io.out(`${JSON.stringify(dead, null, 2)}\n`);
  else printDeadExports(dead, io);
  const unused = dead.some((item) => item.category === "unused");
  return flags.fail === true && unused ? ExitCode.Findings : ExitCode.Ok;
}

function printAudit(entries: readonly AuditEntry[], io: Output): void {
  if (entries.length === 0) io.out("No package-lock.json found.\n");
  for (const entry of entries) {
    if (entry.status === "unavailable") {
      io.out(`${entry.directory}: audit unavailable (${entry.reason})\n`);
      continue;
    }
    io.out(`${entry.directory}: ${plural(entry.advisories.length, "vulnerable package")}\n`);
    for (const { severity, name, direct, fix } of entry.advisories) {
      io.out(`  ${severity}  ${name}  ${direct ? "direct" : "transitive"}  fix: ${fix}\n`);
    }
  }
}

function auditExitCode(entries: readonly AuditEntry[], failOn: string): ExitCodeValue {
  if (entries.some((entry) => entry.status === "unavailable")) return ExitCode.Failure;
  const blocking = failOn === "none" ? [] : advisoriesAtOrAbove(entries, failOn as Severity);
  return blocking.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}

function runAudit({ root, flags, io, dependencies, format }: CommandContext): ExitCodeValue {
  const failOn = flags["fail-on"] ?? "high";
  if (failOn !== "none" && !SEVERITIES.includes(failOn as Severity)) {
    io.err(`--fail-on must be one of: ${[...SEVERITIES, "none"].join(", ")}.\n`);
    return ExitCode.Failure;
  }
  const entries = auditDependencies(root, {
    production: flags.production === true,
    ...(dependencies.auditRunner ? { runner: dependencies.auditRunner } : {}),
  });
  if (format === "json") io.out(`${JSON.stringify(entries, null, 2)}\n`);
  else printAudit(entries, io);
  return auditExitCode(entries, failOn);
}

interface RatchetSummary {
  totals: Counts;
  comparison: Comparison;
  filesChecked: number;
  filesExpected: number;
}

function printRatchet({ totals, comparison, filesChecked, filesExpected }: RatchetSummary, io: Output): void {
  for (const rule of RULES) io.out(`${rule}: ${String(totals[rule])}\n`);
  for (const { rule, baseline, current } of comparison.regressions) {
    io.out(`REGRESSION ${rule}: ${String(baseline)} -> ${String(current)}\n`);
  }
  for (const { rule, baseline, current } of comparison.improvements) {
    io.out(`improved ${rule}: ${String(baseline)} -> ${String(current)}\n`);
  }
  io.out(`Checked ${String(filesChecked)} of ${String(filesExpected)} source ${filesExpected === 1 ? "file" : "files"}.\n`);
}

/** Parse `--max-function-lines`; `undefined` when absent, `null` when invalid. */
function parseMaxLines(raw: string | undefined): number | undefined | null {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

/** Write a ratchet report in the chosen format. */
function printRatchetReport(
  report: RatchetSummary & {
    root: string;
    baselineFile: string;
    format: Format;
    base: { uriBase?: string };
  },
  io: Output,
): void {
  const { totals, comparison, filesChecked, filesExpected } = report;
  if (report.format === "sarif") {
    const baselineName = path.relative(report.root, report.baselineFile);
    io.out(formatSarif(ratchetToSarif({ totals, ...comparison, baselineFile: baselineName }, { root: report.root, ...report.base })));
  } else if (report.format === "json") io.out(`${JSON.stringify({ totals, ...comparison, filesChecked, filesExpected }, null, 2)}\n`);
  else printRatchet(report, io);
}

function finishRatchet(baselineFile: string, totals: Counts, comparison: Comparison, ctx: CommandContext): ExitCodeValue {
  if (comparison.regressions.length > 0) return ExitCode.Findings;
  if (ctx.flags.update === true) {
    writeBaseline(baselineFile, totals);
    (ctx.format === "sarif" ? ctx.io.err : ctx.io.out)(`Baseline written to ${baselineFile}.\n`);
  }
  return ExitCode.Ok;
}

function ratchetOptions(flags: Flags, maxFunctionLines: number | undefined): { srcDirs?: readonly string[]; longFunctionDirs?: readonly string[]; maxFunctionLines?: number } {
  return {
    ...(flags.src ? { srcDirs: flags.src } : {}),
    ...(flags["long-function-dir"] ? { longFunctionDirs: flags["long-function-dir"] } : {}),
    ...(maxFunctionLines === undefined ? {} : { maxFunctionLines }),
  };
}

function runRatchet(ctx: CommandContext): ExitCodeValue {
  const { root, flags, io, format } = ctx;
  const maxFunctionLines = parseMaxLines(flags["max-function-lines"]);
  if (maxFunctionLines === null) { io.err("--max-function-lines must be a positive integer.\n"); return ExitCode.Failure; }
  const report = measureProject(root, ratchetOptions(flags, maxFunctionLines));
  const baselineFile = path.resolve(root, flags.baseline ?? ".guardrails-baseline.json");
  const baseline = readBaseline(baselineFile);
  if (baseline === null && flags.update !== true) { io.err(`No baseline at ${baselineFile}. Run with --update to create one.\n`); return ExitCode.Failure; }
  const comparison: Comparison = baseline === null ? { regressions: [], improvements: [] } : compareToBaseline(baseline, report.totals);
  printRatchetReport({
    root,
    baselineFile,
    totals: report.totals,
    comparison,
    filesChecked: report.filesChecked,
    filesExpected: report.filesExpected,
    format,
    base: sarifBase(flags),
  }, io);
  return finishRatchet(baselineFile, report.totals, comparison, ctx);
}

type Format = "text" | "json" | "sarif";

const SARIF_COMMANDS: ReadonlySet<string> = new Set(["secrets", "ratchet"]);

function isFormat(value: string): value is Format {
  return value === "text" || value === "json" || value === "sarif";
}

/**
 * The output format the flags ask for, or an error message. `--json` is kept as a synonym of
 * `--format json`; giving both is accepted only when they agree.
 */
function outputFormat(name: string, flags: Flags): { format: Format } | { error: string } {
  const format = flags.format ?? (flags.json === true ? "json" : "text");
  if (!isFormat(format)) return { error: `--format must be one of: text, json, sarif (got ${String(flags.format)}).` };
  if (flags.json === true && flags.format !== undefined && flags.format !== "json") return { error: `--json cannot be combined with --format ${flags.format}; use one of them.` };
  if (flags["sarif-root"] !== undefined && format !== "sarif") return { error: "--sarif-root only applies with --format sarif." };
  if (format === "sarif" && !SARIF_COMMANDS.has(name)) return { error: `--format sarif is supported by secrets and ratchet only, not ${name}.` };
  return { format };
}

/** The `--sarif-root` option, resolved, when given. */
function sarifBase(flags: Flags): { uriBase?: string } {
  const base = flags["sarif-root"];
  return base === undefined ? {} : { uriBase: path.resolve(base) };
}

type Command = (ctx: CommandContext) => ExitCodeValue;

const COMMANDS: Readonly<Record<string, Command>> = {
  secrets: runSecrets,
  "dead-exports": runDeadExports,
  audit: runAudit,
  ratchet: runRatchet,
};

/**
 * Run the CLI.
 *
 * @param argv - Arguments after the program name.
 * @param io - Where output goes.
 * @param dependencies - Replaceable collaborators, for tests.
 * @returns The process exit code. Errors are reported on `io.err`, never thrown.
 */
function parseCliArgs(argv: readonly string[], io: Output): { values: Flags; positionals: string[] } | undefined {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true });
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${USAGE}`);
    return undefined;
  }
}

function dispatchNamedCommand(parsed: { values: Flags; positionals: string[] }, io: Output, dependencies: Dependencies): ExitCodeValue {
  const [name, ...extra] = parsed.positionals as [string, ...string[]];
  const flags = parsed.values;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (command === undefined || extra.length > 0) {
    io.err(`${command === undefined ? `Unknown command: ${name}` : `Unexpected argument: ${extra.join(" ")}`}\n\n${USAGE}`);
    return ExitCode.Failure;
  }
  const chosen = outputFormat(name, flags);
  if ("error" in chosen) { io.err(`${chosen.error}\n`); return ExitCode.Failure; }
  return runCommand(command, { root: path.resolve(flags.root ?? "."), flags, io, dependencies, format: chosen.format });
}

/** Run a guardrails CLI command with injectable output and collaborators. */
export function run(argv: readonly string[], io: Output, dependencies: Dependencies = {}): ExitCodeValue {
  const parsed = parseCliArgs(argv, io);
  if (parsed === undefined) return ExitCode.Failure;
  const [name] = parsed.positionals;
  if (parsed.values.help === true || name === "help") { io.out(helpText(argv, dependencies)); return ExitCode.Ok; }
  if (name === undefined) { io.out(USAGE); return ExitCode.Failure; }
  return dispatchNamedCommand(parsed, io, dependencies);
}

/** The usage text, followed by the Star/Feedback links only for a person at a terminal (cliStarLinks.ts). */
function helpText(argv: readonly string[], dependencies: Dependencies): string {
  const facts = (dependencies.terminal ?? processTerminalFacts)(argv);
  return showStarLinks(facts) ? USAGE + STAR_LINKS_HELP + "\n" : USAGE;
}

/** Run one command against `--root`, turning thrown errors into exit code 2. */
function runCommand(command: Command, ctx: CommandContext): ExitCodeValue {
  if (!isDirectory(ctx.root)) {
    ctx.io.err(`Root directory not found: ${ctx.root}\n`);
    return ExitCode.Failure;
  }
  try {
    return command(ctx);
  } catch (error) {
    ctx.io.err(`${(error as Error).message}\n`);
    return ExitCode.Failure;
  }
}
