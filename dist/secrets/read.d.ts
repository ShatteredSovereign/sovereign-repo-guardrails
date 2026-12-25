/**
 * Reading one file for the secret scan: decides whether the file is text worth
 * scanning and, when it is not, why not.
 *
 * Symbolic links are never followed. Git stores a link as its target path, not as
 * the target's contents, so nothing a link points at is pushed through the link;
 * and a link into or out of the repository must not make the scan read files
 * outside it, hang on a named pipe, or loop. The target is scanned in its own
 * right when it is a file inside the repository.
 *
 * @packageDocumentation
 */
/** Why a file was not scanned. */
export type SkipReason = "symlink" | "not-a-file" | "too-large" | "binary" | "unreadable";
/** Every {@link SkipReason}, in the order the summary lists them. */
export declare const SKIP_REASONS: readonly SkipReason[];
/** The outcome of reading one file: its text, or the reason it was skipped. */
export type ReadOutcome = {
    text: string;
} | {
    skipped: SkipReason;
};
/**
 * Decode a file's bytes as text, or `null` when they are binary.
 *
 * A file's name says nothing reliable about its contents (a source map is JSON,
 * a secret can be saved as `.png`), so binary means "has a NUL byte early on".
 * The exception is UTF-16 with a byte-order mark, which is text full of NULs:
 * Windows PowerShell writes `> .env` that way. A UTF-8 byte-order mark is
 * dropped, so it cannot hide the first line's assignment.
 *
 * @param content - The file's bytes.
 */
export declare function decodeText(content: Buffer): string | null;
/** The text of a file's bytes, or `binary`. */
export declare function classifyContent(content: Buffer): ReadOutcome;
/**
 * Read a file's text for scanning without following symbolic links or
 * exposing a check-then-read TOCTOU window.
 *
 * @param absolute - Path of the file.
 * @param maxBytes - Files larger than this are skipped as `too-large`.
 */
export declare function readScannable(absolute: string, maxBytes: number): ReadOutcome;
