/**
 * CLI formatting and option parsing for the `secrets` command.
 *
 * @packageDocumentation
 */
import path from "node:path";
import { formatSarif, secretsToSarif } from "./sarif.js";
import { SKIP_REASONS } from "./secrets/read.js";
import { isScanIncomplete, scanSecrets } from "./secrets/scan.js";
import { ExitCode } from "./types.js";
const plural = (count, noun) => `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
/** "0 skipped", or "3 skipped: 2 binary, 1 symlink". */
function skipSummary(result) {
    const parts = SKIP_REASONS.filter((reason) => result.skippedByReason[reason] > 0).map((reason) => `${String(result.skippedByReason[reason])} ${reason}`);
    return parts.length === 0 ? "0 skipped" : `${String(result.filesSkipped)} skipped: ${parts.join(", ")}`;
}
function incompleteBreakdown(result) {
    const parts = [];
    if (result.skippedByReason.unreadable > 0)
        parts.push(`${String(result.skippedByReason.unreadable)} unreadable`);
    if (result.skippedByReason["too-large"] > 0)
        parts.push(`${String(result.skippedByReason["too-large"])} too-large`);
    return parts.join(", ");
}
function printIncompleteScan(result, write) {
    const count = result.skippedByReason.unreadable + result.skippedByReason["too-large"];
    write(`INCOMPLETE SCAN: ${plural(count, "candidate file")} could not be scanned (${incompleteBreakdown(result)}):\n`);
    for (const item of result.incompleteFiles)
        write(`  ${item.reason}  ${item.file}\n`);
}
function formatFindingLine(finding) {
    const prefix = finding.commit !== undefined ? `${finding.commit.slice(0, 7)}  ` : "";
    const suffix = finding.ruleId !== undefined ? ` (${finding.ruleId})` : "";
    return `${prefix}${finding.file}:${String(finding.line)}  ${finding.kind}${suffix}\n`;
}
function printSecretsText(result, io) {
    for (const finding of result.findings)
        io.out(formatFindingLine(finding));
    io.out(`${plural(result.findings.length, "finding")} in ${plural(result.filesScanned, "file")} scanned (${skipSummary(result)}).\n`);
    if (result.historyTruncated === true) {
        io.out(`History scan capped at ${String(result.commitsScanned)} commits (use --max-commits to scan deeper).\n`);
    }
    if (isScanIncomplete(result))
        printIncompleteScan(result, io.out);
}
function secretsSarifArgs(flags) {
    const args = ["secrets"];
    if (flags.all === true)
        args.push("--all");
    if (flags.staged === true)
        args.push("--staged");
    if (flags.history === true)
        args.push("--history");
    if (flags.base !== undefined)
        args.push("--base", flags.base);
    if (flags.rules !== undefined)
        args.push("--rules", flags.rules);
    if (flags.entropy === true)
        args.push("--entropy");
    return args;
}
function parseOptionalNumber(raw, flagName) {
    if (raw === undefined)
        return undefined;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed))
        throw new Error(`Invalid ${flagName} value: ${raw}`);
    return parsed;
}
function buildScanOptions(flags) {
    const maxCommits = parseOptionalNumber(flags["max-commits"], "--max-commits");
    const entropyThreshold = parseOptionalNumber(flags["entropy-threshold"], "--entropy-threshold");
    const options = { all: flags.all === true, staged: flags.staged === true, history: flags.history === true };
    if (maxCommits !== undefined)
        options.maxCommits = maxCommits;
    if (flags.base !== undefined)
        options.base = flags.base;
    if (flags.rules !== undefined)
        options.rulesPath = path.resolve(flags.rules);
    if (flags.entropy === true)
        options.entropy = true;
    if (entropyThreshold !== undefined)
        options.entropyThreshold = entropyThreshold;
    return options;
}
function emitSarif(result, root, flags, io) {
    const uriBase = flags["sarif-root"] !== undefined ? { uriBase: path.resolve(flags["sarif-root"]) } : {};
    io.out(formatSarif(secretsToSarif(result, { root, args: secretsSarifArgs(flags), ...uriBase })));
    if (isScanIncomplete(result))
        printIncompleteScan(result, io.err);
}
/** Execute the `secrets` CLI subcommand and format its output. */
export function runSecretsCommand(root, flags, io, format) {
    const result = scanSecrets(root, buildScanOptions(flags));
    if (format === "sarif")
        emitSarif(result, root, flags, io);
    else if (format === "json")
        io.out(`${JSON.stringify(result, null, 2)}\n`);
    else
        printSecretsText(result, io);
    if (isScanIncomplete(result))
        return ExitCode.Failure;
    return result.findings.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}
