/**
 * SARIF 2.1.0 output for `secrets` and `ratchet`, the format GitHub code
 * scanning and most CI dashboards read. The CLI prints it for `--format sarif`.
 *
 * Mapping:
 * - `secrets`: one rule per secret kind, one result per finding, placed on the
 *   finding's file and line. A finding holds only file, line and kind, so no
 *   matched text can reach the log; this module never reads a scanned file.
 * - `ratchet`: one rule per smell, one result per regression (a count above
 *   the baseline), placed on the baseline file. The ratchet counts smells per
 *   file but keeps no line numbers, so a result names the rule and the counts,
 *   not a line.
 *
 * File paths and command arguments come from the scanned repository. Paths
 * become percent-encoded relative URIs, and only when they stay inside the
 * root; text in messages has control, bidi and invisible characters shown as
 * markers and lone surrogates replaced.
 *
 * @packageDocumentation
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
/** The SARIF version written. */
export const SARIF_VERSION = "2.1.0";
const SARIF_SCHEMA = "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";
const TOOL_NAME = "sovereign-repo-guardrails";
const REPO_URL = "https://github.com/ShatteredSovereign/sovereign-repo-guardrails";
const SRCROOT = "%SRCROOT%";
const FINGERPRINT_KEY = "sovereignRepoGuardrails/v1";
/** Longest piece of repository text (a path, an argument) put in a message. */
const MAX_TEXT = 300;
const SECRET_RULES = {
    "provider-key": { name: "ProviderKey", summary: "Text shaped like a provider API key or token" },
    "bearer-token": { name: "BearerToken", summary: "A Bearer credential" },
    "private-key": { name: "PrivateKey", summary: "A private-key block" },
    "env-assignment": { name: "EnvAssignment", summary: "A sensitive-looking name set to a real-looking value in a dotenv file" },
    "custom-rule": { name: "CustomRule", summary: "Text matched a custom secret rule" },
    "high-entropy": { name: "HighEntropy", summary: "High-entropy token shaped like a secret" },
};
const SECRET_HELP = "The finding names the file, line and kind only, never the matched text. " +
    "If the line holds a real credential, revoke it and remove it from git history; if it is a fixture, waive the line with guardrails:allow.";
const RATCHET_RULES = {
    emptyCatch: { name: "EmptyCatch", summary: "catch blocks with no statements" },
    requireInFunction: { name: "RequireInFunction", summary: "require() calls inside a function" },
    longFunction: { name: "LongFunction", summary: "Functions longer than the configured limit" },
    dangerousCall: { name: "DangerousCall", summary: "eval, new Function, process launches and page-injection sinks" },
};
const RATCHET_HELP = "The ratchet fails when a smell count rises above the committed baseline. Remove the new smells, or review and accept them before updating the baseline.";
/** Lone surrogates are not valid text and make `encodeURIComponent` throw. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/**
 * Characters that must not reach a viewer as themselves: C0 and C1 controls (ANSI escapes,
 * line breaks), DEL, bidi controls and marks, zero-width and other invisible format
 * characters, interlinear annotation marks, and the tag block.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point: they are replaced by markers.
const HIDDEN = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E0FFF}]/gu;
/** The package version, read from the package.json beside `dist/` (or `src/` in tests). */
function toolVersion() {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    // package.json always carries a version string; the type only records that it was parsed from JSON.
    return pkg.version;
}
/**
 * Untrusted text made safe to show: hidden characters as markers, cut to a limit, no lone surrogates.
 *
 * @param text - Text from the scanned repository.
 * @param max - Longest text kept, in UTF-16 units.
 */
