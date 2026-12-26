/**
 * Manual update check against the npm registry.
 *
 * It runs only when the user asks for it with the `check-update` command. Nothing calls it on
 * startup, in the background, or from any other command. The request is one read-only
 * HTTPS GET of the registry's `latest` manifest, with a time limit, and nothing is sent
 * beyond the package name that is already public in the URL.
 *
 * @packageDocumentation
 */
import { parseJsonSafe } from "./jsonSafe.js";
/** Exit code: the check ran (up to date, update available, or not published). */
export const CHECK_UPDATE_OK = 0;
/** Exit code: the registry could not be checked. */
export const CHECK_UPDATE_FAILED = 2;
/** Exit code: the command line was wrong. */
export const CHECK_UPDATE_USAGE = 2;
/** Time limit for the registry request, in milliseconds. */
export const CHECK_UPDATE_TIMEOUT_MS = 5000;
/** Largest registry response read, in bytes. A `latest` manifest is a few kilobytes. */
const MAX_RESPONSE_BYTES = 1024 * 1024;
/** Longest version string accepted, so a hostile response cannot make parsing expensive. */
const MAX_VERSION_LENGTH = 256;
const CORE_NUMBER = /^(?:0|[1-9][0-9]*)$/;
const IDENTIFIER = /^[0-9A-Za-z-]+$/;
/** npm package names: lowercase, optionally scoped, URL-safe. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
/** The three core numbers, or undefined when the core is not three plain numbers. */
function parseCore(core) {
    const parts = core.split(".");
    const [major, minor, patch] = parts;
    if (parts.length !== 3 || major === undefined || minor === undefined || patch === undefined)
        return undefined;
    return parts.every((part) => CORE_NUMBER.test(part)) ? [major, minor, patch] : undefined;
}
/** The version without its build metadata, or undefined when that metadata is malformed. */
function stripBuild(text) {
    const plus = text.indexOf("+");
    if (plus === -1)
        return text;
    return validIdentifiers(text.slice(plus + 1), false) ? text.slice(0, plus) : undefined;
}
/**
 * Parse a semantic version (semver.org 2.0.0), or return undefined when it is not one.
 *
 * @param text - Version string, for example `1.2.3` or `1.2.3-rc.1+build`.
 */
function splitPrerelease(text) {
    const dash = text.indexOf("-");
    if (dash === -1)
        return { core: text, pre: [] };
    const preText = text.slice(dash + 1);
    return validIdentifiers(preText, true) ? { core: text.slice(0, dash), pre: preText.split(".") } : undefined;
}
/** Parse a semantic version (semver.org 2.0.0), or return `undefined` when invalid. */
export function parseSemVer(text) {
    if (text.length === 0 || text.length > MAX_VERSION_LENGTH)
        return undefined;
    const withoutBuild = stripBuild(text);
    const split = withoutBuild === undefined ? undefined : splitPrerelease(withoutBuild);
    const parsedCore = split === undefined ? undefined : parseCore(split.core);
    if (split === undefined || parsedCore === undefined)
        return undefined;
    return { major: parsedCore[0], minor: parsedCore[1], patch: parsedCore[2], pre: split.pre };
}
/** Dot-separated identifiers; numeric prerelease identifiers may not have leading zeros. */
function validIdentifiers(text, prerelease) {
    return text.split(".").every((id) => {
        if (!IDENTIFIER.test(id))
            return false;
        const numeric = /^[0-9]+$/.test(id);
        return !(prerelease && numeric && id.length > 1 && id.startsWith("0"));
    });
}
/** Compare two strings of digits by numeric value. */
function compareDigits(a, b) {
    if (a.length !== b.length)
        return a.length < b.length ? -1 : 1;
    if (a === b)
        return 0;
    return a < b ? -1 : 1;
}
function comparePreIdentifier(a, b) {
    const aNumeric = /^[0-9]+$/.test(a);
    const bNumeric = /^[0-9]+$/.test(b);
    if (aNumeric && bNumeric)
        return compareDigits(a, b);
    if (aNumeric !== bNumeric)
        return aNumeric ? -1 : 1;
    if (a === b)
        return 0;
    return a < b ? -1 : 1;
}
function compareEmptyPre(aLen, bLen) {
    if (aLen !== 0 && bLen !== 0)
        return undefined;
    if (aLen === bLen)
        return 0;
    return aLen === 0 ? 1 : -1;
}
function comparePre(a, b) {
    const emptyOrder = compareEmptyPre(a.length, b.length);
    if (emptyOrder !== undefined)
        return emptyOrder;
    const limit = Math.min(a.length, b.length);
    for (let i = 0; i < limit; i += 1) {
        const order = comparePreIdentifier(String(a[i]), String(b[i]));
        if (order !== 0)
            return order;
    }
    return Math.sign(a.length - b.length);
}
/**
 * Compare two parsed versions by precedence. Build metadata is ignored, as the semver rules require.
 *
 * @returns Negative when `a` is older, 0 when equal, positive when `a` is newer.
 */
