import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ExitCode, run, scanSecrets } from "../src/index.js";
import { capture, makeProject, trackAll, trySymlink } from "./helpers/project.js";
import { fakeSecrets } from "./helpers/secrets.js";

const secretLine = (): string => `const key = "${fakeSecrets.anthropic()}";\n`;

/** The mode git recorded for a path: 120000 for a symbolic link, 100644 for a file. */
function gitMode(root: string, file: string): string {
  return execFileSync("git", ["ls-files", "-s", "--", file], { cwd: root, encoding: "utf8" }).split(" ")[0] ?? "";
}

describe("symbolic links are never followed", () => {
  it("a link to a secret outside the repository is skipped and counted, in tracked, --all and non-git scans", () => {
    const outside = makeProject({ "id.txt": secretLine() });
    const root = makeProject({ "ok.ts": "export const a = 1;\n" });
    if (!trySymlink(path.join(outside, "id.txt"), path.join(root, "link.ts"))) return;
    expect(scanSecrets(root, { all: true })).toMatchObject({ findings: [], filesScanned: 1, skippedByReason: { symlink: 1 } });
    trackAll(root);
    const tracked = scanSecrets(root);
    expect(tracked.findings).toEqual([]);
    if (gitMode(root, "link.ts") === "120000") expect(tracked.skippedByReason.symlink).toBe(1);
  });

  it("a link to a file inside the repository does not report the target twice", () => {
    const root = makeProject({ "real.ts": secretLine() });
    if (!trySymlink(path.join(root, "real.ts"), path.join(root, "alias.ts"))) return;
    const result = scanSecrets(root, { all: true });
    expect(result.findings.map((finding) => finding.file)).toEqual(["real.ts"]);
    expect(result.skippedByReason.symlink).toBe(1);
  });

  it("a link to a directory is not entered, so its contents are not scanned through the link", () => {
    const outside = makeProject({ "deep/secret.ts": secretLine() });
    const root = makeProject({ "ok.ts": "export const a = 1;\n" });
    if (!trySymlink(outside, path.join(root, "vendor"), "dir")) return;
    expect(scanSecrets(root, { all: true })).toMatchObject({ findings: [], filesScanned: 1, skippedByReason: { symlink: 1 } });
  });

  it("a link back to its own parent cannot make the walk loop", () => {
    const root = makeProject({ "a/file.ts": "export const a = 1;\n" });
    if (!trySymlink(root, path.join(root, "a", "up"), "dir")) return;
    expect(scanSecrets(root, { all: true })).toMatchObject({ filesScanned: 1, skippedByReason: { symlink: 1 } });
  });

  it("a link to nothing is skipped, not an error", () => {
    const root = makeProject({ "ok.ts": "x\n" });
    if (!trySymlink(path.join(root, "gone.ts"), path.join(root, "dangling.ts"))) return;
    expect(scanSecrets(root, { all: true })).toMatchObject({ filesScanned: 1, skippedByReason: { symlink: 1 } });
  });

  it.skipIf(process.platform === "win32")("a named pipe is skipped without being opened (opening one would block forever)", () => {
    const root = makeProject({ "ok.ts": "x\n" });
    execFileSync("mkfifo", [path.join(root, "pipe")]);
    expect(scanSecrets(root, { all: true })).toMatchObject({ filesScanned: 1, skippedByReason: { "not-a-file": 1 } });
  });

  it("the CLI says what was skipped and why, in text and JSON", () => {
    const root = makeProject({ "ok.ts": "x\n" });
    writeFileSync(path.join(root, "pic.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
    if (!trySymlink(path.join(root, "ok.ts"), path.join(root, "link.ts"))) return;
    const text = capture();
    expect(run(["secrets", "--root", root, "--all"], text.io)).toBe(ExitCode.Ok);
    expect(text.out.join("")).toBe("0 findings in 1 file scanned (2 skipped: 1 symlink, 1 binary).\n");
    const json = capture();
    run(["secrets", "--root", root, "--all", "--json"], json.io);
    expect(JSON.parse(json.out.join(""))).toMatchObject({ filesSkipped: 2, skippedByReason: { symlink: 1, binary: 1 } });
  });

  it("a tracked path that has since become a link to a secret is skipped, not read", () => {
    const root = makeProject({ "swap.ts": "x\n", "keep.ts": "y\n" });
    mkdirSync(path.join(root, "t"));
    writeFileSync(path.join(root, "t", "target.ts"), secretLine());
    trackAll(root);
    rmSync(path.join(root, "swap.ts"));
    if (!trySymlink(path.join(root, "t", "target.ts"), path.join(root, "swap.ts"))) return;
    expect(scanSecrets(root).findings.map((finding) => finding.file)).toEqual(["t/target.ts"]);
  });
});
