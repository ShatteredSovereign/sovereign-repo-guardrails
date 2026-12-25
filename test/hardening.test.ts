import { mkdtempSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanSecrets } from "../src/index.js";
import { readBaseline, writeBaseline } from "../src/ratchet/baseline.js";
import { RULES } from "../src/ratchet/measure.js";
import type { Counts } from "../src/ratchet/measure.js";
import { readScannable } from "../src/secrets/read.js";
import { loadRulesFile } from "../src/secrets/rules.js";

function makeTempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "guardrails-hardening-"));
}

describe("failure-mode hardening regressions", () => {
  it("rejects NaN, negative, and infinite maxBytes in readScannable (FM-029)", () => {
    const dir = makeTempDir();
    const file = path.join(dir, "sample.txt");
    writeFileSync(file, "hello\n");
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => readScannable(file, bad)).toThrow(RangeError);
    }
  });

  it("rejects NaN, negative, and infinite maxFileBytes in scanSecrets (FM-029)", () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, "sample.txt"), "hello\n");
    for (const bad of [Number.NaN, -5, Number.POSITIVE_INFINITY]) {
      expect(() => scanSecrets(dir, { all: true, maxFileBytes: bad })).toThrow(RangeError);
    }
  });

  it("rejects symlinks and directories via descriptor checks in readScannable (FM-011 / FM-031)", () => {
    const dir = makeTempDir();
    const target = path.join(dir, "target.txt");
    const link = path.join(dir, "link.txt");
    writeFileSync(target, "clean\n");
    symlinkSync(target, link);
    expect(readScannable(link, 1024)).toEqual({ skipped: "symlink" });
    expect(readScannable(dir, 1024)).toEqual({ skipped: "not-a-file" });
  });

  it("rejects non-regular file paths in loadRulesFile (FM-011)", () => {
    const dir = makeTempDir();
    expect(() => loadRulesFile(dir)).toThrow(/not a regular file/);
  });

  it("writes ratchet baselines atomically, cleans up temp files on failure, and rejects non-object JSON (FM-006 / FM-014)", () => {
    const dir = makeTempDir();
    const baselinePath = path.join(dir, ".guardrails-baseline.json");
    const counts = Object.fromEntries(RULES.map((rule) => [rule, 0])) as Counts;
    writeBaseline(baselinePath, counts);
    expect(readBaseline(baselinePath)).toEqual(counts);
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    expect(() => { writeBaseline(dir, counts); }).toThrow();
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    const arrayBaseline = path.join(dir, "array.json");
    writeFileSync(arrayBaseline, "[1, 2, 3]\n");
    expect(() => readBaseline(arrayBaseline)).toThrow(/invalid/);
  });
});
