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

import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";

/** Why a file was not scanned. */
export type SkipReason = "symlink" | "not-a-file" | "too-large" | "binary" | "unreadable";

/** Every {@link SkipReason}, in the order the summary lists them. */
export const SKIP_REASONS: readonly SkipReason[] = ["symlink", "not-a-file", "too-large", "binary", "unreadable"];

/** The outcome of reading one file: its text, or the reason it was skipped. */
export type ReadOutcome = { text: string } | { skipped: SkipReason };

/** How many leading bytes are checked for a NUL, which text files do not contain. */
const SNIFF_BYTES = 8192;

/** Maximum single read chunk size when streaming a bounded descriptor. */
const READ_CHUNK_BYTES = 65_536;

/** Flags for opening a path without following symlinks (POSIX closes TOCTOU). */
const NOFOLLOW_FLAG = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const OPEN_FLAGS = constants.O_RDONLY | NOFOLLOW_FLAG;

/** Decode UTF-16 given its byte-order mark; an odd trailing byte is dropped. */
function decodeUtf16(content: Buffer, bigEndian: boolean): string {
  const body = Buffer.from(content.subarray(2, content.length - ((content.length - 2) % 2)));
  return (bigEndian ? body.swap16() : body).toString("utf16le");
}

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
export function decodeText(content: Buffer): string | null {
  const [first, second] = content;
  if (first === 0xff && second === 0xfe) return decodeUtf16(content, false);
  if (first === 0xfe && second === 0xff) return decodeUtf16(content, true);
  if (content.subarray(0, SNIFF_BYTES).includes(0)) return null;
  const text = content.toString("utf8");
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** The text of a file's bytes, or `binary`. */
export function classifyContent(content: Buffer): ReadOutcome {
  const text = decodeText(content);
  return text === null ? { skipped: "binary" } : { text };
}

function assertValidMaxBytes(maxBytes: number): void {
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new RangeError(`maxBytes must be a finite non-negative number (got ${String(maxBytes)}).`);
  }
}

function openRegularNoFollow(absolute: string): { fd: number } | { skipped: SkipReason } {
  const lstat = lstatSync(absolute);
  if (lstat.isSymbolicLink()) return { skipped: "symlink" };
  if (!lstat.isFile()) return { skipped: "not-a-file" };
  try {
    return { fd: openSync(absolute, OPEN_FLAGS) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") return { skipped: "symlink" };
    throw error;
  }
}

function readBoundedFd(fd: number, maxBytes: number): Buffer | null {
  const chunks: Buffer[] = [];
  let total = 0;
  const limit = maxBytes + 1;
  while (total < limit) {
    const want = Math.min(READ_CHUNK_BYTES, limit - total);
    const buf = Buffer.allocUnsafe(want);
    const n = readSync(fd, buf, 0, want, null);
    if (n === 0) break;
    total += n;
    if (total > maxBytes) return null;
    chunks.push(buf.subarray(0, n));
  }
  return Buffer.concat(chunks, total);
}

function readOpenedFile(fd: number, maxBytes: number): ReadOutcome {
  const stat = fstatSync(fd);
  if (!stat.isFile()) return { skipped: "not-a-file" };
  if (stat.size > maxBytes) return { skipped: "too-large" };
  const content = readBoundedFd(fd, maxBytes);
  return content === null ? { skipped: "too-large" } : classifyContent(content);
}

/**
 * Read a file's text for scanning without following symbolic links or
 * exposing a check-then-read TOCTOU window.
 *
 * @param absolute - Path of the file.
 * @param maxBytes - Files larger than this are skipped as `too-large`.
 */
export function readScannable(absolute: string, maxBytes: number): ReadOutcome {
  assertValidMaxBytes(maxBytes);
  try {
    const opened = openRegularNoFollow(absolute);
    if ("skipped" in opened) return opened;
    try {
      return readOpenedFile(opened.fd, maxBytes);
    } finally {
      closeSync(opened.fd);
    }
  } catch {
    return { skipped: "unreadable" }; // intentional-fallback: Deleted since it was listed, or permissions.
  }
}
