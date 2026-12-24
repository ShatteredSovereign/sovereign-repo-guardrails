/**
 * @file cliStarLinks.ts
 * @description Star and feedback links for the command line, shown only to a
 * person reading help or a feedback draft in a terminal.
 *
 * Silence invariant: the links are added only when standard output is a
 * terminal, standard input is a terminal, no CI variable is set, and the
 * command line does not ask for JSON or SARIF. Pipes, CI, `--json`, `--format
 * json|sarif` and programmatic callers therefore see exactly the output they
 * saw before. The links are plain text; nothing is contacted.
 *
 * @packageDocumentation
 */
/** The repository on GitHub. */
export declare const REPOSITORY_URL = "https://github.com/ShatteredSovereign/sovereign-repo-guardrails";
/** The repository's issues page, where feedback goes. */
export declare const ISSUES_URL: string;
/** Lines appended to interactive help. */
export declare const STAR_LINKS_HELP: string;
/** Line appended after an interactive feedback draft. */
export declare const STAR_LINKS_FEEDBACK: string;
/** What the decision needs to know about the process and the command line. */
export interface TerminalFacts {
    /** Whether standard output is a terminal. */
    readonly stdoutIsTty: boolean;
    /** Whether standard input is a terminal. */
    readonly stdinIsTty: boolean;
    /** Environment variables. */
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Arguments after the program name. */
    readonly argv: readonly string[];
}
/**
 * Whether the Star/Feedback links may be shown.
 *
 * @param facts - The process and command line.
 * @returns True only for a person at a terminal, outside CI, without machine-readable output.
 */
export declare function showStarLinks(facts: TerminalFacts): boolean;
/**
 * The running process's facts for `argv`.
 *
 * @param argv - Arguments after the program name.
 * @returns Facts read from this process.
 */
export declare function processTerminalFacts(argv: readonly string[], env?: Readonly<Record<string, string | undefined>>): TerminalFacts;
