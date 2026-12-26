import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseAuditOutput } from "../src/audit/audit.js";
import { MAX_BASELINE_BYTES, MAX_SOURCE_BYTES, readBoundedFile, readBoundedUtf8 } from "../src/boundedRead.js";
import { assertJsonDepth, parseJsonSafe } from "../src/jsonSafe.js";
import { gitTrackedFiles } from "../src/files.js";
import { readBaseline } from "../src/ratchet/baseline.js";
import { decodeText, readScannable } from "../src/secrets/read.js";
import { parseRulesContent } from "../src/secrets/rules.js";
import { scanSecrets } from "../src/secrets/scan.js";
import { readSourceFile, resolveSourceDirs } from "../src/sourceDirs.js";
import { parseJsonc } from "../src/deadExports/tsconfig.js";
import {
  assertSafeCliPath,
  assertSafeRelativePath,
  isInsideRoot,
  isUnsafeRelativePath,
} from "../src/paths.js";
import { run } from "../src/runner.js";
import { ExitCode } from "../src/types.js";
import { capture, makeProject, trackAll, trySymlink } from "./helpers/project.js";
import { RULES } from "../src/ratchet/measure.js";
import type { Counts } from "../src/ratchet/measure.js";

function nestedJson(depth: number): string {
  return `${'{"a":'.repeat(depth)}1${"}".repeat(depth)}`;
}

