#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { run } from "./cli.js";
import { feedbackMain, realProcess } from "./feedbackSystem.js";

const args = process.argv.slice(2);
if (args[0] === "feedback") {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
  process.exitCode = await feedbackMain(args.slice(1), pkg, "npx " + pkg.name, undefined, realProcess());
} else {
  process.exitCode = run(args, {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
