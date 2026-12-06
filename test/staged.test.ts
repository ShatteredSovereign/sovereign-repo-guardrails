import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ExitCode, run, scanSecrets } from "../src/index.js";
import { stagedFiles } from "../src/gitIndex.js";
import type { StagedFile } from "../src/gitIndex.js";
import { committedRepo, git, stageRaw } from "./helpers/git.js";
import { capture, makeProject } from "./helpers/project.js";
import { fakeSecrets } from "./helpers/secrets.js";

const secretLine = (): string => `const key = "${fakeSecrets.anthropic()}";\n`;
const clean = "export const a = 1;\n";
const stage = (root: string, ...files: string[]): void => {
  git(root, "add", "--", ...files);
};
const listed = (root: string, maxBytes = 1_000_000, batchBytes?: number): StagedFile[] => [...stagedFiles(root, maxBytes, batchBytes)];

describe("scanSecrets --staged reads the index, not the working tree", () => {
  it("reports a secret that is staged even though the working copy was fixed afterwards", () => {
    const root = committedRepo({ "a.ts": clean });
    writeFileSync(path.join(root, "a.ts"), secretLine());
    stage(root, "a.ts");
    writeFileSync(path.join(root, "a.ts"), clean);
    expect(scanSecrets(root, { staged: true }).findings.map((f) => f.file)).toEqual(["a.ts"]);
    expect(scanSecrets(root).findings).toEqual([]); // The default scan reads the working tree and misses it.
  });

  it("ignores a secret that is only in the working tree, and one already committed", () => {
    const root = committedRepo({ "old.ts": secretLine(), "a.ts": clean });
    writeFileSync(path.join(root, "a.ts"), secretLine());
    writeFileSync(path.join(root, "untracked.ts"), secretLine());
    expect(scanSecrets(root, { staged: true })).toMatchObject({ findings: [], filesScanned: 0 });
  });

  it("scans only the staged half of a partly staged file", () => {
    const root = committedRepo({ "a.ts": clean });
    writeFileSync(path.join(root, "a.ts"), `${clean}// staged\n`);
    stage(root, "a.ts");
    writeFileSync(path.join(root, "a.ts"), `${clean}// staged\n${secretLine()}`);
    expect(scanSecrets(root, { staged: true })).toMatchObject({ findings: [], filesScanned: 1 });
  });

  it("scans the new name of a renamed file and nothing for a deletion", () => {
    const root = committedRepo({ "a.ts": secretLine(), "gone.ts": clean });
    git(root, "mv", "a.ts", "b.ts");
    git(root, "rm", "-q", "gone.ts");
    const result = scanSecrets(root, { staged: true });
    expect(result.findings.map((f) => f.file)).toEqual(["b.ts"]);
    expect(result.filesScanned).toBe(1);
  });

  it("works before the first commit", () => {
    const root = makeProject({ "a.ts": secretLine() });
    git(root, "init", "-q");
    stage(root, "a.ts");
    expect(scanSecrets(root, { staged: true }).findings).toHaveLength(1);
  });

  it("an empty index is a clean pass with zero files", () => {
    expect(scanSecrets(committedRepo({ "a.ts": clean }), { staged: true })).toMatchObject({ findings: [], filesScanned: 0, filesSkipped: 0 });
  });

  it("from a subdirectory, lists only files under it, with paths relative to it", () => {
    const root = committedRepo({ "keep.ts": clean });
    mkdirSync(path.join(root, "pkg"));
    writeFileSync(path.join(root, "pkg", "in.ts"), secretLine());
    writeFileSync(path.join(root, "out.ts"), secretLine());
    stage(root, "pkg/in.ts", "out.ts");
    expect(scanSecrets(path.join(root, "pkg"), { staged: true }).findings.map((f) => f.file)).toEqual(["in.ts"]);
  });

  it("handles awkward file names", () => {
    const names = ["with space.ts", "naïve-ünï.ts", "quote'd.ts", "new\nline.ts"];
    const root = committedRepo({});
    const usable = names.filter((name) => {
      try {
        writeFileSync(path.join(root, name), secretLine());
        return true;
      } catch {
        return false; // Windows refuses a newline in a name.
      }
    });
    stage(root, ...usable);
    expect(scanSecrets(root, { staged: true }).findings.map((f) => f.file).sort()).toEqual([...usable].sort());
  });

  it("is not fooled by the user's colour or rename settings", () => {
    const root = committedRepo({ "a.ts": secretLine() });
    git(root, "mv", "a.ts", "b.ts");
    git(root, "config", "color.diff", "always");
    git(root, "config", "color.ui", "always");
    git(root, "config", "diff.renames", "copies");
    git(root, "config", "diff.external", "false");
    expect(scanSecrets(root, { staged: true }).findings.map((f) => f.file)).toEqual(["b.ts"]);
  });

  it("honours the temporary index git uses for `git commit <paths>`", () => {
    const root = committedRepo({ "a.ts": clean, "b.ts": clean });
    writeFileSync(path.join(root, "a.ts"), secretLine());
    writeFileSync(path.join(root, "b.ts"), secretLine());
    const real = path.join(root, ".git", "index");
    const temporary = `${real}.tmp`;
    git(root, "read-tree", "HEAD");
    stage(root, "a.ts");
    const saved = process.env.GIT_INDEX_FILE;
    process.env.GIT_INDEX_FILE = temporary;
    try {
      git(root, "read-tree", "HEAD");
      stage(root, "b.ts");
      expect(scanSecrets(root, { staged: true }).findings.map((f) => f.file)).toEqual(["b.ts"]);
    } finally {
      if (saved === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = saved;
      rmSync(temporary, { force: true });
    }
  });
});

describe("what staged mode skips, and says so", () => {
  it("counts binary, oversized, symlink, submodule and missing-object entries, and leaves intent-to-add files out", () => {
    const root = committedRepo({ "ok.ts": clean });
    writeFileSync(path.join(root, "blob.bin"), Buffer.from([0x41, 0x00, 0x42]));
    writeFileSync(path.join(root, "big.ts"), `${secretLine()}${"x".repeat(5000)}\n`);
    writeFileSync(path.join(root, "later.ts"), secretLine());
    stage(root, "blob.bin", "big.ts");
    git(root, "add", "-N", "later.ts");
    writeFileSync(path.join(root, "target.txt"), "ok.ts");
    stageRaw(root, "120000", git(root, "hash-object", "-w", "target.txt"), "link.ts");
    stageRaw(root, "160000", "1234567890123456789012345678901234567890", "vendor/sub");
    stageRaw(root, "100644", "abcdefabcdefabcdefabcdefabcdefabcdefabcd", "ghost.ts");
    const result = scanSecrets(root, { staged: true, maxFileBytes: 1000 });
    expect(result).toMatchObject({
      findings: [],
      filesScanned: 0,
      skippedByReason: { binary: 1, "too-large": 1, symlink: 1, "not-a-file": 1, unreadable: 1 },
    });
  });

  it("does not read an oversized blob at all", () => {
    const root = committedRepo({});
    writeFileSync(path.join(root, "big.ts"), "x".repeat(5000));
    stage(root, "big.ts");
    expect(listed(root, 1000)).toEqual([{ path: "big.ts", skipped: "too-large" }]);
  });
});

describe("stagedFiles", () => {
  it("gives identical contents under two names once each, to both names", () => {
    const root = committedRepo({});
    for (const name of ["one.ts", "two.ts"]) writeFileSync(path.join(root, name), secretLine());
    stage(root, "one.ts", "two.ts");
    const files = listed(root);
    expect(files.map((f) => f.path).sort()).toEqual(["one.ts", "two.ts"]);
    expect(files.every((f) => "content" in f && f.content.toString() === secretLine())).toBe(true);
  });

  it("keeps every file correct when batches are tiny, including an empty file and a file larger than a batch", () => {
    const root = committedRepo({});
    const contents: Record<string, string> = { "a.ts": "aaaa\n", "b.ts": "", "c.ts": "c".repeat(300), "d.ts": "dd\n" };
    for (const [name, text] of Object.entries(contents)) writeFileSync(path.join(root, name), text);
    stage(root, ...Object.keys(contents));
    const files = listed(root, 1000, 100);
    expect(Object.fromEntries(files.map((f) => [f.path, "content" in f ? f.content.toString() : f.skipped]))).toEqual(contents);
  });

  it("reports an executable file like any other", () => {
    const root = committedRepo({});
    writeFileSync(path.join(root, "run.sh"), secretLine());
    chmodSync(path.join(root, "run.sh"), 0o755);
    git(root, "add", "--chmod=+x", "run.sh");
    expect(scanSecrets(root, { staged: true }).findings).toHaveLength(1);
  });

  it("fails clearly outside a git repository", () => {
    expect(() => scanSecrets(makeProject({ "a.ts": clean }), { staged: true })).toThrow(/git/);
  });

  it("surfaces git failing to start", () => {
    const root = committedRepo({});
    const saved = process.env.PATH;
    process.env.PATH = "";
    try {
      expect(() => listed(root)).toThrow(/Could not run git/);
    } finally {
      process.env.PATH = saved;
    }
  });
});

describe("sovereign-repo-guardrails secrets --staged", () => {
  it("exits 1 on a staged secret, 0 on a clean index, and prints the file", () => {
    const root = committedRepo({ "a.ts": clean });
    const quiet = capture();
    expect(run(["secrets", "--staged", "--root", root], quiet.io)).toBe(ExitCode.Ok);
    writeFileSync(path.join(root, "a.ts"), secretLine());
    stage(root, "a.ts");
    const loud = capture();
    expect(run(["secrets", "--staged", "--root", root], loud.io)).toBe(ExitCode.Findings);
    expect(loud.out.join("")).toContain("a.ts:1");
  });

  it("exits 2 with a plain message when combined with --all or outside a repository", () => {
    const root = committedRepo({ "a.ts": clean });
    const both = capture();
    expect(run(["secrets", "--staged", "--all", "--root", root], both.io)).toBe(ExitCode.Failure);
    expect(both.err.join("")).toMatch(/--staged and --all/);
    const outside = capture();
    expect(run(["secrets", "--staged", "--root", makeProject({ "a.ts": clean })], outside.io)).toBe(ExitCode.Failure);
    expect(outside.err.join("")).toMatch(/git/);
  });
});
