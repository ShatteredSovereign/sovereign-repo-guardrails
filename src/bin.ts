#!/usr/bin/env node
/**
 * Executable CLI entrypoint for sovereign-repo-guardrails.
 *
 * @packageDocumentation
 */
import { readFileSync } from "node:fs";
import { runCheckUpdate } from "./checkUpdate.js";
import { run } from "./runner.js";
import { processTerminalFacts } from "./starLinks.js";
import { feedbackMain, realProcess } from "./feedbackSystem.js";

const args = process.argv.slice(2);
if (args[0] === "check-update") {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
  process.exitCode = await runCheckUpdate(args.slice(1), pkg, {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
  }, { command: "npx " + pkg.name });
} else if (args[0] === "feedback") {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
  process.exitCode = await feedbackMain(args.slice(1), { pkg, command: "npx " + pkg.name }, realProcess());
} else if (args.length === 1 && (args[0] === "--version" || args[0] === "-v")) {
  // Only the version number, on stdout, with exit 0, like most command-line tools.
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  process.stdout.write(pkg.version + "\n");
} else {
  process.exitCode = run(args, {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  }, { terminal: (a) => processTerminalFacts(a, process.env) });
}
