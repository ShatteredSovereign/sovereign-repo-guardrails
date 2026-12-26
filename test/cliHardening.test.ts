/**
 * Built-binary CLI fail-closed checks. Spawns `process.execPath` against
 * `dist/bin.js` so the suite stays Windows and macOS safe (never `npm`).
 */
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeProject } from "./helpers/project.js";

const repoRoot = path.join(import.meta.dirname, "..");
const cli = path.join(repoRoot, "dist", "bin.js");
const version = (JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { version: string }).version;

function runBuilt(args: string[], cwd = repoRoot): { stdout: string; stderr: string; status: number | null } {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "", cwd });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

function expectFailClosed(args: string[], cwd = repoRoot): { stdout: string; stderr: string; status: number | null } {
  const result = runBuilt(args, cwd);
  expect(result.status).toBe(2);
  expect(result.stderr).toMatch(/\S/);
  expect(result.stderr).not.toMatch(/\n\s+at\s+/);
  expect(result.stdout).not.toBe(`${version}\n`);
  return result;
}

describe("built CLI unknown-flag hardening", () => {
  it.each([
    ["--help"],
    ["-h"],
    ["help"],
    ["--version"],
    ["-v"],
    ["secrets", "--help"],
    ["dead-exports", "--help"],
    ["audit", "-h"],
    ["ratchet", "--help"],
    ["feedback", "--help"],
    ["check-update", "--help"],
    ["update", "--help"],
  ])("accepts %j as a help or version request", (...args) => {
    const result = runBuilt(args);
    expect(result.status).toBe(0);
    expect(result.stderr).not.toMatch(/\n\s+at\s+/);
    if (args[0] === "--version" || args[0] === "-v") expect(result.stdout).toBe(`${version}\n`);
    else expect(result.stdout).toMatch(/Usage:/);
  });

  it.each([
    ["--help", "--bogus"],
    ["-h", "--bogus"],
    ["help", "--bogus"],
    ["--version", "--nope"],
    ["-v", "--nope"],
    ["--version", "extra"],
    ["secrets", "--bogus"],
    ["dead-exports", "--bogus"],
    ["audit", "--bogus"],
    ["ratchet", "--bogus"],
    ["feedback", "--bogus"],
    ["check-update", "--bogus"],
    ["update", "--bogus"],
    ["check-update", "--help", "--bogus"],
    ["update", "--help", "--nope"],
    ["feedback", "--help", "--bogus"],
    ["--help", "extra"],
    ["help", "extra"],
    ["secrets", "--help", "extra"],
    ["check-update", "--help", "extra"],
    ["update", "--help", "extra"],
    ["feedback", "--help", "extra"],
    ["secrets", "--root"],
    ["secrets", "--format", "xml"],
    ["audit", "--fail-on", "nope"],
    ["ratchet", "--max-function-lines", "abc"],
    ["secrets", "--max-commits"],
    ["dead-exports", "--src"],
  ])("rejects %j with exit 2 and no stack trace", (...args) => {
    const result = expectFailClosed(args);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/Unknown|Unexpected|missing|must be|argument|does not accept|Invalid/i);
  });

  it("keeps temporary project roots inside the canonical temp directory", () => {
    const root = makeProject({ "ok.ts": "export {};\n" });
    const realRoot = realpathSync(root);
    const realTmp = realpathSync(tmpdir());
    const rel = path.relative(realTmp, realRoot);
    expect(rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel))).toBe(true);
  });
});
