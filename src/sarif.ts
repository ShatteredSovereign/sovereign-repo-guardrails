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
import type { Change } from "./ratchet/baseline.js";
import type { Counts, Rule } from "./ratchet/measure.js";
import type { SecretKind } from "./secrets/patterns.js";
import type { ScanResult, SecretFinding } from "./secrets/scan.js";

/** One path implementation, so tests can exercise Windows and POSIX rules on any system. */
type PathApi = typeof path.posix;

/** Options shared by both serializers. */
export interface SarifOptions {
  /** Repository root the file paths are relative to. */
  root: string;
  /** Path rules for `root` and absolute paths; the host's by default. */
  pathApi?: PathApi;
  /**
   * Folder the emitted URIs are relative to, when it differs from the scan root: the repository
   * root in CI, when the scan root is a sub-folder of it. Must contain the scan root.
   */
  uriBase?: string;
}

/** Options for {@link secretsToSarif}. */
export interface SecretsSarifOptions extends SarifOptions {
  /** Command arguments to record in the invocation, without `--format` or `--json`. Default: none. */
  args?: readonly string[];
}

/** A ratchet run, as the CLI computed it. */
export interface RatchetSarifInput {
  /** Current totals per rule. */
  totals: Counts;
  /** Rules whose count rose above the baseline. */
  regressions: readonly Change[];
  /** Rules whose count fell below the baseline. */
  improvements: readonly Change[];
  /** Baseline file path as given on the command line or resolved; may be absolute. */
  baselineFile: string;
}

/** A SARIF 2.1.0 log. */
export interface SarifLog {
  /** The schema the log follows. */
  $schema: string;
  /** SARIF version, always `2.1.0`. */
  version: "2.1.0";
  /** Exactly one run. */
  runs: unknown[];
}

/** The SARIF version written. */
export const SARIF_VERSION = "2.1.0";

const SARIF_SCHEMA = "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";
const TOOL_NAME = "sovereign-repo-guardrails";
const REPO_URL = "https://github.com/ShatteredSovereign/sovereign-repo-guardrails";
const SRCROOT = "%SRCROOT%";
const FINGERPRINT_KEY = "sovereignRepoGuardrails/v1";

/** Longest piece of repository text (a path, an argument) put in a message. */
const MAX_TEXT = 300;

const SECRET_RULES: Readonly<Record<SecretKind, RuleText>> = {
  "provider-key": { name: "ProviderKey", summary: "Text shaped like a provider API key or token" },
  "bearer-token": { name: "BearerToken", summary: "A Bearer credential" },
  "private-key": { name: "PrivateKey", summary: "A private-key block" },
  "env-assignment": { name: "EnvAssignment", summary: "A sensitive-looking name set to a real-looking value in a dotenv file" },
  "custom-rule": { name: "CustomRule", summary: "Text matched a custom secret rule" },
  "high-entropy": { name: "HighEntropy", summary: "High-entropy token shaped like a secret" },
};

const SECRET_HELP =
  "The finding names the file, line and kind only, never the matched text. " +
  "If the line holds a real credential, revoke it and remove it from git history; if it is a fixture, waive the line with guardrails:allow.";

const RATCHET_RULES: Readonly<Record<Rule, RuleText>> = {
  emptyCatch: { name: "EmptyCatch", summary: "catch blocks with no statements" },
  requireInFunction: { name: "RequireInFunction", summary: "require() calls inside a function" },
  longFunction: { name: "LongFunction", summary: "Functions longer than the configured limit" },
  dangerousCall: { name: "DangerousCall", summary: "eval, new Function, process launches and page-injection sinks" },
};

const RATCHET_HELP =
  "The ratchet fails when a smell count rises above the committed baseline. Remove the new smells, or review and accept them before updating the baseline.";

interface RuleText {
  name: string;
  summary: string;
}

interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  help: { text: string };
  helpUri: string;
  defaultConfiguration: { level: "error" | "warning" };
  properties: { tags: string[] };
}

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: "error" | "warning";
  message: { text: string };
  locations: unknown[];
  partialFingerprints: Record<string, string>;
  properties?: Record<string, number | string>;
}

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
function toolVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: unknown };
  // package.json always carries a version string; the type only records that it was parsed from JSON.
  return pkg.version as string;
}

/**
 * Untrusted text made safe to show: hidden characters as markers, cut to a limit, no lone surrogates.
 *
 * @param text - Text from the scanned repository.
 * @param max - Longest text kept, in UTF-16 units.
 */
export function cleanText(text: string, max = MAX_TEXT): string {
  const shown = text.replace(HIDDEN, (ch) => marker(ch));
  const cut = shown.length > max ? shown.slice(0, max) + "..." : shown;
  return cut.replace(LONE_SURROGATE, "\uFFFD");
}

/** `<U+XXXX>` for a hidden character. */
function marker(ch: string): string {
  return "<U+" + (ch.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, "0") + ">";
}

/** SARIF message text treats a bracketed link as a related-location reference and a backslash as an escape, so a hostile name cannot forge one. */
function escapeMessage(text: string): string {
  return text.replace(/[\\[\]]/g, (ch) => "\\" + ch);
}

