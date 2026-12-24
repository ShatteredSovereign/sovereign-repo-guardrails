/**
 * Smoke scenario for sovereign-repo-guardrails, run against the installed package.
 *
 * Builds a throwaway git repository that trips every rule, then drives the
 * installed `sovereign-repo-guardrails` binary the way the README shows: each command,
 * the `--json` and `--fail` variants, the documented exit codes, and the
 * failure modes a new user hits first (no TypeScript, TypeScript 7, a
 * mistyped --root, an unreachable registry).
 *
 * Secret-shaped strings are assembled at run time so this file stays clean
 * under the repository's own `secrets` scan. None is a real credential.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode, scanText } from "sovereign-repo-guardrails";

const bin = join(process.cwd(), "node_modules", ".bin", process.platform === "win32" ? "sovereign-repo-guardrails.cmd" : "sovereign-repo-guardrails");
const fill = (n) => "a1B2".repeat(Math.ceil(n / 4)).slice(0, n);
const fake = {
  anthropic: `sk-ant-${fill(30)}`,
  github: `ghp_${fill(30)}`,
  openai: `sk-proj-${fill(30)}`,
  bearer: `Bearer ${fill(30)}`,
  pem: ["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" "),
};
// A private key is flagged for its key material, not for its header: a complete block, a header in prose.
const pemBlock = [fake.pem, fill(64), fake.pem.replace("BEGIN", "END")].join("\n");
const pemProse = `The scanner looks for ${fake.pem} followed by key material.\n`;

/** Run the installed CLI in `cwd`; returns exit code and output. */
function cli(cwd, ...args) {
  const result = spawnSync(bin, args, { cwd, encoding: "utf8", shell: process.platform === "win32" });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

/** Write `files` (path to contents) under `root`. */
function write(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), contents);
  }
}

