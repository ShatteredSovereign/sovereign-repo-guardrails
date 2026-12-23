/**
 * The command-line interface. {@link run} is the whole CLI with its inputs and
 * outputs injected, so it can be tested without spawning a process.
 *
 * @packageDocumentation
 */
import type { AuditRunner } from "./audit/audit.js";
import { type TerminalFacts } from "./cliStarLinks.js";
import type { ExitCodeValue, Output } from "./types.js";
/** Things the CLI depends on that tests replace. */
export interface Dependencies {
    /** Runs `npm audit`. Default: the real npm. */
    auditRunner?: AuditRunner;
    /**
     * Terminal and CI facts that decide whether interactive `help`, `--help` and `-h` add the
     * Star/Feedback links. Default: this process (cliStarLinks.ts).
     */
    terminal?: (argv: readonly string[]) => TerminalFacts;
}
/** The usage text printed by `help` and on a usage error. */
export declare const USAGE = "Usage: sovereign-repo-guardrails <command> [options]\n\nCommands:\n  secrets        Find text shaped like credentials in tracked files (never prints the text).\n  dead-exports   List exports that no production code uses. Needs TypeScript.\n  audit          Run npm audit for every package-lock.json and summarise it.\n  ratchet        Fail when smell counts rise above a baseline. Needs TypeScript.\n  feedback       Report a bug or request a feature (opens a pre-filled GitHub issue).\n  check-update   Ask npm once whether a newer version is published (manual only; --json).\n  help           Show this message.\n  --version, -v  Print the version and exit.\n\nOptions for every command:\n  --root <dir>   Repository root (default: current directory).\n  --json         Print machine-readable JSON.\n  --format <f>   Output format: text (default), json (same as --json) or sarif (SARIF 2.1.0;\n                 secrets and ratchet only).\n  --sarif-root <dir>  With --format sarif: folder the file locations are relative to, when it\n                 is not --root (for example the repository root when --root is a sub-folder).\n\nsecrets:\n  --all          Scan every file under the root, not only git-tracked files.\n  --staged       Scan what is staged for the next commit, as it will be committed (for a\n                 pre-commit hook). Needs a git work tree; cannot be combined with --all.\n\ndead-exports:\n  --src <dir>    Directory whose exports are examined; repeatable (default: src; \".\" is\n                 the whole root). Must exist and contain TypeScript or JavaScript.\n  --entry <file> Public entry point whose exports are exempt; repeatable.\n  --command-call <name>  Call that registers an editor command, such as registerCommand;\n                 repeatable (default: registerCommand). An export that nothing imports but\n                 whose name is the first string argument of such a call in another file is\n                 listed as \"command-only\": not dead, not counted as used, for you to review.\n  --no-command-calls  Do not look for command registrations.\n  --fail         Exit 1 when any export is unused. Command-only exports do not fail it.\n\naudit:\n  --production   Ignore devDependencies.\n  --fail-on <s>  Exit 1 at or above this severity: info, low, moderate, high, critical,\n                 or none (default: high).\n\nratchet:\n  --src <dir>             Directory to measure; repeatable (default: src; \".\" is the whole\n                          root). Must exist and contain TypeScript or JavaScript.\n  --baseline <file>       Baseline file (default: .guardrails-baseline.json).\n  --max-function-lines <n>  Longest allowed function (default: 100).\n  --long-function-dir <dir>  Count long functions only under this directory; repeatable\n                          (default: every measured file). Must exist and hold measured files.\n  --update                Write the baseline when nothing regressed, or when none exists.\n\nExit codes: 0 ok, 1 problems found, 2 the command could not run.\n";
/**
 * Run the CLI.
 *
 * @param argv - Arguments after the program name.
 * @param io - Where output goes.
 * @param dependencies - Replaceable collaborators, for tests.
 * @returns The process exit code. Errors are reported on `io.err`, never thrown.
 */
export declare function run(argv: readonly string[], io: Output, dependencies?: Dependencies): ExitCodeValue;
