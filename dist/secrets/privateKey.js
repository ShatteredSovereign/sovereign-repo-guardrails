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
/** Header of a PEM or PGP private key; the capture is the label the END marker repeats. */
const HEADER = /-----BEGIN ((?:(?:RSA |OPENSSH |EC |DSA |ENCRYPTED )?PRIVATE KEY)|PGP PRIVATE KEY BLOCK)-----/g;
/** Minimum base64 characters between the markers of a complete block. */
const BODY_MIN = 64;
/** Minimum base64 characters straight after a header whose END marker is missing. */
const TRUNCATED_MIN = 200;
/** How far past a header to look for its END marker. */
const SEARCH_MAX = 16 * 1024;
/** Armor and RFC 1421 header lines (`Proc-Type: 4,ENCRYPTED`, `Version: …`). They are not key material. */
const ARMOR_HEADER = /^[A-Za-z-]+:\s/;
const BASE64_LINE = /^[A-Za-z0-9+/=]+$/;
const BASE64_LEAD = /^[A-Za-z0-9+/=]+/;
/** The end of the run of backslashes that starts at `from`. */
function skipBackslashes(text, from) {
    let end = from;
    while (text[end] === "\\")
        end += 1;
    return end;
}
/**
 * Replace escaped line breaks (`\n`, `\r`, `\r\n`, with any number of backslashes, as nested
 * JSON encoding produces) by real ones. A hand-written scan, not a regular expression, so a
 * long run of backslashes costs one pass.
 */
function consumeEscapedBreak(text, index) {
    const afterSlashes = skipBackslashes(text, index);
    const letter = text[afterSlashes];
    if (letter === "n")
        return { chunk: "\n", next: afterSlashes + 1 };
    if (letter !== "r")
        return { chunk: text.slice(index, afterSlashes), next: afterSlashes };
    const afterReturn = afterSlashes + 1;
    const afterSecond = skipBackslashes(text, afterReturn);
    const pair = afterSecond > afterReturn && text[afterSecond] === "n";
    return { chunk: "\n", next: pair ? afterSecond + 1 : afterReturn };
}
function unescapeLineBreaks(text) {
    const parts = [];
    let index = 0;
    while (index < text.length) {
        if (text[index] !== "\\") {
            parts.push(text[index]);
            index += 1;
            continue;
        }
        const step = consumeEscapedBreak(text, index);
        parts.push(step.chunk);
        index = step.next;
    }
    return parts.join("");
}
/** The trimmed, non-blank, non-armor-header lines of `raw`. */
function keyLines(raw) {
    return unescapeLineBreaks(raw)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "" && !ARMOR_HEADER.test(line));
}
/** True when `afterHeader` (bounded by the caller) starts a complete or truncated key body. */
function isKeyBody(afterHeader, label) {
    const end = afterHeader.indexOf(`-----END ${label}-----`);
    if (end >= 0) {
        const body = keyLines(afterHeader.slice(0, end)).join("");
        return body.length >= BODY_MIN && BASE64_LINE.test(body);
    }
    let run = 0;
    for (const line of keyLines(afterHeader)) {
        const lead = BASE64_LEAD.exec(line);
        if (lead === null)
            break;
        run += lead[0].length;
        if (lead[0].length !== line.length)
            break; // The key ends where the first non-base64 text begins.
    }
    return run >= TRUNCATED_MIN;
}
/**
 * The 1-based lines on which a private-key block starts. Never returns key text.
 *
 * @param text - A file's text; line breaks must be `\n`.
 */
export function privateKeyBlockLines(text) {
    const headers = [...text.matchAll(HEADER)];
    const lines = [];
    let line = 1;
    let counted = 0;
    headers.forEach((header, index) => {
        for (; counted < header.index; counted += 1)
            if (text.charCodeAt(counted) === 10)
                line += 1;
        const bodyStart = header.index + header[0].length;
        const limit = Math.min(bodyStart + SEARCH_MAX, headers[index + 1]?.index ?? text.length);
        if (isKeyBody(text.slice(bodyStart, limit), header[1]) && lines.at(-1) !== line)
            lines.push(line);
    });
    return lines;
}
