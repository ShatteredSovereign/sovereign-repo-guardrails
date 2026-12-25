import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/runner.js";
import { parseUnifiedDiff, readDiffRange, validateGitRef, validateMaxCommits } from "../src/secrets/gitScan.js";
import { scanSecrets } from "../src/secrets/scan.js";
import { ExitCode } from "../src/types.js";
import { git } from "./helpers/git.js";
import { fakeSecrets } from "./helpers/secrets.js";

const dirs: string[] = [];

function makeGitRepo(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "guardrails-gitscan-"));
  dirs.push(dir);
  git(dir, "init");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test");
  return dir;
}

function capture(): { out: string[]; err: string[]; io: { out: (t: string) => void; err: (t: string) => void } } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (t) => out.push(t), err: (t) => err.push(t) } };
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe("git ref and max-commits validation", () => {
  it("accepts normal branch, tag, SHA, and relative refs", () => {
    expect(validateGitRef("main")).toBe("main");
    expect(validateGitRef("origin/main")).toBe("origin/main");
    expect(validateGitRef("HEAD~1")).toBe("HEAD~1");
    expect(validateGitRef("v1.2.3")).toBe("v1.2.3");
  });

  it("rejects option injection, range syntax, control bytes, whitespace, and shell metacharacters", () => {
    const bad = [
      "",
      "-n",
      "--upload-pack=evil",
      "HEAD~2..HEAD",
      "main;echo pwned",
      "main && id",
      "$(whoami)",
      "`id`",
      "main\x00bad",
      "main\nHEAD",
      "main with space",
      "main|cat",
      "main>out",
      "main*glob",
    ];
    for (const ref of bad) {
      expect(() => validateGitRef(ref)).toThrow(/Invalid git ref/);
    }
  });

  it("rejects non-positive or non-integer maxCommits", () => {
    expect(validateMaxCommits(1)).toBe(1);
    for (const n of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => validateMaxCommits(n)).toThrow(/Invalid --max-commits/);
    }
  });
});

describe("parseUnifiedDiff edge cases", () => {
  it("handles deleted files, binary markers, and malformed hunk headers", () => {
    const diff = [
      "diff --git a/deleted.ts b/deleted.ts",
      "--- a/deleted.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-old line",
      "diff --git a/img.png b/img.png",
      "Binary files /dev/null and b/img.png differ",
      "diff --git a/weird.ts b/weird.ts",
      "+++ b/weird.ts",
      "@@ malformed @@",
      "+ignored because hunk header was invalid",
      "diff --git no-b-marker",
      "+ignored",
    ].join("\n");
    const parsed = parseUnifiedDiff(diff, "abc1234");
    expect(parsed).toEqual([{ file: "img.png", commit: "abc1234", binary: true, hunks: [] }]);
  });
});

describe("secrets --history", () => {
  it("finds a secret added in an earlier commit and later deleted, with commit SHA and zero raw secret leakage", () => {
    const repo = makeGitRepo();
    const leaked = fakeSecrets.githubToken();
    writeFileSync(path.join(repo, "app.ts"), `const token = "${leaked}";\n`);
    git(repo, "add", "app.ts");
    git(repo, "commit", "-m", "add secret");
    const badSha = git(repo, "rev-parse", "HEAD").trim();

    writeFileSync(path.join(repo, "app.ts"), 'const token = "clean";\n');
    git(repo, "add", "app.ts");
    git(repo, "commit", "-m", "remove secret");

    // Working tree is clean.
    expect(scanSecrets(repo).findings).toEqual([]);

    // History scan catches the deleted secret in the root commit.
    const result = scanSecrets(repo, { history: true });
    expect(result.findings).toEqual([{ file: "app.ts", line: 1, kind: "provider-key", commit: badSha }]);
    expect(result.commitsScanned).toBe(2);
    expect(result.historyTruncated).toBe(false);

    // CLI text and SARIF output include commit metadata and never leak the raw secret.
    const textCap = capture();
    expect(run(["secrets", "--history", "--root", repo], textCap.io)).toBe(ExitCode.Findings);
    const stdout = textCap.out.join("");
    expect(stdout).toContain(badSha.slice(0, 7));
    expect(stdout).toContain("app.ts:1  provider-key");
    expect(stdout).not.toContain(leaked);

    const sarifCap = capture();
    expect(run(["secrets", "--history", "--format", "sarif", "--root", repo], sarifCap.io)).toBe(ExitCode.Findings);
    const sarifText = sarifCap.out.join("");
    expect(sarifText).toContain(badSha);
    expect(sarifText).not.toContain(leaked);
  });

  it("surfaces truncation explicitly when more commits exist than --max-commits", () => {
    const repo = makeGitRepo();
    for (let i = 1; i <= 3; i += 1) {
      writeFileSync(path.join(repo, "file.txt"), `line ${String(i)}\n`);
      git(repo, "add", "file.txt");
      git(repo, "commit", "-m", `c${String(i)}`);
    }
    const result = scanSecrets(repo, { history: true, maxCommits: 2 });
    expect(result.commitsScanned).toBe(2);
    expect(result.historyTruncated).toBe(true);

    const cap = capture();
    expect(run(["secrets", "--history", "--max-commits", "2", "--root", repo], cap.io)).toBe(ExitCode.Ok);
    expect(cap.out.join("")).toContain("History scan capped at 2 commits");
  });
});