export function compareSemVer(a, b) {
    const major = compareDigits(a.major, b.major);
    if (major !== 0)
        return major;
    const minor = compareDigits(a.minor, b.minor);
    if (minor !== 0)
        return minor;
    const patch = compareDigits(a.patch, b.patch);
    if (patch !== 0)
        return patch;
    return comparePre(a.pre, b.pre);
}
/** The registry URL for a package's `latest` manifest. */
export function registryLatestUrl(name) {
    const encoded = name.startsWith("@") ? "@" + encodeURIComponent(name.slice(1)) : encodeURIComponent(name);
    return "https://registry.npmjs.org/" + encoded + "/latest";
}
function failure(pkg, error, latestVersion = null) {
    return { package: pkg.name, currentVersion: pkg.version, latestVersion, updateAvailable: false, status: "error", error };
}
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const MAX_NPM_PACKAGE_NAME_LENGTH = 214;
const MAX_ERROR_DETAIL_CHARS = 200;
const defaultFetcher = (url, init) => fetch(url, { ...init, signal: init.signal });
/** Read a response body, refusing one larger than the limit. */
async function readBody(response) {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES ? undefined : text;
}
/** The `version` field of a registry manifest, or a description of why it is unusable. */
function manifestVersion(body) {
    let parsed;
    try {
        parsed = parseJsonSafe(body, "npm registry response");
    }
    catch {
        return { problem: "the npm registry returned invalid JSON" };
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
        return { problem: "the npm registry returned an unexpected response" };
    const version = parsed.version;
    const semver = typeof version === "string" ? parseSemVer(version) : undefined;
    if (typeof version !== "string" || semver === undefined)
        return { problem: "the npm registry returned no valid version" };
    return { version, parsed: semver };
}
/** One GET with a time limit. Errors become a description, never a thrown exception. */
async function readRegistryResponse(response) {
    if (response.status !== HTTP_OK)
        return { status: response.status };
    const body = await readBody(response);
    return body === undefined ? { problem: "the npm registry response was too large" } : { body };
}
function fetchProblem(error, aborted, timeoutMs) {
    if (aborted)
        return { problem: "the npm registry did not answer within " + String(timeoutMs / 1000) + " seconds" };
    return { problem: "could not reach the npm registry (" + describeError(error) + ")" };
}
async function fetchLatest(pkg, options) {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? CHECK_UPDATE_TIMEOUT_MS;
    const timer = setTimeout(() => { controller.abort(); }, timeoutMs);
    try {
        const fetcher = options.fetcher ?? defaultFetcher;
        const response = await fetcher(registryLatestUrl(pkg.name), { method: "GET", signal: controller.signal, headers: { accept: "application/json" }, redirect: "error" });
        return await readRegistryResponse(response);
    }
    catch (error) {
        return fetchProblem(error, controller.signal.aborted, timeoutMs);
    }
    finally {
        clearTimeout(timer);
    }
}
/** A short, single-line reason from an error, without a stack trace. */
function describeError(error) {
    if (!(error instanceof Error))
        return "network error";
    const cause = error.cause;
    const detail = cause instanceof Error && cause.message !== "" ? cause.message : error.message;
    const line = detail.split("\n", 1).join("");
    return line === "" ? "network error" : line.slice(0, MAX_ERROR_DETAIL_CHARS);
}
/**
 * Ask the npm registry once whether a newer version is published. Never throws.
 *
 * @param pkg - Package name and installed version.
 * @param options - Replaceable HTTP client and time limit.
 */
function statusResult(pkg, status) {
    if (status === HTTP_NOT_FOUND) {
        return { package: pkg.name, currentVersion: pkg.version, latestVersion: null, updateAvailable: false, status: "unpublished" };
    }
    return failure(pkg, "the npm registry answered with HTTP " + String(status));
}
function versionResult(pkg, current, latest) {
    if (compareSemVer(latest.parsed, current) > 0) {
        return { package: pkg.name, currentVersion: pkg.version, latestVersion: latest.version, updateAvailable: true, status: "update-available", upgradeCommand: "npm install -g " + pkg.name + "@latest" };
    }
    return { package: pkg.name, currentVersion: pkg.version, latestVersion: latest.version, updateAvailable: false, status: "up-to-date" };
}
/** Query the npm registry once for a newer published version without throwing. */
export async function checkForUpdate(pkg, options = {}) {
    const current = parseSemVer(pkg.version);
    if (current === undefined)
        return failure(pkg, "the installed version " + JSON.stringify(pkg.version) + " is not a semantic version");
    if (pkg.name.length > MAX_NPM_PACKAGE_NAME_LENGTH || !PACKAGE_NAME.test(pkg.name))
        return failure(pkg, "the package name is not a valid npm package name");
    const fetched = await fetchLatest(pkg, options);
    if ("problem" in fetched)
        return failure(pkg, fetched.problem);
    if ("status" in fetched)
        return statusResult(pkg, fetched.status);
    const manifest = manifestVersion(fetched.body);
    return "problem" in manifest ? failure(pkg, manifest.problem) : versionResult(pkg, current, manifest);
}
/** Human-readable lines for a result. */
export function formatCheckUpdate(result) {
    const name = result.package;
    switch (result.status) {
        case "up-to-date": {
            const latest = result.latestVersion ?? "";
            const ahead = compareVersions(result.currentVersion, latest) > 0;
            const text = ahead
                ? name + " " + result.currentVersion + " is newer than the npm latest (" + latest + ").\n"
                : name + " " + result.currentVersion + " is up to date.\n";
            return { text, isError: false };
        }
        case "update-available":
            return {
                text: "Update available for " + name + ": " + result.currentVersion + " -> " + (result.latestVersion ?? "") + "\n" +
                    "To upgrade: " + (result.upgradeCommand ?? "") + "\n" +
                    "Or run the latest once with: npx " + name + "@latest\n" +
                    "Nothing was installed.\n",
                isError: false,
            };
        case "unpublished":
            return { text: name + " " + result.currentVersion + ": no published version was found on the npm registry.\n", isError: false };
        case "error":
            return { text: "Could not check for updates: " + (result.error ?? "unknown error") + ".\n", isError: true };
    }
}
/** Compare two version strings; 0 when either is not a semantic version. */
function compareVersions(a, b) {
    const left = parseSemVer(a);
    const right = parseSemVer(b);
    return left === undefined || right === undefined ? 0 : compareSemVer(left, right);
}
/**
 * Help for the `check-update` command.
 *
 * @param command - How the tool is run, for example `npx sovereign-repo-guardrails`.
 */
export function checkUpdateUsage(command, name) {
    return ("Usage: " + command + " check-update [--json]\n\n" +
        "Asks the npm registry once whether a newer version of " + name + " is published.\n" +
        "This is manual only: the request happens only when you run this command.\n" +
        "Nothing checks for updates on its own, in the background, or at startup. Nothing is installed.\n\n" +
        "  --json        Print JSON: package, currentVersion, latestVersion, updateAvailable, status,\n" +
        "                and upgradeCommand or error when they apply.\n" +
        "  -h, --help    Show this help.\n\n" +
        "Exit codes: 0 checked (up to date, update available, or not published on npm), " +
        String(CHECK_UPDATE_FAILED) + " the registry could not be checked, " + String(CHECK_UPDATE_USAGE) + " wrong usage.\n");
}
function parseCheckUpdateArgs(argv) {
    let json = false;
    let help = false;
    for (const arg of argv) {
        if (arg === "--help" || arg === "-h")
            help = true;
        else if (arg === "--json")
            json = true;
        else
            return { kind: "error", message: "check-update does not accept " + JSON.stringify(arg) };
    }
    if (help)
        return { kind: "help" };
    return { kind: "run", json };
}
/**
 * Run the `check-update` command.
 *
 * @param argv - Arguments after the word `check-update`.
 * @param pkg - Package name and installed version.
 * @param io - Output.
 * @param options - Replaceable HTTP client, time limit and command name.
 * @returns Exit code.
 */
export async function runCheckUpdate(argv, pkg, io, options = {}) {
    const request = parseCheckUpdateArgs(argv);
    if (request.kind === "help") {
        io.out(checkUpdateUsage(options.command ?? pkg.name, pkg.name));
        return CHECK_UPDATE_OK;
    }
    if (request.kind === "error") {
        io.err(request.message + "\n\n" + checkUpdateUsage(options.command ?? pkg.name, pkg.name));
        return CHECK_UPDATE_USAGE;
    }
    const result = await checkForUpdate(pkg, options);
    if (request.json) {
        io.out(JSON.stringify(result, null, 2) + "\n");
    }
    else {
        const formatted = formatCheckUpdate(result);
        (formatted.isError ? io.err : io.out)(formatted.text);
    }
    return result.status === "error" ? CHECK_UPDATE_FAILED : CHECK_UPDATE_OK;
}
