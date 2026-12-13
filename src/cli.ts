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
import type { Counts } from "./ratchet/measure.js";
import { SKIP_REASONS } from "./secrets/read.js";
import { scanSecrets } from "./secrets/scan.js";
import type { ScanResult } from "./secrets/scan.js";
import { ExitCode } from "./types.js";
import type { ExitCodeValue, Output } from "./types.js";

/** Things the CLI depends on that tests replace. */
export interface Dependencies {
  /** Runs `npm audit`. Default: the real npm. */
  auditRunner?: AuditRunner;
}

/** The usage text printed by `help` and on a usage error. */
export const USAGE = `Usage: sovereign-repo-guardrails <command> [options]

Commands:
  secrets        Find text shaped like credentials in tracked files (never prints the text).
  dead-exports   List exports that no production code uses. Needs TypeScript.
  audit          Run npm audit for every package-lock.json and summarise it.
  ratchet        Fail when smell counts rise above a baseline. Needs TypeScript.
  feedback       Report a bug or request a feature (opens a pre-filled GitHub issue).
  help           Show this message.

Options for every command:
  --root <dir>   Repository root (default: current directory).
  --json         Print machine-readable JSON.

secrets:
  --all          Scan every file under the root, not only git-tracked files.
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

function runSecrets(root: string, flags: Flags, io: Output): ExitCodeValue {
  const result = scanSecrets(root, { all: flags.all === true, staged: flags.staged === true });
  if (flags.json === true) {
    io.out(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    for (const finding of result.findings) io.out(`${finding.file}:${String(finding.line)}  ${finding.kind}\n`);
    io.out(`${plural(result.findings.length, "finding")} in ${plural(result.filesScanned, "file")} scanned (${skipSummary(result)}).\n`);
  }
  return result.findings.length > 0 ? ExitCode.Findings : ExitCode.Ok;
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

function runDeadExports(root: string, flags: Flags, io: Output): ExitCodeValue {
  const dead = findDeadExports(root, {
    ...(flags.src ? { srcDirs: flags.src } : {}),
    ...(flags.entry ? { entryPoints: flags.entry } : {}),
    ...commandCalls(flags),
  });
  if (flags.json === true) io.out(`${JSON.stringify(dead, null, 2)}\n`);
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

function runAudit(root: string, flags: Flags, io: Output, dependencies: Dependencies): ExitCodeValue {
  const failOn = flags["fail-on"] ?? "high";
  if (failOn !== "none" && !SEVERITIES.includes(failOn as Severity)) {
    io.err(`--fail-on must be one of: ${[...SEVERITIES, "none"].join(", ")}.\n`);
    return ExitCode.Failure;
  }
  const entries = auditDependencies(root, {
    production: flags.production === true,
    ...(dependencies.auditRunner ? { runner: dependencies.auditRunner } : {}),
  });
  if (flags.json === true) io.out(`${JSON.stringify(entries, null, 2)}\n`);
  else printAudit(entries, io);
  if (entries.some((entry) => entry.status === "unavailable")) return ExitCode.Failure;
  const blocking = failOn === "none" ? [] : advisoriesAtOrAbove(entries, failOn as Severity);
  return blocking.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}

function printRatchet(totals: Counts, comparison: Comparison, io: Output): void {
  for (const rule of RULES) io.out(`${rule}: ${String(totals[rule])}\n`);
  for (const { rule, baseline, current } of comparison.regressions) {
    io.out(`REGRESSION ${rule}: ${String(baseline)} -> ${String(current)}\n`);
  }
  for (const { rule, baseline, current } of comparison.improvements) {
    io.out(`improved ${rule}: ${String(baseline)} -> ${String(current)}\n`);
  }
}

/** Parse `--max-function-lines`; `undefined` when absent, `null` when invalid. */
function parseMaxLines(raw: string | undefined): number | undefined | null {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

function runRatchet(root: string, flags: Flags, io: Output): ExitCodeValue {
  const maxFunctionLines = parseMaxLines(flags["max-function-lines"]);
  if (maxFunctionLines === null) {
    io.err("--max-function-lines must be a positive integer.\n");
    return ExitCode.Failure;
  }
  const report = measureProject(root, {
    ...(flags.src ? { srcDirs: flags.src } : {}),
    ...(flags["long-function-dir"] ? { longFunctionDirs: flags["long-function-dir"] } : {}),
    ...(maxFunctionLines === undefined ? {} : { maxFunctionLines }),
  });
  const baselineFile = path.resolve(root, flags.baseline ?? ".guardrails-baseline.json");
  const baseline = readBaseline(baselineFile);
  if (baseline === null && flags.update !== true) {
    io.err(`No baseline at ${baselineFile}. Run with --update to create one.\n`);
    return ExitCode.Failure;
  }
  const comparison: Comparison = baseline === null
    ? { regressions: [], improvements: [] }
    : compareToBaseline(baseline, report.totals);
  if (flags.json === true) io.out(`${JSON.stringify({ totals: report.totals, ...comparison }, null, 2)}\n`);
  else printRatchet(report.totals, comparison, io);
  if (comparison.regressions.length > 0) return ExitCode.Findings;
  if (flags.update === true) {
    writeBaseline(baselineFile, report.totals);
    io.out(`Baseline written to ${baselineFile}.\n`);
  }
  return ExitCode.Ok;
}

type Command = (root: string, flags: Flags, io: Output, dependencies: Dependencies) => ExitCodeValue;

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
export function run(argv: readonly string[], io: Output, dependencies: Dependencies = {}): ExitCodeValue {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true });
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${USAGE}`);
    return ExitCode.Failure;
  }
  const [name, ...extra] = parsed.positionals;
  if (name === undefined || name === "help") {
    io.out(USAGE);
    return name === undefined ? ExitCode.Failure : ExitCode.Ok;
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (command === undefined || extra.length > 0) {
    io.err(`${command === undefined ? `Unknown command: ${name}` : `Unexpected argument: ${extra.join(" ")}`}\n\n${USAGE}`);
    return ExitCode.Failure;
  }
  return runCommand(command, parsed.values, io, dependencies);
}

/** Run one command against `--root`, turning thrown errors into exit code 2. */
function runCommand(command: Command, flags: Flags, io: Output, dependencies: Dependencies): ExitCodeValue {
  const root = path.resolve(flags.root ?? ".");
  if (!isDirectory(root)) {
    // A mistyped --root must not pass CI by scanning nothing.
    io.err(`Root directory not found: ${root}\n`);
    return ExitCode.Failure;
  }
  try {
    return command(root, flags, io, dependencies);
  } catch (error) {
    io.err(`${(error as Error).message}\n`);
    return ExitCode.Failure;
  }
}
