/**
 * Dependency audit: runs `npm audit` for every lockfile in a repository and
 * summarises the result.
 *
 * @packageDocumentation
 */
/** Severities reported by npm, from least to most severe. */
export declare const SEVERITIES: readonly ["info", "low", "moderate", "high", "critical"];
/** One of {@link SEVERITIES}. */
export type Severity = (typeof SEVERITIES)[number];
/** How an advisory can be fixed. */
export type FixKind = 
/** No fix is published. */
"none"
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
export type AuditEntry = {
    /** Directory of the lockfile, relative to the root (`.` for the root). */
    directory: string;
    /** The audit ran. */
    status: "ok";
    /** Vulnerable packages, most severe first. */
    advisories: Advisory[];
} | {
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
export declare function npmInvocation(platform: NodeJS.Platform, comspec?: string): NpmInvocation;
/** Create a runner that executes `npm audit --json`. */
export declare function createNpmRunner(options?: NpmRunnerOptions): AuditRunner;
/**
 * Interpret the JSON printed by `npm audit --json`.
 *
 * @param stdout - The command's standard output.
 * @returns The advisories, or `{ reason }` when the output is not a usable audit report.
 */
export declare function parseAuditOutput(stdout: string): {
    advisories: Advisory[];
} | {
    reason: string;
};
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
export declare function auditDependencies(root: string, options?: AuditOptions): AuditEntry[];
/**
 * Advisories at or above a severity.
 *
 * @param entries - Results from {@link auditDependencies}.
 * @param threshold - The lowest severity to include.
 */
export declare function advisoriesAtOrAbove(entries: readonly AuditEntry[], threshold: Severity): Advisory[];