const sandbox = mkdtempSync(join(tmpdir(), "guardrails-sample-"));
const repo = join(sandbox, "sample");
mkdirSync(repo);
write(repo, {
  "package.json": JSON.stringify({ name: "sample", private: true, type: "module" }),
  "src/config.ts": [
    `export const key = "${fake.anthropic}";`,
    `export const header = "${fake.bearer}";`,
    `export const allowed = "${fake.github}"; // guardrails:allow`,
    "export function used(): number { return 1; }",
    "export function unused(): number { return 2; }",
    "export function onlyTests(): number { return 3; }",
    "export function ownFile(): number { return used() + 1; }",
    "export const twice = ownFile();",
    "",
  ].join("\n"),
  "src/app.ts": [
    'import { used } from "./config.js";',
    'import * as cp from "node:child_process";',
    "export function main(): void {",
    "  try { used(); } catch {}",
    '  const fs = require("fs");',
    '  eval("1 + 1");',
    '  cp.exec("ls");',
    "  console.log(fs);",
    "}",
    "",
  ].join("\n"),
  "src/index.ts": 'export { main } from "./app.js";\n',
  "test/config.test.ts": 'import { onlyTests } from "../src/config.js";\nonlyTests();\n',
  ".env": `OPENAI_API_KEY=${fake.openai}\nEMPTY_TOKEN=\nCALLBACK_SECRET=https://example.com/cb\n`,
  "keys/id_rsa": `${pemBlock}\n`,
  "docs/notes.md": pemProse,
  "src/fixture.ts": `// secret-scan: allow public test fixture\nexport const fixture = "${fake.github}";\n`,
  ".gitignore": "node_modules\nignored-secret.ts\n",
});
const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
git("init", "-q");
git("add", "package.json", "src", "test", ".env", "keys", "docs", ".gitignore");
git("-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "commit", "-qm", "sample");
write(repo, {
  "untracked.ts": `export const t = "${fake.github}";\n`,
  "ignored-secret.ts": `export const t = "${fake.github}";\n`,
});

const checks = [
  [
    "feedback: prints a pre-filled issue link, sends nothing and removes secrets",
    () => {
      // Run the installed script with node directly: through the Windows .cmd shim a shell
      // would split an argument that contains a space.
      const script = join(process.cwd(), "node_modules", "sovereign-repo-guardrails", "dist", "bin.js");
      const r = spawnSync(process.execPath, [script, "feedback", "--bug", "--title", "Smoke", "--message", "Smoke test report", "--error", `failed with ${fake.openai}`, "--no-open"], {
        encoding: "utf8",
        input: "",
      });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /https:\/\/github\.com\/ShatteredSovereign\/sovereign-repo-guardrails\/issues\/new\?template=bug_report\.yml&title=Smoke/);
      assert.match(r.stdout, /nothing has been sent/);
      assert.ok(!r.stdout.includes(fake.openai), "the key must not be in the draft");
    },
  ],
  [
    "help prints usage and exits 0",
    () => {
      const r = cli(repo, "help");
      assert.equal(r.code, ExitCode.Ok);
      assert.match(r.out, /^Usage: sovereign-repo-guardrails <command>/);
    },
  ],
  [
    "secrets: finds each kind in tracked files, never prints the text, exits 1",
    () => {
      const r = cli(repo, "secrets");
      assert.equal(r.code, ExitCode.Findings);
      for (const line of [".env:1  provider-key", ".env:1  env-assignment", "keys/id_rsa:1  private-key", "src/config.ts:1  provider-key", "src/config.ts:2  bearer-token"]) {
        assert.ok(r.out.includes(line), `missing "${line}" in:\n${r.out}`);
      }
      assert.ok(!r.out.includes("src/config.ts:3"), "guardrails:allow line was reported");
      assert.ok(r.out.includes("untracked.ts:1  provider-key"), "untracked non-gitignored file was not scanned");
      assert.ok(!r.out.includes("ignored-secret.ts"), "gitignored file scanned without --all");
      assert.ok(!r.out.includes("docs/notes.md"), "a private-key header in prose was reported");
      assert.ok(!r.out.includes("src/fixture.ts"), "a reasoned secret-scan: allow line was reported");
      for (const secret of Object.values(fake)) assert.ok(!r.out.includes(secret), "secret text leaked into output");
    },
  ],
  [
    "secrets --all includes gitignored files; --json is valid JSON",
    () => {
      assert.ok(cli(repo, "secrets", "--all").out.includes("untracked.ts:1  provider-key"));
      assert.ok(cli(repo, "secrets", "--all").out.includes("ignored-secret.ts:1  provider-key"));
      const json = JSON.parse(cli(repo, "secrets", "--json").out);
      assert.ok(Array.isArray(json.findings) && json.findings.length >= 5);
    },
  ],
  [
    "dead-exports: unused, tests-only and own-file-only; --fail exits 1",
    () => {
      const r = cli(repo, "dead-exports", "--entry", "src/index.ts");
      assert.equal(r.code, ExitCode.Ok, r.err);
      for (const line of ["src/config.ts:5  unused  unused", "src/config.ts:6  onlyTests  tests-only", "src/config.ts:7  ownFile  own-file-only"]) {
        assert.ok(r.out.includes(line), `missing "${line}" in:\n${r.out}`);
      }
      assert.ok(!r.out.includes(" used "), "a used export was reported");
      assert.equal(cli(repo, "dead-exports", "--entry", "src/index.ts", "--fail").code, ExitCode.Findings);
    },
  ],
  [
    "ratchet: --update writes a baseline, a rise fails, --update refuses to loosen",
    () => {
      const first = cli(repo, "ratchet", "--update");
      assert.equal(first.code, ExitCode.Ok, first.err);
      assert.match(first.out, /emptyCatch: 1\nrequireInFunction: 1\nlongFunction: 0\ndangerousCall: 2\n/);
      assert.equal(cli(repo, "ratchet").code, ExitCode.Ok);
      appendFileSync(join(repo, "src/app.ts"), 'export function more(): void { try { JSON.parse("x"); } catch {} }\n');
      const worse = cli(repo, "ratchet");
      assert.equal(worse.code, ExitCode.Findings);
      assert.match(worse.out, /REGRESSION emptyCatch: 1 -> 2/);
      assert.equal(cli(repo, "ratchet", "--update").code, ExitCode.Findings);
    },
  ],
  [
    "a mistyped --src exits 2 for dead-exports and ratchet instead of passing",
    () => {
      for (const command of ["dead-exports", "ratchet"]) {
        const r = cli(repo, command, "--src", "srcc");
        assert.equal(r.code, ExitCode.Failure, command);
        assert.match(r.err, /Source directory not found: srcc/);
      }
      assert.equal(cli(repo, "dead-exports", "--src", ".", "--fail").code, ExitCode.Findings);
    },
  ],
  [
    "audit: a lockfile pinning a known-vulnerable package fails at the default level",
    () => {
      const dir = join(sandbox, "audited");
      write(dir, { "package.json": JSON.stringify({ name: "audited", private: true, dependencies: { minimist: "1.2.5" } }) });
      const lock = spawnSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit"], { cwd: dir, stdio: "pipe", shell: process.platform === "win32" });
      assert.equal(lock.status, 0, String(lock.stderr));
      const r = cli(dir, "audit");
      assert.equal(r.code, ExitCode.Findings, r.out + r.err);
      assert.match(r.out, /critical {2}minimist {2}direct {2}fix: compatible/);
      assert.equal(cli(dir, "audit", "--fail-on", "none").code, ExitCode.Ok);
    },
  ],
  [
    "audit: an unreachable registry exits 2 and says why",
    () => {
      const dir = join(sandbox, "audited");
      const r = spawnSync(bin, ["audit"], { cwd: dir, encoding: "utf8", shell: process.platform === "win32", env: { ...process.env, npm_config_registry: "http://127.0.0.1:9/" } });
      assert.equal(r.status, ExitCode.Failure);
      assert.match(r.stdout, /audit unavailable \(.+\)/);
    },
  ],
  [
    "a mistyped --root exits 2 instead of passing",
    () => {
      const r = cli(repo, "secrets", "--root", join(repo, "no-such-dir"));
      assert.equal(r.code, ExitCode.Failure);
      assert.match(r.err, /Root directory not found/);
    },
  ],
  [
    "TypeScript 7 in the project is skipped for a usable copy, or explained",
    () => {
      const dir = join(sandbox, "ts7");
      write(dir, {
        "package.json": "{}",
        "src/a.ts": "export const a = 1;\n",
        "node_modules/typescript/package.json": '{"name":"typescript","version":"7.0.2","main":"index.js"}',
        "node_modules/typescript/index.js": 'module.exports = { version: "7.0.2", versionMajorMinor: "7.0" };\n',
      });
      const r = cli(dir, "dead-exports");
      // The consumer project has TypeScript 6 installed next to sovereign-repo-guardrails, so that copy is used.
      assert.equal(r.code, ExitCode.Ok, r.err);
    },
  ],
  [
    "a real pre-commit hook running secrets --staged blocks a leaking commit and allows a clean one",
    () => {
      const dir = join(sandbox, "hooked");
      write(dir, { "clean.txt": "nothing here\n" });
      const run = (...args) => spawnSync("git", ["-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", ...args], { cwd: dir, encoding: "utf8" });
      run("init", "-q");
      const cliScript = join(process.cwd(), "node_modules", "sovereign-repo-guardrails", "dist", "bin.js").replaceAll("\\", "/");
      writeFileSync(join(dir, ".git", "hooks", "pre-commit"), `#!/bin/sh\nexec node "${cliScript}" secrets --staged\n`, { mode: 0o755 });
      run("add", "clean.txt");
      assert.equal(run("commit", "-qm", "clean").status, 0, "a clean commit must pass the hook");
      write(dir, { "leak.txt": `key = ${fake.anthropic}\n` });
      run("add", "leak.txt");
      const blocked = run("commit", "-qm", "leak");
      assert.notEqual(blocked.status, 0, "a commit with a staged secret must be blocked");
      assert.match(blocked.stderr, /leak\.txt:1 {2}provider-key/);
      write(dir, { "leak.txt": "fixed in the working tree only\n" });
      assert.notEqual(run("commit", "-qm", "still staged").status, 0, "the staged secret must still block after the working copy is fixed");
    },
  ],
  [
    "secrets --format sarif writes SARIF 2.1.0 from the installed package, without the matched text",
    () => {
      const dir = join(sandbox, "sarif");
      write(dir, { "src/leak.ts": `const k = "${fake.github}";\n`, "src/ok.ts": "export const a = 1;\n" });
      const r = cli(dir, "secrets", "--all", "--format", "sarif");
      assert.equal(r.code, ExitCode.Findings, r.err);
      const log = JSON.parse(r.out);
      assert.equal(log.version, "2.1.0");
      assert.equal(log.runs[0].results.length, 1);
      assert.equal(log.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, "src/leak.ts");
      assert.ok(!r.out.includes(fake.github), "the SARIF output must not contain the matched text");
      const json = cli(dir, "secrets", "--all", "--format", "json");
      assert.deepEqual(JSON.parse(json.out).findings, JSON.parse(cli(dir, "secrets", "--all", "--json").out).findings);
    },
  ],
  [
    "ratchet --format sarif reports a regression from the installed package",
    () => {
      const dir = join(sandbox, "sarif-ratchet");
      write(dir, { "src/a.ts": "try { f(); } catch {}\n" });
      assert.equal(cli(dir, "ratchet", "--update").code, ExitCode.Ok);
      write(dir, { "src/b.ts": "try { g(); } catch {}\n" });
      const r = cli(dir, "ratchet", "--format", "sarif");
      assert.equal(r.code, ExitCode.Findings, r.err);
      const log = JSON.parse(r.out);
      assert.equal(log.runs[0].results[0].ruleId, "ratchet/emptyCatch");
    },
  ],
  [
    "library API: scanText reports kind and line only",
    () => {
      assert.deepEqual(scanText("a.ts", `x\nconst k = "${fake.github}";\n`), [{ file: "a.ts", line: 2, kind: "provider-key" }]);
    },
  ],
];

let failed = 0;
try {
  for (const [name, fn] of checks) {
    try {
      fn();
      console.log(`ok   ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL ${name}\n${String(err?.stack ?? err)}`);
    }
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
if (failed > 0) {
  console.error(`${String(failed)} smoke check(s) failed`);
  process.exit(1);
}