describe("secrets --base <ref>", () => {
  it("scans only added/modified lines in <ref>...HEAD, including multi-line PEM keys and binary skips", () => {
    const repo = makeGitRepo();
    const oldSecret = fakeSecrets.githubToken();
    writeFileSync(path.join(repo, "legacy.ts"), `const old = "${oldSecret}";\n`);
    git(repo, "add", "legacy.ts");
    git(repo, "commit", "-m", "base commit");
    const baseSha = git(repo, "rev-parse", "HEAD").trim();

    const newSecret = fakeSecrets.xai();
    writeFileSync(path.join(repo, "new.ts"), `// header\nconst added = "${newSecret}";\n`);
    writeFileSync(path.join(repo, "bin.dat"), Buffer.from([0, 1, 2, 3, 255]));
    git(repo, "add", "new.ts", "bin.dat");
    git(repo, "commit", "-m", "feature commit");

    const result = scanSecrets(repo, { base: baseSha });
    expect(result.findings).toEqual([{ file: "new.ts", line: 2, kind: "provider-key" }]);
    expect(result.skippedByReason.binary).toBe(1);
    expect(result.complete).toBe(true);

    const cap = capture();
    expect(run(["secrets", "--base", baseSha, "--format", "sarif", "--root", repo], cap.io)).toBe(ExitCode.Findings);
    expect(cap.out.join("")).not.toContain(newSecret);
  });

  it("fails closed on oversized diff hunks, unknown refs, injected refs, and mode conflicts", () => {
    const repo = makeGitRepo();
    writeFileSync(path.join(repo, "a.txt"), "hello\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-m", "init");
    const baseSha = git(repo, "rev-parse", "HEAD").trim();

    writeFileSync(path.join(repo, "big.txt"), "a".repeat(200) + "\n");
    git(repo, "add", "big.txt");
    git(repo, "commit", "-m", "big");

    const oversized = scanSecrets(repo, { base: baseSha, maxFileBytes: 50 });
    expect(oversized.complete).toBe(false);
    expect(oversized.incompleteFiles).toEqual([{ file: "big.txt", reason: "too-large" }]);

    const badRef = capture();
    expect(run(["secrets", "--base=--upload-pack=evil", "--root", repo], badRef.io)).toBe(ExitCode.Failure);
    expect(badRef.err.join("")).toMatch(/Invalid git ref/);

    const unknownRef = capture();
    expect(run(["secrets", "--base", "does-not-exist-ref", "--root", repo], unknownRef.io)).toBe(ExitCode.Failure);
    expect(unknownRef.err.join("")).toMatch(/git rev-parse failed/);

    const conflict = capture();
    expect(run(["secrets", "--history", "--base", baseSha, "--root", repo], conflict.io)).toBe(ExitCode.Failure);
    expect(conflict.err.join("")).toMatch(/cannot be combined/);

    expect(() => readDiffRange("/nonexistent-guardrails-dir-xyz", "HEAD")).toThrow(/git rev-parse failed/);

    const badNum = capture();
    expect(run(["secrets", "--history", "--max-commits", "notanumber", "--root", repo], badNum.io)).toBe(ExitCode.Failure);
    expect(badNum.err.join("")).toMatch(/Invalid --max-commits/);
  });
});
