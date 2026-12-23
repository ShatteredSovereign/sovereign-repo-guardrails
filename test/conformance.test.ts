import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  analyzeExports,
  compareToBaseline,
  loadTypeScript,
  measureText,
  parseAuditOutput,
  scanText,
} from "../src/index.js";
import type { AnalyzeOptions, Counts, MeasureOptions, SourceInput } from "../src/index.js";

interface ManifestCase {
  id: string;
  category: "happy" | "edge" | "hostile";
  description: string;
  input: string;
  expected: string;
}

interface Manifest {
  conformanceVersion: string;
  suite: string;
  cases: ManifestCase[];
}

type CaseInput =
  | { operation: "scan_text"; file: string; lineParts: string[][] }
  | { operation: "measure_text"; file: string; source: string; options?: MeasureOptions }
  | { operation: "compare_baseline"; baseline: Counts; current: Counts }
  | { operation: "parse_audit"; stdout: string }
  | { operation: "analyze_exports"; sources: SourceInput[]; options?: { entryPoints?: string[] } };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFORMANCE_DIR = path.resolve(__dirname, "..", "conformance");
const manifest = JSON.parse(
  readFileSync(path.join(CONFORMANCE_DIR, "manifest.json"), "utf8"),
) as Manifest;
const ts = loadTypeScript([path.resolve(__dirname, "..")]);

function canonicalize<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("JSON conformance suite", () => {
  it("loads a valid v1.0 manifest with all categories covered", () => {
    expect(manifest.conformanceVersion).toBe("1.0");
    expect(manifest.suite).toBe("sovereign-repo-guardrails");
    const categories = new Set(manifest.cases.map((c) => c.category));
    expect(categories.has("happy")).toBe(true);
    expect(categories.has("edge")).toBe(true);
    expect(categories.has("hostile")).toBe(true);
  });

  for (const entry of manifest.cases) {
    it(`[${entry.category}] ${entry.id}: ${entry.description}`, () => {
      const input = JSON.parse(
        readFileSync(path.join(CONFORMANCE_DIR, entry.input), "utf8"),
      ) as CaseInput;
      const expected = JSON.parse(
        readFileSync(path.join(CONFORMANCE_DIR, entry.expected), "utf8"),
      ) as unknown;

      if (input.operation === "scan_text") {
        const text = input.lineParts.map((parts) => parts.join("")).join("\n");
        const findings = scanText(input.file, text);
        expect(canonicalize({ findings })).toEqual(expected);
        return;
      }

      if (input.operation === "measure_text") {
        const counts = measureText(ts, input.file, input.source, input.options);
        expect(canonicalize({ counts })).toEqual(expected);
        return;
      }

      if (input.operation === "compare_baseline") {
        const comparison = compareToBaseline(input.baseline, input.current);
        expect(canonicalize({ comparison })).toEqual(expected);
        return;
      }

      if (input.operation === "parse_audit") {
        const parsed = parseAuditOutput(input.stdout);
        expect(canonicalize(parsed)).toEqual(expected);
        return;
      }

      const opts: AnalyzeOptions = { isSource: () => true, entryPoints: new Set(input.options?.entryPoints ?? []) };
      const deadExports = analyzeExports(ts, input.sources, opts);
      expect(canonicalize({ deadExports })).toEqual(expected);
    });
  }
});
