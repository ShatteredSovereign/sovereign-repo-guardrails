/**
 * Types shared by every command.
 *
 * @packageDocumentation
 */

/** Where a command writes its output. Injected so commands are testable. */
export interface Output {
  /** Write normal output. A trailing newline is the caller's responsibility. */
  out: (text: string) => void;
  /** Write diagnostics and errors. */
  err: (text: string) => void;
}

/** Process exit codes used by the CLI. */
export const ExitCode = {
  /** The check passed. */
  Ok: 0,
  /** The check ran and found problems. */
  Findings: 1,
  /** The command could not run: bad usage or an environment problem. */
  Failure: 2,
} as const;

/** One of the {@link ExitCode} values. */
export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];
