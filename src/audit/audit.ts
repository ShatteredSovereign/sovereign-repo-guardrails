/**
 * Dependency audit: runs `npm audit` for every lockfile in a repository and
 * summarises the result.
 *
 * @packageDocumentation
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { listFiles } from "../files.js";
import { parseJsonSafe } from "../jsonSafe.js";

/** Severities reported by npm, from least to most severe. */
export const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;

/** One of {@link SEVERITIES}. */
export type Severity = (typeof SEVERITIES)[number];

/** How an advisory can be fixed. */
export type FixKind =
  /** No fix is published. */
  | "none"
  /** `npm audit fix` resolves it without a breaking change. */
  | "compatible"
  /** The fix is a semver-major upgrade of a dependency. */
  | "breaking";

/** A vulnerable package. */
export interface Advisory {
  /** The vulnerable package. */
  name: string;
  /** The advisory severity. */
  severity: Severity;
  /** True when the project depends on the package directly. */
  direct: boolean;
  /** How it can be fixed. */
  fix: FixKind;
}

/** The audit result for one lockfile directory. */
export type AuditEntry =
  | {
      /** Directory of the lockfile, relative to the root (`.` for the root). */
      directory: string;
      /** The audit ran. */
      status: "ok";
      /** Vulnerable packages, most severe first. */
      advisories: Advisory[];
    }
  | {
      /** Directory of the lockfile, relative to the root (`.` for the root). */
      directory: string;
      /** The audit could not run or its output was unreadable. */
      status: "unavailable";
      /** Why the audit was unavailable. */
      reason: string;
      /** Always empty. */
      advisories: Advisory[];
    };

/** The raw result of running the audit command in a directory. */
export interface RunnerResult {
  /** Standard output of `npm audit --json`. */
  stdout: string;
  /** Set when the process could not be started. */
  error?: string;
}

/** Runs the audit in `directory`. Injected so the parsing is testable without a network. */
export type AuditRunner = (directory: string, production: boolean) => RunnerResult;

/** Options for {@link createNpmRunner}. */
export interface NpmRunnerOptions {
  /** The executable. Default: npm, started as {@link npmInvocation} says. */
  command?: string;
  /** Arguments placed before `audit`. Default: none when `command` is given, else those of {@link npmInvocation}. */
  prefixArgs?: readonly string[];
  /** Command interpreter on Windows (e.g. ComSpec). Default: `cmd.exe`. */
  comspec?: string;
  /** Maximum milliseconds to wait for `npm audit`. Default: 60000. */
  timeoutMs?: number;
}

const DEFAULT_AUDIT_TIMEOUT_MS = 60_000;

/** A program and the arguments that put it in front of `npm`. */
export interface NpmInvocation {
  /** The program to start. */
  command: string;
  /** Arguments that make `command` run npm; the audit arguments follow them. */
  prefixArgs: readonly string[];
}

/**
 * How to start npm on a platform.
 *
 * On Windows npm is a `.cmd` shim, and Node refuses to start one directly
 * (`spawnSync npm.cmd EINVAL`), so it is run through the command interpreter. The
 * arguments that follow are fixed strings; nothing from the repository reaches
 * the command line, so no quoting is involved.
 *
 * @param platform - The operating system, as `process.platform` reports it.
 * @param comspec - The command interpreter on Windows (the `ComSpec` variable). Default: `cmd.exe`.
 */
export function npmInvocation(platform: NodeJS.Platform, comspec?: string): NpmInvocation {
  if (platform === "win32") return { command: comspec ?? "cmd.exe", prefixArgs: ["/d", "/s", "/c", "npm"] };
  return { command: "npm", prefixArgs: [] };
}

/** Create a runner that executes `npm audit --json`. */
export function createNpmRunner(options: NpmRunnerOptions = {}): AuditRunner {
  const base = npmInvocation(process.platform, options.comspec);
  const command = options.command ?? base.command;
  const prefixArgs = options.prefixArgs ?? (options.command === undefined ? base.prefixArgs : []);
  return (directory, production) => {
    const args = [...prefixArgs, "audit", "--json", ...(production ? ["--omit=dev"] : [])];
    const result = spawnSync(command, args, { cwd: directory, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: options.timeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS });
    return result.error ? { stdout: "", error: result.error.message } : { stdout: result.stdout };
  };
}

