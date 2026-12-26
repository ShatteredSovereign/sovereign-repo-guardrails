/**
 * Fail-closed CLI argument helpers: clean parse errors, help trailers, and
 * version-only requests.
 *
 * @packageDocumentation
 */
import type { Output } from "./types.js";
/** Strip Node's positional-argument hint from a `parseArgs` error. */
export declare function cleanParseError(message: string): string;
/** True when argv is exactly one version flag. */
export declare function versionOnly(argv: readonly string[]): boolean;
/** True when a version flag is present with any other argument. */
export declare function unexpectedVersionArgs(argv: readonly string[]): boolean;
/**
 * When help was requested, reject trailing positionals. Returns true when the
 * caller should stop with exit code 2.
 *
 * @param positionals - Parsed positionals.
 * @param helpFlag - Whether `--help` or `-h` was set.
 * @param io - Output.
 * @param usage - Usage text appended to the error.
 */
export declare function rejectHelpTrailers(positionals: readonly string[], helpFlag: boolean, io: Output, usage: string): boolean;
/**
 * Reject a `--root` value that contains a NUL byte or encoded traversal.
 *
 * @param root - `--root` value, or `undefined` when the flag was omitted.
 */
export declare function assertSafeRootFlag(root: string | undefined): void;
