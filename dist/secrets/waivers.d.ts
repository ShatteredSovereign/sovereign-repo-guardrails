/**
 * Waivers: the comments that tell the scanner a line is allowed to look like a secret.
 *
 * Two forms are accepted, so a repository can keep whichever it already uses:
 *
 * - `guardrails:allow` anywhere on the line. No reason is required.
 * - `secret-scan: allow <reason>` on the line, or in a comment on the line directly above.
 *   The reason is required: a bare `secret-scan: allow` waives nothing. A trailing marker on
 *   a code line waives only that line, never the next one.
 *
 * A waiver covers one line and nothing else; there is no file-level allowlist.
 *
 * @packageDocumentation
 */
/** A line carrying this marker is never reported. Use it for test fixtures and documentation. */
export declare const ALLOW_MARKER = "guardrails:allow";
/**
 * True when the line at `index` is waived: by a marker on the line itself, or by a reasoned
 * waiver in a comment on the line above.
 *
 * @param lines - The file's lines.
 * @param index - 0-based index of the line to check.
 */
export declare function isWaived(lines: readonly string[], index: number): boolean;
