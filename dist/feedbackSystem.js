/**
 * The real-world side of the feedback command: opening a browser, running
 * the gh tool, reading answers from the terminal. Each piece takes the
 * process pieces it needs as arguments so it can be tested without them.
 *
 * @packageDocumentation
 */
import { spawn as nodeSpawn } from "node:child_process";
import { closeSync, openSync, readSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { runFeedback } from "./feedbackCli.js";
import { showStarLinks } from "./cliStarLinks.js";
/**
 * The command that opens a link in the default browser on a platform.
 *
 * @param os - Node.js platform name.
 * @param url - The link.
 * @returns The program and its arguments; no shell is involved.
 */
export function openCommand(os, url) {
    if (os === "darwin")
        return { command: "open", args: [url] };
    if (os === "win32")
        return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
    return { command: "xdg-open", args: [url] };
}
/** How long to wait for the opener to finish before treating it as launched, in milliseconds. */
const OPEN_WAIT_MS = 1500;
/**
 * Open a GitHub link in the default browser, if there is one.
 *
 * @param url - Must start with https://github.com/.
 * @param os - Node.js platform name.
 * @param spawn - Starts a process.
 * @param waitMs - How long to wait for the opener to finish before treating it as running (browsers can outlive it).
 * @returns True when the opener started; false for another kind of link or no opener.
 */
export function openInBrowser(url, os, spawn, waitMs = OPEN_WAIT_MS) {
    if (!url.startsWith("https://github.com/"))
        return Promise.resolve(false);
    const { command, args } = openCommand(os, url);
    return new Promise((resolve) => {
        try {
            const child = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
            let settled = false;
            // Stay attached until the opener answers or the wait ends, so the program cannot exit with the answer unsettled.
            const settle = (opened) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                child.unref();
                resolve(opened);
            };
            const timer = setTimeout(() => {
                settle(true);
            }, waitMs);
            child.on("error", () => {
                settle(false);
            });
            child.on("close", (code) => {
                settle(code === 0);
            });
        }
        catch {
            resolve(false);
        }
    });
}
/**
 * Run the gh tool and collect its output.
 *
 * @param args - Arguments for gh.
 * @param input - Text for its standard input.
 * @param spawn - Starts a process.
 * @returns Exit code (null if gh could not start) and output.
 */
export function runGhTool(args, input, spawn) {
    return new Promise((resolve) => {
        let stdout = "";
        let stderr = "";
        const finish = (code) => {
            resolve({ code, stdout, stderr });
        };
        try {
            const child = spawn("gh", args, { stdio: "pipe", windowsHide: true });
            child.stdout?.on("data", (chunk) => {
                stdout += String(chunk);
            });
            child.stderr?.on("data", (chunk) => {
                stderr += String(chunk);
            });
            child.on("error", () => {
                finish(null);
            });
            child.on("close", (code) => {
                finish(typeof code === "number" ? code : null);
            });
            child.stdin?.on("error", () => undefined);
            child.stdin?.end(input);
        }
        catch {
            finish(null);
        }
    });
}
/**
 * Terminal input and output for the command.
 *
 * @param input - Where answers come from, usually standard input.
 * @param output - Standard output.
 * @param errors - Standard error.
 * @param isTTY - Whether a person is typing.
 * @returns Output functions and a question prompt that reads one line per answer.
 */
export function terminalIo(input, output, errors, isTTY) {
    const lines = [];
    const waiting = [];
    let closed = false;
    const reader = createInterface({ input });
    reader.on("line", (line) => {
        const next = waiting.shift();
        if (next === undefined)
            lines.push(line);
        else
            next(line);
    });
    reader.on("close", () => {
        closed = true;
        for (const next of waiting.splice(0))
            next("");
    });
    return {
        out: (text) => output.write(text),
        err: (text) => errors.write(text),
        interactive: isTTY,
        ask: (question) => {
            output.write(question);
            const queued = lines.shift();
            if (queued !== undefined)
                return Promise.resolve(queued);
            if (closed)
                return Promise.resolve("");
            return new Promise((resolve) => waiting.push(resolve));
        },
        close: () => {
            reader.close();
        },
    };
}
/**
 * The running process's terminal streams, platform and process starter.
 *
 * @returns Pieces for {@link feedbackMain}.
 */
export function realProcess() {
    return { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, platform: process.platform, spawn: nodeSpawn };
}
/**
 * Most bytes read from an attached log: four bytes per character of the 200,000 characters the
 * report keeps, so a huge log is never loaded whole.
 */
const MAX_ERROR_FILE_BYTES = 800_000;
/**
 * Read the start of a UTF-8 text file, at most {@link MAX_ERROR_FILE_BYTES} bytes.
 *
 * @param path - The file to read.
 * @returns The decoded start of the file.
 * @throws If the file cannot be opened or read.
 */
export function readFileStart(path) {
    const fd = openSync(path, "r");
    try {
        const buffer = Buffer.alloc(MAX_ERROR_FILE_BYTES);
        // No position: pipes and other streams that cannot seek (/dev/stdin) are read from where they are.
        let bytes = 0;
        while (bytes < buffer.length) {
            const got = readSync(fd, buffer, bytes, buffer.length - bytes, null);
            if (got === 0)
                break;
            bytes += got;
        }
        return buffer.toString("utf8", 0, bytes);
    }
    finally {
        closeSync(fd);
    }
}
/**
 * Run the feedback command against the real terminal, browser and gh tool.
 *
 * @param argv - Arguments after the word "feedback".
 * @param pkg - Package name and version.
 * @param command - How the tool is run, for the help text.
 * @param editor - The editor and its version, if the tool runs inside one.
 * @param proc - Process pieces, usually from {@link realProcess}.
 * @returns The exit code.
 */
export async function feedbackMain(argv, pkg, command, editor, proc) {
    const io = terminalIo(proc.stdin, proc.stdout, proc.stderr, proc.stdin.isTTY === true);
    // Links only for a person at a terminal, never in CI or when output is piped (cliStarLinks.ts).
    const ioWithLinks = {
        ...io,
        starLinks: showStarLinks({
            stdoutIsTty: proc.stdout.isTTY === true,
            stdinIsTty: proc.stdin.isTTY === true,
            env: process.env,
            argv,
        }),
    };
    const runtime = {
        pkg,
        ...(editor === undefined ? {} : { editor }),
        readFile: (path) => readFileStart(path),
        writeFile: (path, text) => {
            writeFileSync(path, text, "utf8");
        },
        openUrl: (url) => openInBrowser(url, proc.platform, proc.spawn),
        runGh: (args, input) => runGhTool(args, input, proc.spawn),
    };
    try {
        return await runFeedback(argv, ioWithLinks, runtime, command);
    }
    finally {
        io.close();
    }
}
