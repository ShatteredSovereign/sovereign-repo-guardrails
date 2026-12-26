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
export const SEVERITIES = ["info", "low", "moderate", "high", "critical"];
const DEFAULT_AUDIT_TIMEOUT_MS = 60_000;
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
export function npmInvocation(platform, comspec) {
    if (platform === "win32")
        return { command: comspec ?? "cmd.exe", prefixArgs: ["/d", "/s", "/c", "npm"] };
    return { command: "npm", prefixArgs: [] };
}
/** Create a runner that executes `npm audit --json`. */
export function createNpmRunner(options = {}) {
    const base = npmInvocation(process.platform, options.comspec);
    const command = options.command ?? base.command;
    const prefixArgs = options.prefixArgs ?? (options.command === undefined ? base.prefixArgs : []);
    return (directory, production) => {
        const args = [...prefixArgs, "audit", "--json", ...(production ? ["--omit=dev"] : [])];
        const result = spawnSync(command, args, { cwd: directory, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: options.timeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS });
        return result.error ? { stdout: "", error: result.error.message } : { stdout: result.stdout };
    };
}
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isSeverity = (value) => SEVERITIES.includes(value);
function fixKind(fixAvailable) {
    if (isRecord(fixAvailable))
        return fixAvailable["isSemVerMajor"] === true ? "breaking" : "compatible";
    return fixAvailable === true ? "compatible" : "none";
}
/**
 * Interpret the JSON printed by `npm audit --json`.
 *
 * @param stdout - The command's standard output.
 * @returns The advisories, or `{ reason }` when the output is not a usable audit report.
 */
export function parseAuditOutput(stdout) {
    let report;
    try {
        report = parseJsonSafe(stdout, "npm audit output");
    }
    catch {
        return { reason: "npm audit did not print JSON" };
    }
    if (!isRecord(report))
        return { reason: "npm audit printed an unexpected document" };
    const failure = report["error"];
    if (isRecord(failure)) {
        // npm leaves `summary` empty for network failures and puts the cause in `message`.
        const summary = failure["summary"];
        const message = report["message"];
        if (typeof summary === "string" && summary !== "")
            return { reason: summary };
        return { reason: typeof message === "string" && message !== "" ? message : "npm audit reported an error" };
    }
    const vulnerabilities = report["vulnerabilities"];
    if (!isRecord(vulnerabilities))
        return { reason: "npm audit printed no vulnerability list" };
    const advisories = [];
    for (const [key, value] of Object.entries(vulnerabilities)) {
        const entry = value;
        if (!isSeverity(entry.severity))
            continue;
        advisories.push({
            name: typeof entry.name === "string" ? entry.name : key,
            severity: entry.severity,
            direct: entry.isDirect === true,
            fix: fixKind(entry.fixAvailable),
        });
    }
    advisories.sort((a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity) || a.name.localeCompare(b.name));
    return { advisories };
}
/**
 * Audit every `package-lock.json` under `root` (outside `node_modules`).
 *
 * @param root - The repository root.
 * @param options - Audit options.
 * @returns One entry per lockfile directory, in path order.
 */
export function auditDependencies(root, options = {}) {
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
export function advisoriesAtOrAbove(entries, threshold) {
    const floor = SEVERITIES.indexOf(threshold);
    return entries.flatMap((entry) => entry.advisories).filter((advisory) => SEVERITIES.indexOf(advisory.severity) >= floor);
}
