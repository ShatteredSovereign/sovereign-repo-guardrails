/**
 * Bounded reads of regular files used as config, baselines, rules, and source.
 *
 * Symbolic links are resolved with `realpath` so a link that stays on a regular
 * file can be read, while a dangling link, directory, or oversized file fails
 * closed. Reads never allocate more than `maxBytes + 1`.
 *
 * @packageDocumentation
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { assertSafeCliPath } from "./paths.js";
/** Largest ratchet baseline accepted, in bytes. */
export const MAX_BASELINE_BYTES = 1_000_000;
/** Largest TypeScript or JavaScript source file accepted, in bytes. */
export const MAX_SOURCE_BYTES = 5_000_000;
const READ_CHUNK_BYTES = 65_536;
/* v8 ignore next */
const NOFOLLOW_FLAG = constants.O_NOFOLLOW ?? 0;
function resolveRegularFile(filePath) {
    assertSafeCliPath(filePath, "path");
    const lst = lstatSync(filePath);
    const resolved = lst.isSymbolicLink() ? realpathSync(filePath) : filePath;
    const stat = lstatSync(resolved);
    if (!stat.isFile())
        throw new Error(`Not a regular file: ${filePath}`);
    return resolved;
}
function readBoundedFd(fd, maxBytes, filePath) {
    const chunks = [];
    let total = 0;
    const limit = maxBytes + 1;
    while (total < limit) {
        const want = Math.min(READ_CHUNK_BYTES, limit - total);
        const buf = Buffer.allocUnsafe(want);
        const n = readSync(fd, buf, 0, want, null);
        if (n === 0)
            break;
        total += n;
        chunks.push(buf.subarray(0, n));
    }
    /* v8 ignore next */
    if (total > maxBytes)
        throw new Error(`File exceeds ${String(maxBytes)} bytes: ${filePath}`);
    return Buffer.concat(chunks, total);
}
/**
 * Read a regular file with a hard byte cap.
 *
 * @param filePath - Path to read.
 * @param maxBytes - Maximum accepted size.
 */
export function readBoundedFile(filePath, maxBytes) {
    if (!Number.isFinite(maxBytes) || maxBytes < 0) {
        throw new RangeError(`maxBytes must be a finite non-negative number (got ${String(maxBytes)}).`);
    }
    const resolved = resolveRegularFile(filePath);
    const fd = openSync(resolved, constants.O_RDONLY | NOFOLLOW_FLAG);
    try {
        const size = fstatSync(fd).size;
        if (size > maxBytes)
            throw new Error(`File exceeds ${String(maxBytes)} bytes: ${filePath}`);
        return readBoundedFd(fd, maxBytes, filePath);
    }
    finally {
        closeSync(fd);
    }
}
/**
 * Read a regular file as UTF-8, failing closed on invalid encoding.
 *
 * @param filePath - Path to read.
 * @param maxBytes - Maximum accepted size.
 */
export function readBoundedUtf8(filePath, maxBytes) {
    const buf = readBoundedFile(filePath, maxBytes);
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(buf);
    }
    catch (error) {
        throw new Error(`File is not valid UTF-8: ${filePath}`, { cause: error });
    }
}
