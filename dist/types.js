/**
 * Types shared by every command.
 *
 * @packageDocumentation
 */
/** Process exit codes used by the CLI. */
export const ExitCode = {
    /** The check passed. */
    Ok: 0,
    /** The check ran and found problems. */
    Findings: 1,
    /** The command could not run: bad usage or an environment problem. */
    Failure: 2,
};