export function cleanText(text, max = MAX_TEXT) {
    const shown = text.replace(HIDDEN, (ch) => marker(ch));
    const cut = shown.length > max ? shown.slice(0, max) + "..." : shown;
    return cut.replace(LONE_SURROGATE, "\uFFFD");
}
/** `<U+XXXX>` for a hidden character. */
function marker(ch) {
    return "<U+" + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") + ">";
}
/** SARIF message text treats a bracketed link as a related-location reference and a backslash as an escape, so a hostile name cannot forge one. */
function escapeMessage(text) {
    return text.replace(/[\\[\]]/g, (ch) => "\\" + ch);
}
/** A path or argument from the repository, cleaned and escaped for a message. */
function show(text) {
    return escapeMessage(cleanText(text));
}
function encodeSegment(segment) {
    return encodeURIComponent(segment.replace(LONE_SURROGATE, "\uFFFD")).replace(/[!'()*]/g, (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
}
/** True when `file` is an absolute path under POSIX, Windows or drive-letter rules. */
function isAbsoluteAnywhere(file, p) {
    return p.isAbsolute(file) || path.posix.isAbsolute(file) || path.win32.isAbsolute(file);
}
/**
 * `file` as a percent-encoded URI relative to `root`, or undefined when it is not
 * strictly inside the root. A path with a `..` segment, or an absolute path outside
 * the root, comes back undefined rather than as a traversal. Finding paths use `/`
 * on every system.
 *
 * @param file - A path from a finding or the command line.
 * @param root - The repository root.
 * @param p - Path rules for absolute paths; the host's by default.
 */
function escapesRoot(rel, p) {
    if (rel === "" || rel === ".." || isAbsoluteAnywhere(rel, p))
        return true;
    return rel.startsWith("../") || rel.startsWith("..\\");
}
/** Convert a finding path to a root-relative POSIX SARIF URI, or `undefined` if it escapes `root`. */
export function relativeUri(file, root, p = path) {
    if (file === "" || file.includes("\0") || file.split(/[\\/]/).includes(".."))
        return undefined;
    const rel = isAbsoluteAnywhere(file, p) ? p.relative(root, file) : file;
    if (escapesRoot(rel, p))
        return undefined;
    const parts = rel.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
    return parts.length === 0 ? undefined : parts.map(encodeSegment).join("/");
}
function fingerprint(parts) {
    return createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 32);
}
/** A physical location on `uri`, with a line when one is known. */
function physical(uri, line) {
    const region = line !== undefined && Number.isSafeInteger(line) && line >= 1 ? { region: { startLine: line } } : {};
    return { physicalLocation: { artifactLocation: { uri, uriBaseId: SRCROOT }, ...region } };
}
/**
 * The URI of `file` (a finding path, relative to the scan root or absolute) relative to the
 * URI base, or undefined when it is not inside the scan root or the scan root is not inside the base.
 */
function uriFor(file, options) {
    const p = options.pathApi ?? path;
    const inRoot = relativeUri(file, options.root, p);
    if (inRoot === undefined || options.uriBase === undefined)
        return inRoot;
    const prefix = relativeUri(options.root, options.uriBase, p);
    if (prefix !== undefined)
        return prefix + "/" + inRoot;
    // The scan root is the base itself: relativeUri rejects equal paths, which is the one case left.
    return p.resolve(options.root) === p.resolve(options.uriBase) ? inRoot : undefined;
}
/** The location for a path: the file when it is inside the root, otherwise a logical location naming the cleaned path. */
function locate(file, options, line) {
    const uri = uriFor(file, options);
    return uri === undefined ? { logicalLocations: [{ name: cleanText(file) }] } : physical(uri, line);
}
function rule({ id, text, help, level, tag }) {
    return {
        id,
        name: text.name,
        shortDescription: { text: text.summary },
        help: { text: help },
        helpUri: REPO_URL + "#" + (tag === "security" ? "secrets" : "ratchet"),
        defaultConfiguration: { level },
        properties: { tags: [tag] },
    };
}
/** Assemble a one-run log. */
function log(rules, results, args, properties) {
    return {
        $schema: SARIF_SCHEMA,
        version: SARIF_VERSION,
        runs: [
            {
                tool: { driver: { name: TOOL_NAME, version: toolVersion(), informationUri: REPO_URL, rules } },
                originalUriBaseIds: { [SRCROOT]: { description: { text: "The repository root the scan ran against." } } },
                invocations: [
                    {
                        executionSuccessful: true,
                        commandLine: [TOOL_NAME, ...args.map((arg) => cleanText(arg))].join(" "),
                        arguments: args.map((arg) => cleanText(arg)),
                        properties,
                    },
                ],
                results,
            },
        ],
    };
}
/** Counts how often each fingerprint base has been used, so identical findings stay distinct. */
class Occurrences {
    seen = new Map();
    /** `base:n`, where n counts earlier uses of the same base. */
    next(base) {
        const n = (this.seen.get(base) ?? 0) + 1;
        this.seen.set(base, n);
        return base + ":" + String(n);
    }
}
function secretProperties(finding) {
    const props = {};
    if (finding.commit !== undefined)
        props["commit"] = cleanText(finding.commit);
    if (finding.ruleId !== undefined)
        props["customRuleId"] = cleanText(finding.ruleId);
    return Object.keys(props).length > 0 ? props : undefined;
}
function secretResult(finding, rules, options, seen) {
    const ruleId = "secrets/" + finding.kind;
    const uri = uriFor(finding.file, options) ?? "";
    const properties = secretProperties(finding);
    return {
        ruleId,
        ruleIndex: rules.indexOf(finding.kind),
        level: "error",
        message: { text: SECRET_RULES[finding.kind].summary + " at " + show(finding.file) + ":" + String(finding.line) + ". The matched text is not shown." },
        locations: [locate(finding.file, options, finding.line)],
        partialFingerprints: { [FINGERPRINT_KEY]: seen.next(fingerprint([ruleId, uri, String(finding.line), finding.commit ?? "", finding.ruleId ?? ""])) },
        ...(properties !== undefined ? { properties } : {}),
    };
}
/**
 * A `secrets` scan as a SARIF 2.1.0 log.
 *
 * @param result - The scan result. Its findings hold no matched text.
 * @param options - Root, and the arguments to record.
 */
export function secretsToSarif(result, options) {
    const kinds = [...new Set(result.findings.map((finding) => finding.kind))];
    const seen = new Occurrences();
    return log(kinds.map((kind) => rule({ id: "secrets/" + kind, text: SECRET_RULES[kind], help: SECRET_HELP, level: "error", tag: "security" })), result.findings.map((finding) => secretResult(finding, kinds, options, seen)), options.args ?? [], { filesScanned: result.filesScanned, filesSkipped: result.filesSkipped, skippedByReason: result.skippedByReason });
}
/**
 * A `ratchet` run as a SARIF 2.1.0 log: one warning per regression, located on the baseline file.
 *
 * @param input - Totals and the comparison with the baseline.
 * @param options - Root.
 */
export function ratchetToSarif(input, options) {
    const rules = [...new Set(input.regressions.map((change) => change.rule))];
    return log(rules.map((name) => rule({ id: "ratchet/" + name, text: RATCHET_RULES[name], help: RATCHET_HELP, level: "warning", tag: "maintainability" })), input.regressions.map((change) => ({
        ruleId: "ratchet/" + change.rule,
        ruleIndex: rules.indexOf(change.rule),
        level: "warning",
        message: { text: change.rule + " rose from " + String(change.baseline) + " to " + String(change.current) + " (baseline " + show(input.baselineFile) + ")." },
        locations: [locate(input.baselineFile, options)],
        partialFingerprints: { [FINGERPRINT_KEY]: fingerprint(["ratchet/" + change.rule]) + ":1" },
        properties: { baseline: change.baseline, current: change.current },
    })), ["ratchet"], {
        totals: input.totals,
        improvements: input.improvements.map(({ rule: name, baseline, current }) => ({ rule: name, baseline, current })),
    });
}
/**
 * A log as JSON text, with a trailing newline.
 *
 * @param sarif - The log.
 */
export function formatSarif(sarif) {
    return JSON.stringify(sarif, null, 2) + "\n";
}