interface NpmVulnerability {
  name?: unknown;
  severity?: unknown;
  isDirect?: unknown;
  fixAvailable?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSeverity = (value: unknown): value is Severity => SEVERITIES.includes(value as Severity);

function fixKind(fixAvailable: unknown): FixKind {
  if (isRecord(fixAvailable)) return fixAvailable["isSemVerMajor"] === true ? "breaking" : "compatible";
  return fixAvailable === true ? "compatible" : "none";
}

/**
 * Interpret the JSON printed by `npm audit --json`.
 *
 * @param stdout - The command's standard output.
 * @returns The advisories, or `{ reason }` when the output is not a usable audit report.
 */
export function parseAuditOutput(stdout: string): { advisories: Advisory[] } | { reason: string } {
  let report: unknown;
  try {
    report = parseJsonSafe(stdout, "npm audit output");
  } catch {
    return { reason: "npm audit did not print JSON" };
  }
  if (!isRecord(report)) return { reason: "npm audit printed an unexpected document" };
  const failure = report["error"];
  if (isRecord(failure)) {
    // npm leaves `summary` empty for network failures and puts the cause in `message`.
    const summary = failure["summary"];
    const message = report["message"];
    if (typeof summary === "string" && summary !== "") return { reason: summary };
    return { reason: typeof message === "string" && message !== "" ? message : "npm audit reported an error" };
  }
  const vulnerabilities = report["vulnerabilities"];
  if (!isRecord(vulnerabilities)) return { reason: "npm audit printed no vulnerability list" };
  const advisories: Advisory[] = [];
  for (const [key, value] of Object.entries(vulnerabilities)) {
    const entry = value as NpmVulnerability;
    if (!isSeverity(entry.severity)) continue;
    advisories.push({
      name: typeof entry.name === "string" ? entry.name : key,
      severity: entry.severity,
      direct: entry.isDirect === true,
      fix: fixKind(entry.fixAvailable),
    });
  }
  advisories.sort(
    (a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity) || a.name.localeCompare(b.name),
  );
  return { advisories };
}

/** Options for {@link auditDependencies}. */
export interface AuditOptions {
  /** Ignore devDependencies. */
  production?: boolean;
  /** How to run the audit. Default: {@link createNpmRunner}. */
  runner?: AuditRunner;
}

/**
 * Audit every `package-lock.json` under `root` (outside `node_modules`).
 *
 * @param root - The repository root.
 * @param options - Audit options.
 * @returns One entry per lockfile directory, in path order.
 */
export function auditDependencies(root: string, options: AuditOptions = {}): AuditEntry[] {
  const runner = options.runner ?? createNpmRunner();
  const lockfiles = listFiles(root, root).filter((file) => path.posix.basename(file) === "package-lock.json");
  return lockfiles.map((lockfile) => {
    const directory = path.posix.dirname(lockfile);
    const ran = runner(path.join(root, directory), options.production === true);
    if (ran.error !== undefined) {
      return { directory, status: "unavailable", reason: ran.error, advisories: [] };
    }
    const parsed = parseAuditOutput(ran.stdout);
    return "reason" in parsed
      ? { directory, status: "unavailable", reason: parsed.reason, advisories: [] }
      : { directory, status: "ok", advisories: parsed.advisories };
  });
}

/**
 * Advisories at or above a severity.
 *
 * @param entries - Results from {@link auditDependencies}.
 * @param threshold - The lowest severity to include.
 */
export function advisoriesAtOrAbove(entries: readonly AuditEntry[], threshold: Severity): Advisory[] {
  const floor = SEVERITIES.indexOf(threshold);
  return entries.flatMap((entry) => entry.advisories).filter((advisory) => SEVERITIES.indexOf(advisory.severity) >= floor);
}
