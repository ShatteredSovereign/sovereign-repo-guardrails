#!/usr/bin/env node
/**
 * Scan text and a throwaway git repository with the library API.
 *
 * The "secret" below is assembled at run time from pieces, so this file itself
 * never contains credential-shaped text. It is AWS's published example key.
 *
 * Run from the repository root after `npm run build`:
 *   node examples/scan-secrets.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanSecrets, scanText } from "../dist/index.js";

const exampleKey = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");

console.log("scanText findings:", JSON.stringify(scanText("config.txt", `aws_access_key_id = ${exampleKey}\n`)));
console.log("placeholder, not reported:", JSON.stringify(scanText("config.txt", "aws_access_key_id = AKIAXXXXXXXXXXXXXXXX\n")));

const root = mkdtempSync(join(tmpdir(), "guardrails-example-"));
try {
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  writeFileSync(join(root, "deploy.env"), `AWS_ACCESS_KEY_ID=${exampleKey}\n`);
  writeFileSync(join(root, "untracked.env"), `AWS_ACCESS_KEY_ID=${exampleKey}\n`);
  git("add", "deploy.env");

  const tracked = scanSecrets(root);
  console.log("tracked scan:", JSON.stringify(tracked.findings), `files scanned: ${String(tracked.filesScanned)}`);
  const all = scanSecrets(root, { all: true });
  console.log("scan of every file:", JSON.stringify(all.findings), `files scanned: ${String(all.filesScanned)}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
