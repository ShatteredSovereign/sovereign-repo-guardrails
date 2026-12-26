/**
 * Hostile-path checks shared by scanning, config loading, and CLI flags.
 *
 * Encoded traversal (`%2e%2e`), mixed `\\`/`/` `..` segments, and NUL bytes are
 * rejected before a path is joined to a repository root. Containment compares
 * canonical paths and, on Windows, ignores drive-letter case.
 *
 * @packageDocumentation
 */
/** True when `value` contains a NUL byte. */
export declare function hasNulByte(value: string): boolean;
/**
 * Split a path on both `/` and `\\`, dropping empty and `.` segments.
 *
 * @param value - A relative or absolute path.
 */
export declare function splitPathSegments(value: string): string[];
/**
 * True when a repository-relative path is hostile: empty, NUL, invalid encoding,
 * encoded dots, or a `..` segment with either separator.
 *
 * @param value - Path as listed by git, a diff, or a CLI flag.
 */
export declare function isUnsafeRelativePath(value: string): boolean;
/**
 * Throw when `value` is not a safe repository-relative path.
 *
 * @param value - Candidate path.
 * @param label - Flag or listing name used in the error.
 */
export declare function assertSafeRelativePath(value: string, label: string): void;
/**
 * Throw when a CLI path flag contains a NUL byte or encoded traversal.
 *
 * @param value - Flag value.
 * @param label - Flag name, for example `--root`.
 */
export declare function assertSafeCliPath(value: string, label: string): void;
/**
 * True when `candidate` is `root` or a path strictly inside it.
 *
 * @param root - Canonical repository root.
 * @param candidate - Canonical candidate path.
 * @param platform - `process.platform` value; Windows compares drive letters case-insensitively.
 */
export declare function isInsideRoot(root: string, candidate: string, platform?: string): boolean;
