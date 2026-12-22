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
/** What the report is about. */
export type FeedbackKind = "bug" | "feature";
/** What the user wants to say. Every text field is redacted before it is used. */
export interface FeedbackInput {
    /** A bug report or a feature request. */
    readonly kind: FeedbackKind;
    /** One-line summary; becomes the issue title. */
    readonly title: string;
    /** For a bug, what happened. For a feature, the problem to solve. */
    readonly description: string;
    /** Bug: how to reproduce it. */
    readonly steps?: string;
    /** Bug: what was expected instead. */
    readonly expected?: string;
    /** Bug: what actually happened, if different from or more specific than the description. */
    readonly actual?: string;
    /** Feature: what the user would like to see. */
    readonly proposal?: string;
    /** Feature: what the user tried or considered instead. */
    readonly alternatives?: string;
    /** An error message, or an Error whose message and stack are attached (bugs). */
    readonly error?: string | Error;
}
/** Facts about the package and machine; anything left out is read from the running process. */
export interface FeedbackContext {
    /** Package name, which is also the GitHub repository name. */
    readonly packageName: string;
    /** Package version. */
    readonly packageVersion: string;
    /** GitHub account that owns the repository (default ShatteredSovereign). */
    readonly owner?: string;
    /** Node.js version, such as v22.12.0. */
    readonly nodeVersion?: string;
    /** Operating system family, such as linux, darwin or win32. */
    readonly platform?: string;
    /** CPU architecture, such as x64 or arm64. */
    readonly arch?: string;
    /** Operating system release string. */
    readonly osRelease?: string;
    /** The editor and its version, for tools that run inside one, such as VS Code 1.99. */
    readonly editor?: string;
    /** Environment variables whose values must never appear (default: process.env). */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** Home directory to replace with ~ (default: the current user's). */
    readonly homeDir?: string;
}
/** One filled-in section of the report. Its id matches a field in the GitHub issue form. */
export interface FeedbackField {
    /** The issue-form field id, used as the URL parameter name. */
    readonly id: string;
    /** The heading shown on the form and in the text version. */
    readonly label: string;
    /** Redacted text. */
    readonly value: string;
    /** True when the value is shown as a code block in the text version. */
    readonly code: boolean;
}
/** A redacted, ready-to-review report. */
export interface FeedbackReport {
    /** A bug report or a feature request. */
    readonly kind: FeedbackKind;
    /** GitHub account that owns the repository. */
    readonly owner: string;
    /** Repository name. */
    readonly repo: string;
    /** Redacted one-line title. */
    readonly title: string;
    /** File name of the issue form this report fills in. */
    readonly template: string;
    /** Non-empty sections, in form order. */
    readonly fields: readonly FeedbackField[];
}
/** A pre-filled link plus the full text it was built from. */
export interface FeedbackLink {
    /** The GitHub new-issue link. */
    readonly url: string;
    /** True when sections were shortened to fit the link; the body is still complete. */
    readonly truncated: boolean;
    /** The complete report as Markdown, for copying or saving. */
    readonly body: string;
}
/** Options for {@link feedbackUrl}. */
export interface FeedbackUrlOptions {
    /** Longest link to produce, in characters (default 6000; GitHub answered 500 for links over about 6,400 characters when measured in December 2026, and 414 over about 8,100). */
    readonly maxLength?: number;
}
/** Options for {@link redactText}. */
export interface RedactOptions {
    /** Environment whose secret-looking values are removed wherever they appear (default: process.env). */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** Home directory to replace with ~ (default: the current user's). */
    readonly homeDir?: string;
}
/**
 * Remove what should not leave the machine: environment-variable values,
 * private keys, API keys and tokens, credentials in URLs and headers,
 * e-mail addresses, home-directory paths and long random-looking strings.
 * Running it twice gives the same result as running it once. It is
 * pattern based, so it can miss an unusual secret; always read the result.
 *
 * @param text - The text to clean.
 * @param options - Environment and home directory to treat as private.
 * @returns The cleaned text, cut to 200,000 characters if it was longer.
 */
export declare function redactText(text: string, options?: RedactOptions): string;
/**
 * Build a redacted report from what the user said and facts about this machine.
 *
 * @param input - What the user wants to report.
 * @param context - Package details; machine details are read from the running process when left out.
 * @returns The report. Empty sections are left out, so the issue form asks the user to fill them in.
 */
export declare function buildFeedbackReport(input: FeedbackInput, context: FeedbackContext): FeedbackReport;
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
export declare function feedbackUrl(report: FeedbackReport, options?: FeedbackUrlOptions): FeedbackLink;
/**
 * Facts about the running process for a {@link FeedbackContext}.
 *
 * @param packageName - Package name.
 * @param packageVersion - Package version.
 * @returns A context with Node.js version, platform, architecture and OS release filled in.
 */
export declare function detectContext(packageName: string, packageVersion: string): FeedbackContext;
