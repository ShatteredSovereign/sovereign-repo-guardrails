/**
 * Build a bug report or feature request that the user reviews and submits
 * themselves. Nothing here sends anything: the result is text plus a
 * pre-filled GitHub "new issue" link.
 *
 * Everything that goes into a report is run through {@link redactText} first, which
 * removes home-directory paths, API keys and tokens, e-mail addresses and
 * environment-variable values. Redaction is pattern based and best effort,
 * so the user always reviews the text before submitting it.
 *
 * @packageDocumentation
 */
import { arch, platform, release } from "node:os";
import { cut, redactText } from "./feedbackRedact.js";
export { redactText };
const MAX_TITLE_CHARS = 120;
const DEFAULT_OWNER = "ShatteredSovereign";
const DEFAULT_MAX_URL = 6000;
const TRUNCATION_NOTE = "\n[shortened to fit the link]";
const TEMPLATES = {
    bug: "bug_report.yml",
    feature: "feature_request.yml",
};
/** Options for {@link redactText}. */
/** Message and stack of an Error, or the text as given. */
function errorText(error) {
    if (error === undefined)
        return "";
    if (typeof error === "string")
        return error;
    return error.stack ?? error.name + ": " + error.message;
}
/** The operating system line. */
function osLine(context) {
    return (context.platform ?? platform()) + " " + (context.osRelease ?? release()) + " (" + (context.arch ?? arch()) + ")";
}
/** Each section of a report of the given kind, in the order the issue form asks for them. */
function featureSections(input, version) {
    return [
        ["problem", "What problem are you trying to solve?", false, input.description],
        ["proposal", "What would you like to see?", false, input.proposal ?? ""],
        ["alternatives", "What have you tried or considered instead?", false, input.alternatives ?? ""],
        ["version", "Package version or commit", false, version],
    ];
}
function bugSections(input, context, version) {
    const actual = input.actual ? "What I saw: " + input.actual : "";
    const happened = [input.description, actual].filter((part) => part !== "").join("\n\n");
    return [
        ["what-happened", "What happened?", false, happened],
        ["expected", "What did you expect instead?", false, input.expected ?? ""],
        ["reproduce", "Steps or a minimal example to reproduce", false, input.steps ?? ""],
        ["version", "Package version or commit", false, version],
        ["node", "Node.js version", false, context.nodeVersion ?? process.version],
        ["editor", "Editor and version", false, context.editor ?? ""],
        ["os", "Operating system", false, osLine(context)],
        ["logs", "Output or error messages", true, errorText(input.error)],
    ];
}
function sections(input, context) {
    const version = context.packageName + "@" + context.packageVersion;
    return input.kind === "feature" ? featureSections(input, version) : bugSections(input, context, version);
}
/**
 * Build a redacted report from what the user said and facts about this machine.
 *
 * @param input - What the user wants to report.
 * @param context - Package details; machine details are read from the running process when left out.
 * @returns The report. Empty sections are left out, so the issue form asks the user to fill them in.
 */
export function buildFeedbackReport(input, context) {
    const options = {
        ...(context.env === undefined ? {} : { env: context.env }),
        ...(context.homeDir === undefined ? {} : { homeDir: context.homeDir }),
    };
    const clean = (text) => redactText(text, options).trim();
    const fields = sections(input, context)
        .map(([id, label, code, text]) => ({ id, label, code, value: clean(text) }))
        .filter((field) => field.value !== "");
    const title = cut(clean(input.title).replace(/\s+/g, " "), MAX_TITLE_CHARS);
    return {
        kind: input.kind,
        owner: context.owner ?? DEFAULT_OWNER,
        repo: context.packageName,
        title,
        template: TEMPLATES[input.kind],
        fields,
    };
}
/** A code fence longer than any run of backticks inside the text. */
function fenceFor(text) {
    const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
    return "`".repeat(longest + 1);
}
/** The report as Markdown, with the same headings as the GitHub issue form. */
function markdownBody(fields) {
    return fields
        .map((field) => {
        const fence = fenceFor(field.value);
        const text = field.code ? fence + "text\n" + field.value + "\n" + fence : field.value;
        return "### " + field.label + "\n\n" + text;
    })
        .join("\n\n");
}
function buildUrl(report, fields) {
    const params = [["template", report.template], ["title", report.title], ...fields.map((f) => [f.id, f.value])];
    const query = params.map(([name, value]) => name + "=" + encodeURIComponent(value)).join("&");
    return "https://github.com/" + report.owner + "/" + report.repo + "/issues/new?" + query;
}
/** Encoded length of a value inside the link. */
function encodedLength(value) {
    return encodeURIComponent(value).length;
}
/**
 * Shorten the section that takes the most room in the link by a fifth, keeping the start.
 * Returns false when nothing can be shortened. A section is never replaced by something
 * that takes more room, so the loop that calls this always ends.
 */
function shortenLongest(fields) {
    let longest = -1;
    let size = 0;
    fields.forEach((field, index) => {
        const base = field.value.endsWith(TRUNCATION_NOTE) ? field.value.slice(0, -TRUNCATION_NOTE.length) : field.value;
        const encoded = encodedLength(field.value);
        if (base.length > 0 && encoded > size && encoded > encodedLength(TRUNCATION_NOTE)) {
            size = encoded;
            longest = index;
        }
    });
    const field = fields[longest];
    if (field === undefined)
        return false;
    const base = field.value.endsWith(TRUNCATION_NOTE) ? field.value.slice(0, -TRUNCATION_NOTE.length) : field.value;
    const shorter = cut(base, Math.floor(base.length * 0.8)) + TRUNCATION_NOTE;
    fields[longest] = { ...field, value: encodedLength(shorter) < encodedLength(field.value) ? shorter : TRUNCATION_NOTE };
    return true;
}
/**
 * Turn a report into a pre-filled GitHub new-issue link for the user to open,
 * review and submit under their own account. If the link would be too long,
 * the longest sections are shortened (the start is kept) and the result is
 * marked truncated; the body always has the full text.
 *
 * @param report - A report from {@link buildFeedbackReport}.
 * @param options - Link length limit.
 * @returns The link, whether it was shortened, and the full Markdown text.
 */
export function feedbackUrl(report, options = {}) {
    const maxLength = options.maxLength ?? DEFAULT_MAX_URL;
    const fields = [...report.fields];
    let url = buildUrl(report, fields);
    let truncated = false;
    while (url.length > maxLength && shortenLongest(fields)) {
        truncated = true;
        url = buildUrl(report, fields);
    }
    return { url, truncated, body: markdownBody(report.fields) };
}
/**
 * Facts about the running process for a {@link FeedbackContext}.
 *
 * @param packageName - Package name.
 * @param packageVersion - Package version.
 * @returns A context with Node.js version, platform, architecture and OS release filled in.
 */
export function detectContext(packageName, packageVersion) {
    return { packageName, packageVersion, nodeVersion: process.version, platform: platform(), arch: arch(), osRelease: release() };
}
