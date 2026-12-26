/**
 * Bounded reads of regular files used as config, baselines, rules, and source.
 *
 * Symbolic links are resolved with `realpath` so a link that stays on a regular
 * file can be read, while a dangling link, directory, or oversized file fails
 * closed. Reads never allocate more than `maxBytes + 1`.
 *
 * @packageDocumentation
 */
/** Largest ratchet baseline accepted, in bytes. */
export declare const MAX_BASELINE_BYTES = 1000000;
/** Largest TypeScript or JavaScript source file accepted, in bytes. */
export declare const MAX_SOURCE_BYTES = 5000000;
/**
 * Read a regular file with a hard byte cap.
 *
 * @param filePath - Path to read.
 * @param maxBytes - Maximum accepted size.
 */
export declare function readBoundedFile(filePath: string, maxBytes: number): Buffer;
/**
 * Read a regular file as UTF-8, failing closed on invalid encoding.
 *
 * @param filePath - Path to read.
 * @param maxBytes - Maximum accepted size.
 */
export declare function readBoundedUtf8(filePath: string, maxBytes: number): string;
