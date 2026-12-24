import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gitTrackedFiles, isInSkippedDir, listFiles } from "../src/files.js";
import { ExitCode, findDeadExports, isScanIncomplete, measureProject, run, scanSecrets } from "../src/index.js";
import { readSourceFile } from "../src/sourceDirs.js";
import { makeProject, trackAll, trySymlink } from "./helpers/project.js";

function cli(args: string[]): { code: number; out: string; err: string } {
  let out = "";
  let err = "";
  const code = run(args, {
    out: (text) => { out += text; },
    err: (text) => { err += text; },
  });
  return { code, out, err };
}

const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

describe("fail-closed file discovery and git reconciliation", () => {
  it("isInSkippedDir identifies paths inside default skipped directories", () => {
    expect(isInSkippedDir("dist/runner.js")).toBe(true);
    expect(isInSkippedDir("a/node_modules/pkg/index.js")).toBe(true);
    expect(isInSkippedDir("src/dist.ts")).toBe(false);
    expect(isInSkippedDir("src/app.ts")).toBe(false);
  });

  it.skipIf(process.platform === "win32" || isRoot)("listFiles fails closed on an unreadable subdirectory", () => {
    const root = makeProject({ "src/ok.ts": "export const ok = 1;\n", "src/locked/secret.ts": "export const x = 2;\n" });
    const locked = path.join(root, "src", "locked");
    chmodSync(locked, 0o000);
    try {
      expect(() => listFiles(root, root)).toThrow("Could not read directory");
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it("gitTrackedFiles fails closed on ENOBUFS instead of falling back silently", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 2;\n" });
    trackAll(root);
    expect(() => gitTrackedFiles(root, { maxBuffer: 1 })).toThrow("git ls-files failed in");
  });

  it("gitTrackedFiles fails closed with stderr detail when git index is corrupt", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n" });
    trackAll(root);
    writeFileSync(path.join(root, ".git", "index"), "not-a-valid-git-index");
    expect(() => gitTrackedFiles(root)).toThrow("git ls-files failed in");
    expect(() => scanSecrets(root)).toThrow("git ls-files failed in");
  });

  it("gitTrackedFiles fails closed when an injected git runner throws an error without stderr", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n" });
    trackAll(root);
    expect(() =>
      gitTrackedFiles(root, {
        exec: () => {
          throw new Error("ETIMEDOUT");
        },
      }),
    ).toThrow(`git ls-files failed in ${root}: ETIMEDOUT`);
  });

  it("gitTrackedFiles detects a parent .git marker from a nested subdirectory", () => {
    const root = makeProject({ "packages/app/src/a.ts": "export const a = 1;\n" });
    trackAll(root);
    const sub = path.join(root, "packages", "app");
    expect(gitTrackedFiles(sub)).toEqual(["src/a.ts"]);
  });
});

