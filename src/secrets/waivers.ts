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
export const ALLOW_MARKER = "guardrails:allow";

/** The reasoned waiver: `secret-scan: allow` followed by at least one non-space character. */
const REASONED_WAIVER = /secret-scan:\s*allow\s+\S/;

/** The same waiver as the whole content of a comment line (`//`, `#`, `/*` or a block-comment `*`). */
const REASONED_COMMENT_LINE = /^\s*(?:\/\/|#|\/\*+|\*)\s*secret-scan:\s*allow\s+\S/;

/**
 * True when the line at `index` is waived: by a marker on the line itself, or by a reasoned
 * waiver in a comment on the line above.
 *
 * @param lines - The file's lines.
 * @param index - 0-based index of the line to check.
 */
export function isWaived(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (line.includes(ALLOW_MARKER) || REASONED_WAIVER.test(line)) return true;
  const above = lines[index - 1];
  return above !== undefined && REASONED_COMMENT_LINE.test(above);
}
