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

describe("dangerousCall: the full process-launch set, and page-injection sinks in templates", () => {
  it.each([
    ["exec"],
    ["execSync"],
    ["execFile"],
    ["execFileSync"],
    ["spawn"],
    ["spawnSync"],
  ])("counts %s, bare and on a child_process alias", (name) => {
    expect(measure(`${name}('ls');\n`).dangerousCall).toBe(1);
    expect(measure(`child_process.${name}('ls');\n`).dangerousCall).toBe(1);
    expect(measure(`cp.${name}('ls');\n`).dangerousCall).toBe(1);
  });

  it.each([
    ["innerHTML assignment", "const page = `<script>el.innerHTML = x;</script>`;"],
    ["innerHTML assignment without a space", "const page = `<script>el.innerHTML=x;</script>`;"],
    ["insertAdjacentHTML call", "const page = `<script>el.insertAdjacentHTML ('beforeend', x);</script>`;"],
    ["eval in the page script", "const page = `<script>eval(code);</script>`;"],
    ["new Function in the page script", "const page = `<script>new Function('return 1');</script>`;"],
    ["a template with no substitutions, on its own", "const page = `el.innerHTML = x`;"],
  ])("counts one %s written in a template literal", (_label, text) => {
    expect(measure(`${text}\n`).dangerousCall).toBe(1);
  });

  it("counts each sink once, across the head, middle and tail of a template with substitutions", () => {
    const text = "const page = `a.innerHTML = 1; ${x} b.innerHTML = 2; eval(y) ${z} c.insertAdjacentHTML(p, q)`;\n";
    expect(measure(text).dangerousCall).toBe(4);
  });

  it("counts a template sink and a process launch in the same file as two", () => {
    expect(measure("execSync('ls');\nconst page = `el.innerHTML = x`;\n").dangerousCall).toBe(2);
  });

  it.each([
    ["an assignment in ordinary code (only template text is searched)", "el.innerHTML = x;"],
    ["a plain string", "const s = 'el.innerHTML = x';"],
    ["a comment", "// el.innerHTML = x\n/* eval(1) */"],
    ["a word that only contains a sink name", "const page = `medieval(1) and xnew Function2`;"],
    ["a comparison written as a method call", "const page = `el.innerHTML.length`;"],
  ])("does not count %s", (_label, text) => {
    expect(measure(`${text}\n`).dangerousCall).toBe(0);
  });

  it("stays linear on a large template full of near-misses", () => {
    const hostile = `const page = \`${"innerHTML ".repeat(100_000)}${"new ".repeat(100_000)}${"eval ".repeat(100_000)}\`;\n`;
    const started = performance.now();
    expect(measure(hostile).dangerousCall).toBe(0);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("longFunction can be switched off per file", () => {
  const long = `function f() {\n${"  step();\n".repeat(150)}}\n`;

  it("counts by default and not when countLongFunctions is false, leaving the other rules alone", () => {
    const text = `${long}try { f(); } catch {}\neval('x');\n`;
    expect(measureText(ts, "a.ts", text, { maxFunctionLines: 100 })).toMatchObject({ longFunction: 1, emptyCatch: 1, dangerousCall: 1 });
    expect(measureText(ts, "a.ts", text, { maxFunctionLines: 100, countLongFunctions: false })).toMatchObject({
      longFunction: 0,
      emptyCatch: 1,
      dangerousCall: 1,
    });
  });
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

  describe("longFunctionDirs", () => {
    const long = `function f() {\n${"  step();\n".repeat(160)}}\n`;
    const files = {
      "src/engine/big.ts": long,
      "src/engine/deep/big.ts": long,
      "src/other/big.ts": long,
      "src/other/smelly.ts": `${long}try { f(); } catch {}\n`,
      "src/engine-adjacent/big.ts": long,
    };

    it("counts every long function when no scope is given (the default is unchanged)", () => {
      expect(measureProject(makeProject(files)).totals.longFunction).toBe(5);
    });

    it("counts long functions only inside the given directories, at the given length", () => {
      const root = makeProject(files);
      const report = measureProject(root, { maxFunctionLines: 150, longFunctionDirs: ["src/engine"] });
      expect(report.totals.longFunction).toBe(2);
      expect(Object.keys(report.files)).toEqual(["src/engine/big.ts", "src/engine/deep/big.ts", "src/other/smelly.ts"]); // The last has only an empty catch.
    });

    it("leaves every other rule counted across all measured files", () => {
      const root = makeProject(files);
      const report = measureProject(root, { longFunctionDirs: ["src/engine"] });
      expect(report.totals).toEqual({ emptyCatch: 1, requireInFunction: 0, longFunction: 2, dangerousCall: 0 });
      expect(report.files["src/other/smelly.ts"]).toEqual({ emptyCatch: 1, requireInFunction: 0, longFunction: 0, dangerousCall: 0 });
    });

    it("accepts several directories, and the root as '.'", () => {
      const root = makeProject(files);
      expect(measureProject(root, { longFunctionDirs: ["src/engine", "src/other"] }).totals.longFunction).toBe(4);
      expect(measureProject(root, { longFunctionDirs: ["."] }).totals.longFunction).toBe(5);
    });

    it("fails, rather than counting zero, on a directory that does not exist or has no measured file", () => {
      const root = makeProject({ ...files, "src/empty/readme.md": "x" });
      expect(() => measureProject(root, { longFunctionDirs: ["src/engin"] })).toThrow("Source directory not found: src/engin");
      expect(() => measureProject(root, { longFunctionDirs: ["src/empty"] })).toThrow("No measured file under long-function directory: src/empty");
    });

    it("fails on a directory outside the measured source directories", () => {
      const root = makeProject({ ...files, "docs/a.ts": "export {};\n" });
      expect(() => measureProject(root, { longFunctionDirs: ["docs"] })).toThrow("No measured file under long-function directory: docs");
    });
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
    expect(() => readBaseline(makeProject({}))).toThrow(/Not a regular file|EISDIR/);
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
