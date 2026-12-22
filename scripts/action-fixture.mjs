#!/usr/bin/env node
/**
 * Builds the throwaway git repository that CI runs action.yml against, in the
 * directory named by the first argument:
 *
 *   leak   a staged file holding a synthetic provider key (secrets exits 1);
 *   clean  no findings (secrets exits 0).
 *
 * The key is assembled at run time, so this file stays clean under the
 * repository's own secrets scan. It is not a real credential. The key is also
 * written to the file named by SMOKE_SECRET_FILE, so the check script can assert
 * that it never reaches the SARIF output.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, kind] = process.argv.slice(2);
if (!dir || (kind !== "leak" && kind !== "clean")) {
  console.error("usage: action-fixture.mjs <dir> leak|clean");
  process.exit(2);
}
const token = `ghp_${"a1B2".repeat(8)}`;
mkdirSync(join(dir, "src"), { recursive: true });
writeFileSync(join(dir, "src", "app.ts"), "export const answer = 42;\n");
writeFileSync(join(dir, "src", "config.ts"), kind === "leak" ? `export const token = "${token}";\n` : "export const token = \"\";\n");
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
git("init", "-q");
git("add", ".");
if (process.env.SMOKE_SECRET_FILE) writeFileSync(process.env.SMOKE_SECRET_FILE, token);
console.log(`fixture ${kind} written to ${dir}`);