/** A path or argument from the repository, cleaned and escaped for a message. */
function show(text: string): string {
  return escapeMessage(cleanText(text));
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment.replace(LONE_SURROGATE, "\uFFFD")).replace(/[!'()*]/g, (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
}

/** True when `file` is an absolute path under POSIX, Windows or drive-letter rules. */
function isAbsoluteAnywhere(file: string, p: PathApi): boolean {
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
function escapesRoot(rel: string, p: PathApi): boolean {
  if (rel === "" || rel === ".." || isAbsoluteAnywhere(rel, p)) return true;
  return rel.startsWith("../") || rel.startsWith("..\\");
}

/** Convert a finding path to a root-relative POSIX SARIF URI, or `undefined` if it escapes `root`. */
export function relativeUri(file: string, root: string, p: PathApi = path): string | undefined {
  if (file === "" || file.includes("\0") || file.split(/[\\/]/).includes("..")) return undefined;
  const rel = isAbsoluteAnywhere(file, p) ? p.relative(root, file) : file;
  if (escapesRoot(rel, p)) return undefined;
  const parts = rel.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
  return parts.length === 0 ? undefined : parts.map(encodeSegment).join("/");
}

function fingerprint(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 32);
}

/** A physical location on `uri`, with a line when one is known. */
function physical(uri: string, line?: number): unknown {
  const region = line !== undefined && Number.isSafeInteger(line) && line >= 1 ? { region: { startLine: line } } : {};
  return { physicalLocation: { artifactLocation: { uri, uriBaseId: SRCROOT }, ...region } };
}

/**
 * The URI of `file` (a finding path, relative to the scan root or absolute) relative to the
 * URI base, or undefined when it is not inside the scan root or the scan root is not inside the base.
 */
function uriFor(file: string, options: SarifOptions): string | undefined {
  const p = options.pathApi ?? path;
  const inRoot = relativeUri(file, options.root, p);
  if (inRoot === undefined || options.uriBase === undefined) return inRoot;
  const prefix = relativeUri(options.root, options.uriBase, p);
  if (prefix !== undefined) return prefix + "/" + inRoot;
  // The scan root is the base itself: relativeUri rejects equal paths, which is the one case left.
  return p.resolve(options.root) === p.resolve(options.uriBase) ? inRoot : undefined;
}

/** The location for a path: the file when it is inside the root, otherwise a logical location naming the cleaned path. */
function locate(file: string, options: SarifOptions, line?: number): unknown {
  const uri = uriFor(file, options);
  return uri === undefined ? { logicalLocations: [{ name: cleanText(file) }] } : physical(uri, line);
}

interface RuleSpec {
  readonly id: string;
  readonly text: RuleText;
  readonly help: string;
  readonly level: "error" | "warning";
  readonly tag: string;
}

function rule({ id, text, help, level, tag }: RuleSpec): SarifRule {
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
function log(rules: SarifRule[], results: SarifResult[], args: readonly string[], properties: Record<string, unknown>): SarifLog {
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
  private readonly seen = new Map<string, number>();

  /** `base:n`, where n counts earlier uses of the same base. */
  next(base: string): string {
    const n = (this.seen.get(base) ?? 0) + 1;
    this.seen.set(base, n);
    return base + ":" + String(n);
  }
}

function secretProperties(finding: SecretFinding): Record<string, string> | undefined {
  const props: Record<string, string> = {};
  if (finding.commit !== undefined) props["commit"] = cleanText(finding.commit);
  if (finding.ruleId !== undefined) props["customRuleId"] = cleanText(finding.ruleId);
  return Object.keys(props).length > 0 ? props : undefined;
}

function secretResult(finding: SecretFinding, rules: readonly SecretKind[], options: SarifOptions, seen: Occurrences): SarifResult {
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
export function secretsToSarif(result: ScanResult, options: SecretsSarifOptions): SarifLog {
  const kinds = [...new Set(result.findings.map((finding) => finding.kind))];
  const seen = new Occurrences();
  return log(
    kinds.map((kind) => rule({ id: "secrets/" + kind, text: SECRET_RULES[kind], help: SECRET_HELP, level: "error", tag: "security" })),
    result.findings.map((finding) => secretResult(finding, kinds, options, seen)),
    options.args ?? [],
    { filesScanned: result.filesScanned, filesSkipped: result.filesSkipped, skippedByReason: result.skippedByReason },
  );
}

/**
 * A `ratchet` run as a SARIF 2.1.0 log: one warning per regression, located on the baseline file.
 *
 * @param input - Totals and the comparison with the baseline.
 * @param options - Root.
 */
export function ratchetToSarif(input: RatchetSarifInput, options: SarifOptions): SarifLog {
  const rules = [...new Set(input.regressions.map((change) => change.rule))];
  return log(
    rules.map((name) => rule({ id: "ratchet/" + name, text: RATCHET_RULES[name], help: RATCHET_HELP, level: "warning", tag: "maintainability" })),
    input.regressions.map((change) => ({
      ruleId: "ratchet/" + change.rule,
      ruleIndex: rules.indexOf(change.rule),
      level: "warning" as const,
      message: { text: change.rule + " rose from " + String(change.baseline) + " to " + String(change.current) + " (baseline " + show(input.baselineFile) + ")." },
      locations: [locate(input.baselineFile, options)],
      partialFingerprints: { [FINGERPRINT_KEY]: fingerprint(["ratchet/" + change.rule]) + ":1" },
      properties: { baseline: change.baseline, current: change.current },
    })),
    ["ratchet"],
    {
      totals: input.totals,
      improvements: input.improvements.map(({ rule: name, baseline, current }) => ({ rule: name, baseline, current })),
    },
  );
}

/**
 * A log as JSON text, with a trailing newline.
 *
 * @param sarif - The log.
 */
export function formatSarif(sarif: SarifLog): string {
  return JSON.stringify(sarif, null, 2) + "\n";
}