describe("fail-closed secret scan completeness", () => {
  it("fails closed in CLI text, JSON, and SARIF when a tracked file is unreadable", () => {
    const root = makeProject({ "kept.ts": "export const ok = 1;\n", "gone.ts": "export const gone = 2;\n" });
    trackAll(root);
    rmSync(path.join(root, "gone.ts"));

    const result = scanSecrets(root);
    expect(result.complete).toBe(false);
    expect(isScanIncomplete(result)).toBe(true);
    expect(result.incompleteFiles).toEqual([{ file: "gone.ts", reason: "unreadable" }]);

    const text = cli(["secrets", "--root", root]);
    expect(text.code).toBe(ExitCode.Failure);
    expect(text.out).toContain("INCOMPLETE SCAN: 1 candidate file could not be scanned (1 unreadable):");
    expect(text.out).toContain("  unreadable  gone.ts");

    const json = cli(["secrets", "--root", root, "--format", "json"]);
    expect(json.code).toBe(ExitCode.Failure);
    const parsed = JSON.parse(json.out) as { complete: boolean; incompleteFiles: { file: string; reason: string }[] };
    expect(parsed.complete).toBe(false);
    expect(parsed.incompleteFiles).toEqual([{ file: "gone.ts", reason: "unreadable" }]);

    const sarif = cli(["secrets", "--root", root, "--format", "sarif"]);
    expect(sarif.code).toBe(ExitCode.Failure);
    expect(() => JSON.parse(sarif.out) as unknown).not.toThrow();
    expect(sarif.err).toContain("INCOMPLETE SCAN:");
    expect(sarif.err).toContain("gone.ts");
  });

  it("fails closed when a file exceeds maxFileBytes (too-large) while passing on binary skips", () => {
    const root = makeProject({ "ok.ts": "export const ok = 1;\n" });
    writeFileSync(path.join(root, "blob.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    expect(cli(["secrets", "--root", root]).code).toBe(ExitCode.Ok);

    writeFileSync(path.join(root, "huge.txt"), "a".repeat(5_000_001));
    const text = cli(["secrets", "--root", root]);
    expect(text.code).toBe(ExitCode.Failure);
    expect(text.out).toContain("INCOMPLETE SCAN: 1 candidate file could not be scanned (1 too-large):");
    expect(text.out).toContain("  too-large  huge.txt");
  });

  it("reports both unreadable and too-large counts together when both occur", () => {
    const root = makeProject({ "ok.ts": "export const ok = 1;\n", "gone.ts": "export const gone = 2;\n" });
    writeFileSync(path.join(root, "huge.txt"), "a".repeat(5_000_001));
    trackAll(root);
    rmSync(path.join(root, "gone.ts"));

    const text = cli(["secrets", "--root", root]);
    expect(text.code).toBe(ExitCode.Failure);
    expect(text.out).toContain("INCOMPLETE SCAN: 2 candidate files could not be scanned (1 unreadable, 1 too-large):");
    expect(text.out).toContain("  unreadable  gone.ts");
    expect(text.out).toContain("  too-large  huge.txt");
  });
});

describe("fail-closed ratchet and dead-exports file reconciliation", () => {
  it("reports checked-of-expected source files in ratchet text and JSON output", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 2;\n" });
    trackAll(root);

    const report = measureProject(root);
    expect(report.filesChecked).toBe(2);
    expect(report.filesExpected).toBe(2);

    const created = cli(["ratchet", "--root", root, "--update"]);
    expect(created.code).toBe(ExitCode.Ok);
    expect(created.out).toContain("Checked 2 of 2 source files.");

    const json = cli(["ratchet", "--root", root, "--json"]);
    expect(json.code).toBe(ExitCode.Ok);
    expect(JSON.parse(json.out)).toMatchObject({ filesChecked: 2, filesExpected: 2 });

    const single = makeProject({ "src/only.ts": "export const x = 1;\n" });
    const singleRun = cli(["ratchet", "--root", single, "--update"]);
    expect(singleRun.code).toBe(ExitCode.Ok);
    expect(singleRun.out).toContain("Checked 1 of 1 source file.");
  });

  it("fails closed in ratchet and dead-exports when tracked source files are missing on disk", () => {
    const files: Record<string, string> = { "src/kept.ts": "export const kept = 1;\n" };
    for (let i = 0; i < 12; i += 1) files[`src/missing${String(i)}.ts`] = `export const m${String(i)} = ${String(i)};\n`;
    const root = makeProject(files);
    trackAll(root);
    for (let i = 0; i < 12; i += 1) rmSync(path.join(root, `src/missing${String(i)}.ts`));

    expect(() => measureProject(root)).toThrow("Incomplete source file scan: checked 1 of 13 tracked source files; 12 missing");
    expect(() => measureProject(root)).toThrow("and 2 more");
    expect(() => findDeadExports(root)).toThrow("Incomplete source file scan: checked 1 of 13 tracked source files; 12 missing");

    const cliRes = cli(["ratchet", "--root", root, "--update"]);
    expect(cliRes.code).toBe(ExitCode.Failure);
    expect(cliRes.err).toContain("Incomplete source file scan:");
  });

  it("fails closed in ratchet when a single tracked source file is missing (no truncation suffix)", () => {
    const root = makeProject({ "src/kept.ts": "export const kept = 1;\n", "src/gone.ts": "export const gone = 2;\n" });
    trackAll(root);
    rmSync(path.join(root, "src/gone.ts"));
    expect(() => measureProject(root)).toThrow(
      "Incomplete source file scan: checked 1 of 2 tracked source files; 1 missing (src/gone.ts).",
    );
  });

  it("readSourceFile fails closed with a contextual error on unreadable or missing files", () => {
    const root = makeProject({});
    expect(() => readSourceFile(root, "src/missing.ts")).toThrow("Could not read source file src/missing.ts:");
  });

  it.skipIf(process.platform === "win32" || isRoot)("measureProject fails closed on an unreadable source file", () => {
    const root = makeProject({ "src/ok.ts": "export const ok = 1;\n", "src/locked.ts": "export const locked = 2;\n" });
    const locked = path.join(root, "src", "locked.ts");
    chmodSync(locked, 0o000);
    try {
      expect(() => measureProject(root)).toThrow("Could not read source file src/locked.ts:");
    } finally {
      chmodSync(locked, 0o644);
    }
  });

  it("counts an untracked non-gitignored source file in ratchet reconciliation", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n" });
    trackAll(root);
    writeFileSync(path.join(root, "src", "fresh.ts"), "export const fresh = 2;\n");
    const report = measureProject(root);
    expect(report.filesChecked).toBe(2);
    expect(report.filesExpected).toBe(2);
  });

  it("fails closed when an untracked non-gitignored source file is missing from the walk", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n" });
    trackAll(root);
    if (!trySymlink(path.join(root, "src", "a.ts"), path.join(root, "src", "fresh.ts"))) return;
    expect(() => measureProject(root)).toThrow("Incomplete source file scan:");
    expect(() => measureProject(root)).toThrow("src/fresh.ts");
    expect(() => findDeadExports(root)).toThrow("src/fresh.ts");
  });

  it("does not reconcile a gitignored untracked source file", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n", ".gitignore": "src/ignored.ts\n" });
    trackAll(root);
    if (!trySymlink(path.join(root, "src", "a.ts"), path.join(root, "src", "ignored.ts"))) return;
    const report = measureProject(root);
    expect(report.filesChecked).toBe(1);
    expect(report.filesExpected).toBe(1);
    expect(() => findDeadExports(root)).not.toThrow();
  });

  it("ignores tracked files inside default skipped directories like dist/ when reconciling --src .", () => {
    const root = makeProject({ "src/a.ts": "export const a = 1;\n", "dist/a.js": "export const a = 1;\n" });
    trackAll(root);
    mkdirSync(path.join(root, "empty-ignored"), { recursive: true });
    const report = measureProject(root, { srcDirs: ["."] });
    expect(report.filesChecked).toBe(1);
    expect(report.filesExpected).toBe(1);
  });
});
