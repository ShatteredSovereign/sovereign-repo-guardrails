/**
 * Fail-closed CLI argument helpers: clean parse errors, help trailers, and
 * version-only requests.
 *
 * @packageDocumentation
 */
import { assertSafeCliPath } from "./paths.js";
const HELP_COMMANDS = new Set(["secrets", "dead-exports", "audit", "ratchet"]);
/** Strip Node's positional-argument hint from a `parseArgs` error. */
export function cleanParseError(message) {
    const cut = message.split(". To specify a positional argument")[0];
    return cut.endsWith(".") ? cut : `${cut}.`;
}
function isVersionFlag(arg) {
    return arg === "--version" || arg === "-v";
}
/** True when argv is exactly one version flag. */
export function versionOnly(argv) {
    return argv.length === 1 && argv[0] !== undefined && isVersionFlag(argv[0]);
}
/** True when a version flag is present with any other argument. */
export function unexpectedVersionArgs(argv) {
    return argv.some(isVersionFlag) && !versionOnly(argv);
}
function helpRest(positionals) {
    return positionals.filter((item) => item !== "help");
}
function allowedHelpRest(helpFlag, rest) {
    if (rest.length === 0)
        return true;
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
export function rejectHelpTrailers(positionals, helpFlag, io, usage) {
    if (!helpFlag && positionals[0] !== "help")
        return false;
    const rest = helpRest(positionals);
    if (allowedHelpRest(helpFlag, rest))
        return false;
    io.err(`Unexpected argument: ${rest.join(" ")}\n\n${usage}`);
    return true;
}
/**
 * Reject a `--root` value that contains a NUL byte or encoded traversal.
 *
 * @param root - `--root` value, or `undefined` when the flag was omitted.
 */
export function assertSafeRootFlag(root) {
    if (root !== undefined)
        assertSafeCliPath(root, "--root");
}
