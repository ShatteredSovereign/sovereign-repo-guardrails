/**
 * Private-key detection: a key is a block, not a header.
 *
 * The header alone appears in documentation, in write-ups about scanners and in
 * this tool's own README, so it is flagged only when key material follows:
 *
 * - with the matching END marker: at least {@link BODY_MIN} base64 characters between the
 *   markers, and nothing else except line breaks (real, or `\n`-escaped as in a JSON log
 *   line) and RFC 1421 / armor header lines such as `Proc-Type:` or `Version:`;
 * - with no END marker in reach (a log that cut the block off): at least {@link TRUNCATED_MIN}
 *   base64 characters straight after the header. A cut-off key is still a leaked key.
 *
 * Every step is linear in the input: there is no regular expression with a nested or
 * unbounded repeat on attacker-controlled text, and a header's search window ends at the
 * next header, so many headers in one file cannot make the scan quadratic.
 *
 * @packageDocumentation
 */
/**
 * The 1-based lines on which a private-key block starts. Never returns key text.
 *
 * @param text - A file's text; line breaks must be `\n`.
 */
export declare function privateKeyBlockLines(text: string): number[];
