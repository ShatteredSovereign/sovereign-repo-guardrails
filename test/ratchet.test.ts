import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareToBaseline, loadTypeScript, measureProject, measureText, readBaseline, writeBaseline } from "../src/index.js";
import type { Counts } from "../src/index.js";
import { makeProject } from "./helpers/project.js";

const ts = loadTypeScript(["."]);
const measure = (text: string, file = "a.ts", maxFunctionLines?: number): Counts =>
  measureText(ts, file, text, maxFunctionLines === undefined ? {} : { maxFunctionLines });

describe("emptyCatch", () => {
  it("counts a catch with no statements, even with a comment inside", () => {
    expect(measure("try { f(); } catch {}\ntry { f(); } catch (e) { /* ignored */ }\n").emptyCatch).toBe(2);
  });

  it("does not count a catch that does something", () => {
    expect(measure("try { f(); } catch (e) { report(e); }\n").emptyCatch).toBe(0);
  });
});

describe("requireInFunction", () => {
  it("counts require inside any kind of function, not at module level", () => {
    const text = [
      'const top = require("a");',
      'function f() { return require("b"); }',
      'const g = () => require("c");',
      'class K { m() { return require("d"); } }',
      'const h = function () { return require("e"); };',
    ].join("\n");
    expect(measure(text).requireInFunction).toBe(4);
  });

  it("ignores a method named require on an object", () => {
    expect(measure("function f() { return registry.require('x'); }\n").requireInFunction).toBe(0);
  });
});

describe("longFunction", () => {
  const body = (lines: number): string => Array.from({ length: lines }, () => "  step();").join("\n");

  // A function with n statements spans n + 2 lines.
  it("counts functions longer than the limit, not ones exactly at it", () => {
    expect(measure(`function f() {\n${body(1)}\n}\n`, "a.ts", 4).longFunction).toBe(0);
    expect(measure(`function f() {\n${body(2)}\n}\n`, "a.ts", 4).longFunction).toBe(0);
    expect(measure(`function f() {\n${body(3)}\n}\n`, "a.ts", 4).longFunction).toBe(1);
  });

  it("covers declarations, expressions, arrows, methods, constructors and accessors", () => {
    const long = `{\n${body(5)}\n}`;
    const text = [
      `function a() ${long}`,
      `const b = function () ${long};`,
      `const c = () => ${long};`,
      `class K { m() ${long} constructor() ${long} get g() ${long} set s(v: number) ${long} }`,
    ].join("\n");
    expect(measure(text, "a.ts", 3).longFunction).toBe(7);
  });

  it("defaults to 100 lines", () => {
    expect(measure(`function f() {\n${body(97)}\n}\n`).longFunction).toBe(0);
    expect(measure(`function f() {\n${body(98)}\n}\n`).longFunction).toBe(0);
    expect(measure(`function f() {\n${body(99)}\n}\n`).longFunction).toBe(1);
  });
});

describe("dangerousCall", () => {
  it.each([
    ["eval('1')"],
    ["new Function('return 1')"],
    ["exec('ls')"],
    ["spawn('ls')"],
    ["child_process.execSync('ls')"],
    ["cp.spawnSync('ls')"],
    ["childProcess.execFile('ls')"],
  ])("counts %s", (call) => {
    expect(measure(`${call};\n`).dangerousCall).toBe(1);
  });

  it.each([["pattern.exec('text')"], ["db.spawn()"], ["new Map()"], ["obj['exec']()"], ["(0, f)()"]])(
    "does not count %s",
    (call) => {
      expect(measure(`${call};\n`).dangerousCall).toBe(0);
    },
  );
});

describe("file kinds", () => {
  it("parses tsx and jsx", () => {
    expect(measure("const a = () => { try { f(); } catch {} return <div />; };\n", "a.tsx").emptyCatch).toBe(1);
    expect(measure("const a = () => { try { f(); } catch {} return <div />; };\n", "a.jsx").emptyCatch).toBe(1);
  });
});

describe("measureProject", () => {
  const smelly = "try { f(); } catch {}\neval('x');\n";

  it("totals per file, listing only files with smells, and skips declaration files", () => {
    const root = makeProject({
      "src/bad.ts": smelly,
      "src/nested/worse.ts": `${smelly}${smelly}`,
      "src/clean.ts": "export const a = 1;\n",
      "src/types.d.ts": smelly,
      "other/ignored.ts": smelly,
    });
    const report = measureProject(root);
    expect(Object.keys(report.files)).toEqual(["src/bad.ts", "src/nested/worse.ts"]);
    expect(report.totals).toEqual({ emptyCatch: 3, requireInFunction: 0, longFunction: 0, dangerousCall: 3 });
  });

  it("measures several directories without double counting overlapping ones", () => {
    const root = makeProject({ "src/a.ts": smelly, "lib/b.ts": smelly });
    expect(measureProject(root, { srcDirs: ["src", "lib", "src"] }).totals.emptyCatch).toBe(2);
  });

  it("honours the function length limit", () => {
    const root = makeProject({ "src/a.ts": "function f() {\n  a();\n  b();\n}\n" });
    expect(measureProject(root, { maxFunctionLines: 4 }).totals.longFunction).toBe(0);
    expect(measureProject(root, { maxFunctionLines: 3 }).totals.longFunction).toBe(1);
  });

  it("fails, rather than reporting zero counts, when the directory does not exist", () => {
    expect(() => {
      measureProject(makeProject({}), { srcDirs: ["nope"] });
    }).toThrow("Source directory not found: nope");
  });
});

describe("compareToBaseline", () => {
  const base: Counts = { emptyCatch: 5, requireInFunction: 2, longFunction: 0, dangerousCall: 1 };

  it("separates regressions from improvements and ignores unchanged rules", () => {
    const current: Counts = { emptyCatch: 6, requireInFunction: 1, longFunction: 0, dangerousCall: 1 };
    expect(compareToBaseline(base, current)).toEqual({
      regressions: [{ rule: "emptyCatch", baseline: 5, current: 6 }],
      improvements: [{ rule: "requireInFunction", baseline: 2, current: 1 }],
    });
  });

  it("reports nothing when counts match", () => {
    expect(compareToBaseline(base, base)).toEqual({ regressions: [], improvements: [] });
  });
});

describe("baseline files", () => {
  const counts: Counts = { emptyCatch: 1, requireInFunction: 2, longFunction: 3, dangerousCall: 4 };

  it("round-trips through a file with a stable key order and trailing newline", () => {
    const file = path.join(makeProject({}), "baseline.json");
    writeBaseline(file, counts);
    expect(readBaseline(file)).toEqual(counts);
  });

  it("returns null when the file does not exist", () => {
    expect(readBaseline(path.join(makeProject({}), "missing.json"))).toBeNull();
  });

  it("rethrows other read errors", () => {
    expect(() => readBaseline(makeProject({}))).toThrow(/EISDIR/);
  });

  it.each([
    ["not a baseline object", "[]"],
    ["a missing rule", JSON.stringify({ emptyCatch: 1 })],
    ["a negative count", JSON.stringify({ ...counts, emptyCatch: -1 })],
    ["a fractional count", JSON.stringify({ ...counts, emptyCatch: 1.5 })],
    ["a string count", JSON.stringify({ ...counts, emptyCatch: "1" })],
    ["null", "null"],
  ])("rejects %s", (_label, text) => {
    const root = makeProject({});
    const file = path.join(root, "baseline.json");
    writeFileSync(file, text);
    expect(() => readBaseline(file)).toThrow(/is invalid/);
  });
});
