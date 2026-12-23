/**
 * The "feedback" command: draft a bug report or feature request, show it,
 * and give the user a pre-filled GitHub link to review and submit. Nothing is
 * sent unless the user explicitly asks for it with the gh option and confirms.
 *
 * @packageDocumentation
 */
/** Where the command reads answers from and writes to. */
export interface FeedbackIo {
    /** Write to standard output. */
    readonly out: (text: string) => void;
    /** Write to standard error. */
    readonly err: (text: string) => void;
    /** True when a person can answer questions. */
    readonly interactive: boolean;
    /** Ask one question and return the typed answer. */
    readonly ask: (question: string) => Promise<string>;
    /** True only when a person is reading in a terminal outside CI; adds the Star/Feedback links. Absent means no links. */
    readonly starLinks?: boolean;
}
/** Result of running an external program. */
export interface RunResult {
    /** Exit code, or null if the program could not start. */
    readonly code: number | null;
    /** Standard output. */
    readonly stdout: string;
    /** Standard error. */
    readonly stderr: string;
}
/** The parts of the outside world the command uses, replaceable in tests. */
export interface FeedbackRuntime {
    /** Package name and version. */
    readonly pkg: {
        readonly name: string;
        readonly version: string;
    };
    /** The editor and its version, for tools that run inside one. */
    readonly editor?: string;
    /** Read a UTF-8 text file. */
    readonly readFile: (path: string) => string;
    /** Write a UTF-8 text file. */
    readonly writeFile: (path: string, text: string) => void;
    /** Open a link in the default browser; false if that was not possible. */
    readonly openUrl: (url: string) => Promise<boolean>;
    /** Run the GitHub command-line tool with the given arguments and standard input. */
    readonly runGh: (args: readonly string[], input?: string) => Promise<RunResult>;
}
/** Exit code: the command did what was asked. */
export declare const FEEDBACK_OK = 0;
/** Exit code: the command could not run, for example because of a bad option. */
export declare const FEEDBACK_USAGE_ERROR = 2;
/**
 * The help text for the feedback command.
 *
 * @param command - How the user runs the tool, for example "npx my-package".
 * @returns Usage text.
 */
export declare function feedbackUsage(command: string): string;
/**
 * Run the feedback command.
 *
 * @param argv - Arguments after the word "feedback".
 * @param io - Output and prompts.
 * @param runtime - Package details and the outside world.
 * @param command - How the tool is run, for the help text.
 * @returns Exit code: 0 when done, 2 when it could not run.
 */
export declare function runFeedback(argv: readonly string[], io: FeedbackIo, runtime: FeedbackRuntime, command?: string): Promise<number>;
