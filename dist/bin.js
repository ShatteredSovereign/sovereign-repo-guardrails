#!/usr/bin/env node
/**
 * Executable CLI entrypoint for sovereign-repo-guardrails.
 *
 * @packageDocumentation
 */
import { readFileSync } from "node:fs";
import { unexpectedVersionArgs, versionOnly } from "./cliParse.js";
import { handleUpdateCommand } from "./updateCommand.js";
import { buildAgeHintLine, TOOL_RELEASE_DATE } from "./updateNotice.js";
import { run } from "./runner.js";
import { processTerminalFacts } from "./starLinks.js";
import { feedbackMain, realProcess } from "./feedbackSystem.js";
const args = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const io = {
    out: (text) => { void process.stdout.write(text); },
    err: (text) => { void process.stderr.write(text); },
};
if (args[0] === "check-update" || args[0] === "update") {
    process.exitCode = await handleUpdateCommand(args[0], args.slice(1), {
        pkg,
        io,
        options: {
            command: "npx " + pkg.name,
            ...(process.argv[1] !== undefined ? { scriptPath: process.argv[1] } : {}),
            env: process.env,
        },
    });
}
else if (args[0] === "feedback") {
    process.exitCode = await feedbackMain(args.slice(1), { pkg, command: "npx " + pkg.name }, realProcess());
}
else if (versionOnly(args)) {
    // Only the version number, on stdout, with exit 0, like most command-line tools.
    process.stdout.write(pkg.version + "\n");
}
else if (unexpectedVersionArgs(args)) {
    process.stderr.write("Unexpected argument with --version.\n");
    process.exitCode = 2;
}
else {
    process.exitCode = run(args, {
        out: (text) => process.stdout.write(text),
        err: (text) => process.stderr.write(text),
    }, { terminal: (a) => processTerminalFacts(a, process.env) });
}
// Offline build-age hint: stderr only, interactive terminals only, zero network calls.
const ageHint = buildAgeHintLine({
    toolName: pkg.name,
    version: pkg.version,
    releaseDate: TOOL_RELEASE_DATE,
    now: new Date(),
    isStderrTty: process.stderr.isTTY,
    argv: args,
    env: process.env,
});
if (ageHint !== null)
    process.stderr.write(ageHint + "\n");