function containedInTemp(target: string): boolean {
  const realTarget = realpathSync(target);
  const realTmp = realpathSync(tmpdir());
  const rel = path.relative(realTmp, realTarget);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

describe("hostile path handling", () => {
  it.each([
    ["NUL", "src/\0secret.ts"],
    ["encoded traversal", "src/%2e%2e/secret.ts"],
    ["double-encoded traversal", "%252e%252e/secret.ts"],
    ["encoded parent only", "%2e%2e"],
    ["mixed-separator parent", "src\\..\\..\\etc\\passwd"],
    ["posix parent", "../outside.ts"],
    ["invalid encoding", "src/%zz"],
  ])("rejects %s", (_label, value) => {
    expect(isUnsafeRelativePath(value)).toBe(true);
    expect(() => {
      assertSafeRelativePath(value, "scan path");
    }).toThrow(/safe repository-relative path/);
  });

  it("allows ordinary relative paths and the root dot", () => {
    expect(isUnsafeRelativePath("src/index.ts")).toBe(false);
    expect(isUnsafeRelativePath(".")).toBe(false);
    expect(() => {
      assertSafeRelativePath("src/index.ts", "scan path");
    }).not.toThrow();
  });

  it("accepts native Windows paths with backslash separators", () => {
    expect(isUnsafeRelativePath("src\\index.ts")).toBe(false);
    expect(isUnsafeRelativePath("src\\lib\\index.ts")).toBe(false);
    expect(isUnsafeRelativePath("src\\lib/index.ts")).toBe(false);
    expect(isUnsafeRelativePath("C:\\Users\\name\\repo\\src\\index.ts")).toBe(false);
    expect(() => {
      assertSafeRelativePath("src\\index.ts", "scan path");
    }).not.toThrow();
    expect(() => {
      assertSafeCliPath("C:\\Users\\name\\repo", "--root");
    }).not.toThrow();
    expect(() => {
      assertSafeCliPath("C:\\Users\\name\\repo\\src", "--src");
    }).not.toThrow();
    expect(() => {
      assertSafeCliPath("C:/Users/name/repo", "--root");
    }).not.toThrow();
  });

  it("rejects Windows and mixed-separator traversal without rejecting ordinary backslashes", () => {
    expect(isUnsafeRelativePath("src\\..\\secret.ts")).toBe(true);
    expect(isUnsafeRelativePath("src/..\\secret.ts")).toBe(true);
    expect(isUnsafeRelativePath("src\\../secret.ts")).toBe(true);
    expect(isUnsafeRelativePath("C:\\Users\\name\\..\\Windows")).toBe(true);
    expect(isUnsafeRelativePath("C:\\Users\\name\\repo\\%2e%2e\\secret.ts")).toBe(true);
  });

  it("rejects NUL and encoded traversal in CLI path flags", () => {
    expect(() => {
      assertSafeCliPath("repo\0", "--root");
    }).toThrow(/not a safe path/);
    expect(() => {
      assertSafeCliPath("%2e%2e/repo", "--root");
    }).toThrow(/not a safe path/);
    expect(() => {
      assertSafeCliPath("%00", "--root");
    }).toThrow(/not a safe path/);
    expect(() => {
      assertSafeCliPath("%zz", "--root");
    }).toThrow(/not a safe path/);
  });

  it("treats Windows drive letters as the same root regardless of case", () => {
    expect(isInsideRoot("C:\\Repo", "c:\\repo\\src", "win32")).toBe(true);
    expect(isInsideRoot("C:\\Users\\name\\repo", "c:\\Users\\name\\repo\\src\\index.ts", "win32")).toBe(true);
    expect(isInsideRoot("C:/Users/name/repo", "C:\\Users\\name\\repo\\src", "win32")).toBe(true);
    expect(isInsideRoot("C:\\Repo", "D:\\other", "win32")).toBe(false);
    expect(isInsideRoot("C:\\Users\\name\\repo", "C:\\Users\\other\\repo", "win32")).toBe(false);
    expect(isInsideRoot("C:\\Repo", "C:\\Repo\\..\\Windows", "win32")).toBe(false);
  });

  it("keeps POSIX containment case-sensitive", () => {
    expect(isInsideRoot("/repo", "/repo/src", "linux")).toBe(true);
    expect(isInsideRoot("/repo", "/Repo/src", "linux")).toBe(false);
    expect(isInsideRoot("/repo", "/other", "linux")).toBe(false);
    expect(isInsideRoot("/repo", "/repo", "linux")).toBe(true);
    expect(isInsideRoot("/repo", "/Repo/src", "darwin")).toBe(false);
  });

  it("contains a realpath temp file inside its canonical project root", () => {
    const root = makeProject({ "src/ok.ts": "export {};\n" });
    const realRoot = realpathSync(root);
    const realFile = realpathSync(path.join(root, "src", "ok.ts"));
    expect(containedInTemp(root)).toBe(true);
    expect(isInsideRoot(realRoot, realFile)).toBe(true);
    expect(isInsideRoot(realRoot, realpathSync(tmpdir()))).toBe(false);
  });
});

describe("hostile JSON documents", () => {
  it("rejects truncated JSON, prototype keys, and deep nesting", () => {
    expect(() => parseJsonSafe("{", "doc")).toThrow(/not valid JSON/);
    expect(() => parseJsonSafe('{"__proto__": {"x": 1}}', "doc")).toThrow(/forbidden key/);
    expect(() => parseJsonSafe('{"constructor": {"x": 1}}', "doc")).toThrow(/forbidden key/);
    expect(() => parseJsonSafe(nestedJson(80), "doc")).toThrow(/nested too deeply/);
    expect(() => parseJsonSafe("x".repeat(2_000_001), "doc")).toThrow(/exceeds/);
    expect(parseJsonSafe('{"ok": true}', "doc")).toEqual({ ok: true });
    expect(parseJsonSafe("[1, 2]", "doc")).toEqual([1, 2]);
    expect(parseJsonSafe("1", "doc")).toBe(1);
  });

  it("rejects hostile ratchet baselines and custom rule files", () => {
    const root = makeProject({});
    expect(containedInTemp(root)).toBe(true);
    const baseline = path.join(root, "baseline.json");
    writeFileSync(baseline, "{");
    expect(() => readBaseline(baseline)).toThrow(/invalid/);
    writeFileSync(baseline, '{"__proto__": {"emptyCatch": 0}}');
    expect(() => readBaseline(baseline)).toThrow(/invalid/);
    expect(() => parseRulesContent("{", "rules.json")).toThrow(/Invalid JSON/);
    expect(() => parseRulesContent('{"rules":[{"id":"x","regex":"a","__proto__":{}}]}', "rules.json")).toThrow(/Invalid JSON|forbidden/);
    expect(() => parseJsonc(nestedJson(80))).toThrow(/nested too deeply/);
    expect(() => {
      assertJsonDepth(JSON.parse(nestedJson(80)), "tsconfig.json");
    }).toThrow(/nested too deeply/);
  });

  it("treats hostile npm audit JSON as unusable rather than throwing", () => {
    expect(parseAuditOutput("{")).toEqual({ reason: "npm audit did not print JSON" });
    expect(parseAuditOutput('{"__proto__": {"x": 1}}')).toEqual({ reason: "npm audit did not print JSON" });
    expect(parseAuditOutput(nestedJson(80))).toEqual({ reason: "npm audit did not print JSON" });
  });
});

describe("hostile files and listings", () => {
  it("skips invalid UTF-8, zero-byte, and binary files without crashing", () => {
    expect(decodeText(Buffer.from([0xc3, 0x28]))).toBeNull();
    expect(decodeText(Buffer.alloc(0))).toBe("");
    const root = makeProject({});
    writeFileSync(path.join(root, "bad.txt"), Buffer.from([0xc3, 0x28, 0x41]));
    writeFileSync(path.join(root, "empty.txt"), "");
    writeFileSync(path.join(root, "bin.dat"), Buffer.from([0, 1, 2, 3]));
    const result = scanSecrets(root, { all: true });
    expect(result.findings).toEqual([]);
    expect(result.skippedByReason.binary).toBe(2);
    expect(result.filesScanned).toBe(1);
  });

  it("fails closed on oversized, invalid-UTF-8, and non-file bounded reads", () => {
    const root = makeProject({ "ok.ts": "export {};\n" });
    const huge = path.join(root, "huge.ts");
    writeFileSync(huge, "a".repeat(64));
    expect(() => readBoundedFile(huge, 16)).toThrow(/exceeds/);
    const bad = path.join(root, "bad.ts");
    writeFileSync(bad, Buffer.from([0xc3, 0x28]));
    expect(() => readBoundedUtf8(bad, 1024)).toThrow(/UTF-8/);
    expect(() => readBoundedFile(root, 1024)).toThrow(/Not a regular file/);
    expect(() => readBoundedFile(path.join(root, "ok.ts"), Number.NaN)).toThrow(RangeError);
    mkdirSync(path.join(root, "src"));
    writeFileSync(path.join(root, "src", "big.ts"), "a".repeat(MAX_SOURCE_BYTES + 1));
    expect(() => readSourceFile(root, "src/big.ts")).toThrow(/Could not read source file/);
  });

  it("rejects an oversized baseline and a git listing that escapes the root", () => {
    const root = makeProject({ "src/a.ts": "export {};\n" });
    const baseline = path.join(root, ".guardrails-baseline.json");
    writeFileSync(baseline, "x".repeat(MAX_BASELINE_BYTES + 1));
    expect(() => readBaseline(baseline)).toThrow(/exceeds/);
    trackAll(root);
    expect(() =>
      gitTrackedFiles(root, {
        exec: () => "../outside.ts\0",
      }),
    ).toThrow(/safe repository-relative path/);
  });

  it("rejects encoded --src traversal and escaping source symlinks", () => {
    const root = makeProject({ "src/a.ts": "export {};\n" });
    expect(() => resolveSourceDirs(root, ["%2e%2e"], ["src"])).toThrow(/not a safe path/);
    const outside = makeProject({ "z.ts": "" });
    if (!trySymlink(outside, path.join(root, "escape"), "dir")) return;
    expect(() => resolveSourceDirs(root, ["escape"], ["src"])).toThrow(/outside the root/);
  });

  it("does not follow a symlink loop or an escaping file symlink during a scan", () => {
    const outside = makeProject({ "secret.ts": "token\n" });
    const root = makeProject({ "ok.ts": "export {};\n" });
    if (!trySymlink(path.join(outside, "secret.ts"), path.join(root, "link.ts"))) return;
    if (!trySymlink(root, path.join(root, "loop"), "dir")) return;
    const result = scanSecrets(root, { all: true });
    expect(result.findings).toEqual([]);
    expect(result.skippedByReason.symlink).toBeGreaterThan(0);
    expect(readScannable(path.join(root, "link.ts"), 1024)).toEqual({ skipped: "symlink" });
  });

  it("fails closed when a walked filename is encoded traversal", () => {
    const root = makeProject({ "%2e%2e.txt": "x\n", "ok.ts": "export {};\n" });
    expect(() => scanSecrets(root, { all: true })).toThrow(/safe repository-relative path/);
  });

  it("reads a symlinked regular file through boundedRead and rejects a dangling link", () => {
    const root = makeProject({ "ok.ts": "export {};\n" });
    const link = path.join(root, "alias.ts");
    if (!trySymlink(path.join(root, "ok.ts"), link)) return;
    expect(readBoundedUtf8(link, 1024)).toBe("export {};\n");
    const dangling = path.join(root, "gone.ts");
    if (!trySymlink(path.join(root, "missing.ts"), dangling)) return;
    expect(() => readBoundedFile(dangling, 1024)).toThrow();
  });

  it("CLI --root encoded traversal and NUL bytes exit 2", () => {
    const encoded = capture();
    expect(run(["secrets", "--root", "%2e%2e"], encoded.io)).toBe(ExitCode.Failure);
    expect(encoded.err.join("")).toMatch(/not a safe path/);
    const nul = capture();
    expect(run(["secrets", "--root", "repo\0evil"], nul.io)).toBe(ExitCode.Failure);
    expect(nul.err.join("")).toMatch(/not a safe path/);
  });
});

describe("baseline schema", () => {
  it("still reads a valid baseline after hostile-input hardening", () => {
    const root = makeProject({});
    const file = path.join(root, "b.json");
    const counts = Object.fromEntries(RULES.map((rule) => [rule, 0])) as Counts;
    writeFileSync(file, `${JSON.stringify(counts)}\n`);
    expect(readBaseline(file)).toEqual(counts);
  });
});
