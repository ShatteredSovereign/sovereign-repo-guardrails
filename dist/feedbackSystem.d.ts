/**
 * The real-world side of the feedback command: opening a browser, running
 * the gh tool, reading answers from the terminal. Each piece takes the
 * process pieces it needs as arguments so it can be tested without them.
 *
 * @packageDocumentation
 */
import type { Readable, Writable } from "node:stream";
import type { FeedbackIo, RunResult } from "./feedbackCli.js";
/** The slice of child_process.spawn that is used. */
export type SpawnFn = (command: string, args: readonly string[], options: {
    readonly stdio: "ignore" | "pipe";
    readonly detached?: boolean;
    readonly windowsHide: boolean;
    readonly timeout?: number;
}) => SpawnedProcess;
/** The slice of a child process that is used. */
export interface SpawnedProcess {
    /** Listen for "error" (could not start) and "close" (finished). */
    on(event: "error" | "close", listener: (value: unknown) => void): unknown;
    /** Standard input, when piped. */
    readonly stdin: {
        end(data?: string): unknown;
        on(event: "error", listener: () => void): unknown;
    } | null;
    /** Standard output, when piped. */
    readonly stdout: {
        on(event: "data", listener: (chunk: Uint8Array | string) => void): unknown;
    } | null;
    /** Standard error, when piped. */
    readonly stderr: {
        on(event: "data", listener: (chunk: Uint8Array | string) => void): unknown;
    } | null;
    /** Let the parent exit without waiting for it. */
    unref(): unknown;
}
/**
 * The command that opens a link in the default browser on a platform.
 *
 * @param os - Node.js platform name.
 * @param url - The link.
 * @returns The program and its arguments; no shell is involved.
 */
export declare function openCommand(os: string, url: string): {
    readonly command: string;
    readonly args: readonly string[];
};
/**
 * Open a GitHub link in the default browser, if there is one.
 *
 * @param url - Must start with https://github.com/.
 * @param os - Node.js platform name.
 * @param spawn - Starts a process.
 * @param waitMs - How long to wait for the opener to finish before treating it as running (browsers can outlive it).
 * @returns True when the opener started; false for another kind of link or no opener.
 */
export declare function openInBrowser(url: string, os: string, spawn: SpawnFn, waitMs?: number): Promise<boolean>;
/**
 * Run the gh tool and collect its output.
 *
 * @param args - Arguments for gh.
 * @param input - Text for its standard input.
 * @param spawn - Starts a process.
 * @returns Exit code (null if gh could not start) and output.
 */
export declare function runGhTool(args: readonly string[], input: string | undefined, spawn: SpawnFn): Promise<RunResult>;
/**
 * Terminal input and output for the command.
 *
 * @param input - Where answers come from, usually standard input.
 * @param output - Standard output.
 * @param errors - Standard error.
 * @param isTTY - Whether a person is typing.
 * @returns Output functions and a question prompt that reads one line per answer.
 */
export declare function terminalIo(input: Readable, output: Writable, errors: Writable, isTTY: boolean): FeedbackIo & {
    readonly close: () => void;
};
/** The process pieces the command uses; tests pass fakes. */
export interface FeedbackProcess {
    /** Standard input. */
    readonly stdin: Readable & {
        readonly isTTY?: boolean;
    };
    /** Standard output. */
    readonly stdout: Writable & {
        readonly isTTY?: boolean;
    };
    /** Standard error. */
    readonly stderr: Writable;
    /** Node.js platform name. */
    readonly platform: string;
    /** Starts a process. */
    readonly spawn: SpawnFn;
}
/**
 * The running process's terminal streams, platform and process starter.
 *
 * @returns Pieces for {@link feedbackMain}.
 */
export declare function realProcess(): FeedbackProcess;
/**
 * Read the start of a UTF-8 text file, at most {@link MAX_ERROR_FILE_BYTES} bytes.
 *
 * @param path - The file to read.
 * @returns The decoded start of the file.
 * @throws If the file cannot be opened or read.
 */
export declare function readFileStart(path: string): string;
/**
 * Run the feedback command against the real terminal, browser and gh tool.
 *
 * @param argv - Arguments after the word "feedback".
 * @param info - Package metadata, CLI command string, and optional editor.
 * @param proc - Process pieces, usually from {@link realProcess}.
 * @returns The exit code.
 */
export interface FeedbackMainInfo {
    readonly pkg: {
        readonly name: string;
        readonly version: string;
    };
    readonly command: string;
    readonly editor?: string;
}
/** Run the interactive/CLI `feedback` subcommand with real or injected process I/O. */
export declare function feedbackMain(argv: readonly string[], info: FeedbackMainInfo, proc: FeedbackProcess): Promise<number>;
