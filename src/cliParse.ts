/**
 * Fail-closed CLI argument helpers: clean parse errors, help trailers, and
 * version-only requests.
 *
 * @packageDocumentation
 */

import { assertSafeCliPath } from "./paths.js";
import type { Output } from "./types.js";

const HELP_COMMANDS: ReadonlySet<string> = new Set(["secrets", "dead-exports", "audit", "ratchet"]);

/** Strip Node's positional-argument hint from a `parseArgs` error. */
export function cleanParseError(message: string): string {
  const cut = message.split(". To specify a positional argument")[0] as string;
  return cut.endsWith(".") ? cut : `${cut}.`;
}

function isVersionFlag(arg: string): boolean {
  return arg === "--version" || arg === "-v";
}

/** True when argv is exactly one version flag. */
export function versionOnly(argv: readonly string[]): boolean {
  return argv.length === 1 && argv[0] !== undefined && isVersionFlag(argv[0]);
}

/** True when a version flag is present with any other argument. */
export function unexpectedVersionArgs(argv: readonly string[]): boolean {
  return argv.some(isVersionFlag) && !versionOnly(argv);
}

function helpRest(positionals: readonly string[]): string[] {
  return positionals.filter((item) => item !== "help");
}

function allowedHelpRest(helpFlag: boolean, rest: readonly string[]): boolean {
  if (rest.length === 0) return true;
  return helpFlag && rest.length === 1 && rest[0] !== undefined && HELP_COMMANDS.has(rest[0]);
}

/**
 * When help was requested, reject trailing positionals. Returns true when the
 * caller should stop with exit code 2.
 *
 * @param positionals - Parsed positionals.
 * @param helpFlag - Whether `--help` or `-h` was set.
 * @param io - Output.
 * @param usage - Usage text appended to the error.
 */
export function rejectHelpTrailers(
  positionals: readonly string[],
  helpFlag: boolean,
  io: Output,
  usage: string,
): boolean {
  if (!helpFlag && positionals[0] !== "help") return false;
  const rest = helpRest(positionals);
  if (allowedHelpRest(helpFlag, rest)) return false;
  io.err(`Unexpected argument: ${rest.join(" ")}\n\n${usage}`);
  return true;
}

/**
 * Reject a `--root` value that contains a NUL byte or encoded traversal.
 *
 * @param root - `--root` value, or `undefined` when the flag was omitted.
 */
export function assertSafeRootFlag(root: string | undefined): void {
  if (root !== undefined) assertSafeCliPath(root, "--root");
}
