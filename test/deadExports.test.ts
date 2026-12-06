import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeExports, findDeadExports, isTestFile, loadTypeScript } from "../src/index.js";
import type { DeadExport, SourceInput } from "../src/index.js";
import { resolveSpecifier } from "../src/deadExports/resolve.js";
import { makeProject } from "./helpers/project.js";

const ts = loadTypeScript(["."]);

/** Analyse `files` (path to text) examining exports under `src/`. */
function analyse(files: Record<string, string>, entryPoints: string[] = []): DeadExport[] {
  const inputs: SourceInput[] = Object.entries(files).map(([filePath, text]) => ({ path: filePath, text }));
  return analyzeExports(ts, inputs, {
    isSource: (file) => file.startsWith("src/"),
    entryPoints: new Set(entryPoints),
  });
}

const names = (dead: DeadExport[]): string[] => dead.map((item) => `${item.name}:${item.category}`);

describe("exports that count as used", () => {
  it("named imports, including aliases", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
      "src/main.ts": 'import { a, b as renamed } from "./lib.js";\nexport const main = [a, renamed];\n',
    });
    expect(names(dead)).toEqual(["c:unused", "main:unused"]);
  });

  it("default imports", () => {
    const dead = analyse({
      "src/lib.ts": "export default function thing() { return 1; }\nexport const other = 1;\n",
      "src/main.ts": 'import thing from "./lib";\nthing();\n',
    });
    expect(names(dead)).toEqual(["other:unused"]);
  });

  it("namespace imports used through property access only mark those properties", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/main.ts": 'import * as lib from "./lib.js";\nconsole.log(lib.a);\n',
    });
    expect(names(dead)).toEqual(["b:unused"]);
  });

  it("a namespace that escapes (passed around or indexed) marks every export", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/main.ts": 'import * as lib from "./lib.js";\nconsole.log(lib);\nconsole.log(lib["a"]);\n',
    });
    expect(dead).toEqual([]);
  });

  it("named and star re-exports", () => {
    const dead = analyse({
      "src/a.ts": "export const one = 1;\nexport const two = 2;\n",
      "src/b.ts": "export const three = 3;\n",
      "src/c.ts": "export const four = 4;\n",
      "src/barrel.ts": 'export { one } from "./a.js";\nexport * from "./b.js";\nexport * as ns from "./c.js";\n',
    }, ["src/barrel.ts"]);
    expect(names(dead)).toEqual(["two:unused"]);
  });

  it("require with destructuring, property access and a bound module", () => {
    const dead = analyse({
      "src/a.js": "exports.x = 1;\nexport const p = 1;\nexport const q = 2;\nexport const r = 3;\nexport const s = 4;\n",
      "src/user.js": [
        'const { p, q: renamed } = require("./a.js");',
        'const m = require("./a.js");',
        "m.r;",
        'require("./a.js").s;',
        "p; renamed;",
      ].join("\n"),
    });
    expect(names(dead)).toEqual([]);
  });

  it("dynamic import: awaited property access, destructuring, rest and bare use", () => {
    const dead = analyse({
      "src/a.ts": "export const x = 1;\nexport const y = 2;\n",
      "src/b.ts": "export const z = 1;\nexport const w = 2;\n",
      "src/c.ts": "export const k = 1;\nexport const l = 2;\n",
      "src/d.ts": "export const u = 1;\n",
      "src/main.ts": [
        'export async function load() {',
        '  const first = (await import("./a.js")).x;',
        '  const { z } = await import("./b.js");',
        '  const { ...everything } = await import("./c.js");',
        '  await import("./d.js");',
        "  return [first, z, everything];",
        "}",
      ].join("\n"),
    }, ["src/main.ts"]);
    expect(names(dead)).toEqual(["y:unused", "w:unused"]);
  });

  it("destructuring with a computed key counts as using everything", () => {
    const dead = analyse({
      "src/a.ts": "export const x = 1;\nexport const y = 2;\n",
      "src/main.ts": 'const key = "x";\nconst { [key]: v } = require("./a.js");\nexport const out = v;\n',
    }, ["src/main.ts"]);
    expect(dead).toEqual([]);
  });

  it("resolves directories to their index file", () => {
    const dead = analyse({
      "src/util/index.ts": "export const helper = 1;\n",
      "src/main.ts": 'import { helper } from "./util";\nhelper;\n',
    }, ["src/main.ts"]);
    expect(dead).toEqual([]);
  });

  it("a type-only import counts", () => {
    const dead = analyse({
      "src/types.ts": "export interface Shape { size: number }\n",
      "src/main.ts": 'import type { Shape } from "./types.js";\nexport const s: Shape = { size: 1 };\n',
    }, ["src/main.ts"]);
    expect(dead).toEqual([]);
  });

  it("a side-effect import and a package import use no export", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\n",
      "src/main.ts": 'import "./lib.js";\nimport { readFileSync } from "node:fs";\nreadFileSync;\n',
    });
    expect(names(dead)).toEqual(["a:unused"]);
  });

  it("references from files outside the examined directories count", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\n",
      "scripts/tool.ts": 'import { a } from "../src/lib.js";\na;\n',
    });
    expect(dead).toEqual([]);
  });

  it("an unresolved relative import is ignored", () => {
    expect(names(analyse({ "src/main.ts": 'import { x } from "./missing.js";\nx;\n' }))).toEqual([]);
  });
});

describe("export forms that are reported", () => {
  it("every declaration kind, with line numbers", () => {
    const dead = analyse({
      "src/a.ts": [
        "export function fn() {}",
        "export class Klass {}",
        "export interface Iface {}",
        "export type Alias = string;",
        "export enum Color { Red }",
        "export const { first, second: [third] } = { first: 1, second: [3, 4, 5] };",
        "export const [, skipped] = [1, 2];",
        "const local = 1;",
        "export { local as renamed };",
        "export default 42;",
      ].join("\n"),
    });
    expect(dead.map((item) => `${String(item.line)}:${item.name}`)).toEqual([
      "1:fn", "2:Klass", "3:Iface", "4:Alias", "5:Color", "6:first", "6:third", "7:skipped", "9:renamed", "10:default",
    ]);
    // The only use of `local` is inside the export list, which is not a use.
    expect(dead.every((item) => item.category === "unused")).toBe(true);
  });

  it("export default function and anonymous exports", () => {
    expect(names(analyse({ "src/a.ts": "export default function () {}\n" }))).toEqual(["default:unused"]);
  });

  it("ignores non-exported declarations", () => {
    expect(analyse({ "src/a.ts": "const a = 1;\nfunction b() {}\nclass C {}\nexport declare const d: number;\n" }).map((i) => i.name)).toEqual(["d"]);
  });

  it("skips an exported namespace and an import-equals declaration, but reports namespace members under their own names (a documented gap)", () => {
    expect(analyse({ "src/a.ts": "export namespace N { export const x = 1; }\nexport import fs = require(\"fs\");\nexport const kept = 1;\n" }).map((i) => i.name)).toEqual(["x", "kept"]);
  });

  it("records nothing for a nameless export the parser recovers from (invalid syntax)", () => {
    // `export function () {}` is a syntax error, but the parser still builds a declaration with no
    // name. The scan must neither crash nor invent an export for it.
    expect(analyse({ "src/a.ts": "export function () {}\nexport class {}\nexport const ok = 1;\n" }).map((i) => i.name)).toEqual(["ok"]);
  });

  it("ignores an anonymous default class without a name binding gracefully", () => {
    expect(names(analyse({ "src/a.ts": "export default class {}\n" }))).toEqual(["default:unused"]);
  });
});

describe("categories", () => {
  it("tests-only: imported only by a test file", () => {
    const dead = analyse({
      "src/a.ts": "export const a = 1;\n",
      "test/a.test.ts": 'import { a } from "../src/a.js";\na;\n',
    });
    expect(names(dead)).toEqual(["a:tests-only"]);
  });

  it("a production use wins over a test use", () => {
    const dead = analyse({
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": 'import { a } from "./a.js";\nexport const b = a;\n',
      "test/a.test.ts": 'import { a } from "../src/a.js";\na;\n',
    }, ["src/b.ts"]);
    expect(dead).toEqual([]);
  });

  it("own-file-only: used inside its own file, including shorthand properties", () => {
    const dead = analyse({
      "src/a.ts": "export const a = 1;\nexport const b = 2;\nexport const both = { a };\nexport function f() { return b + 1; }\n",
    });
    expect(names(dead)).toEqual(["a:own-file-only", "b:own-file-only", "both:unused", "f:unused"]);
  });

  it("a property with the same name is not a use of the export", () => {
    expect(names(analyse({ "src/a.ts": "export const size = 1;\nexport const o = { size: 2 };\nconst p = o.size;\nexport { p };\n" }))).toContain("size:unused");
  });

  it("does not examine test files, declaration files outside src, or entry points", () => {
    const dead = analyse({
      "src/a.test.ts": "export const helper = 1;\n",
      "src/__tests__/b.ts": "export const helper2 = 1;\n",
      "lib/c.ts": "export const outside = 1;\n",
      "src/index.ts": "export const api = 1;\n",
    }, ["src/index.ts"]);
    expect(dead).toEqual([]);
  });

  it("orders results by file then line", () => {
    const dead = analyse({
      "src/b.ts": "export const b2 = 1;\nexport const b1 = 1;\n",
      "src/a.ts": "export const a1 = 1;\n",
    });
    expect(dead.map((item) => `${item.file}:${item.name}`)).toEqual(["src/a.ts:a1", "src/b.ts:b2", "src/b.ts:b1"]);
  });
});

describe("JSX files", () => {
  it("parses .tsx and .jsx", () => {
    const dead = analyse({
      "src/view.tsx": "export const View = () => <div />;\n",
      "src/old.jsx": "export const Old = () => <span />;\n",
    });
    expect(names(dead)).toEqual(["Old:unused", "View:unused"]);
  });
});

describe("isTestFile", () => {
  it.each(["a.test.ts", "src/a.spec.mjs", "src/__tests__/a.ts", "test/a.ts", "pkg/tests/a.ts"])("%s is a test", (file) => {
    expect(isTestFile(file)).toBe(true);
  });

  it.each(["src/a.ts", "src/contest.ts", "src/latest/a.ts"])("%s is not a test", (file) => {
    expect(isTestFile(file)).toBe(false);
  });
});

describe("resolveSpecifier", () => {
  const known = new Set(["src/a.ts", "src/b/index.ts", "src/c.mts", "src/d.js", "src/e.tsx", "lib/up.ts"]);

  it.each([
    ["./a", "src/a.ts"],
    ["./a.js", "src/a.ts"],
    ["./b", "src/b/index.ts"],
    ["./c.mjs", "src/c.mts"],
    ["./d.js", "src/d.js"],
    ["./e.jsx", "src/e.tsx"],
    ["../lib/up.js", "lib/up.ts"],
  ])("%s resolves to %s", (specifier, expected) => {
    expect(resolveSpecifier(known, "src/main.ts", specifier)).toBe(expected);
  });

  it("does not resolve packages or missing files", () => {
    expect(resolveSpecifier(known, "src/main.ts", "vitest")).toBeUndefined();
    expect(resolveSpecifier(known, "src/main.ts", "./nope")).toBeUndefined();
    expect(resolveSpecifier(known, "src/main.ts", "./a.css")).toBeUndefined();
  });
});

describe("findDeadExports on disk", () => {
  const project = (): string =>
    makeProject({
      "src/index.ts": 'export { used } from "./used.js";\n',
      "src/used.ts": "export const used = 1;\nexport const stale = 2;\n",
      "src/types.d.ts": "export declare const ambient: number;\n",
      "test/used.test.ts": 'import { stale } from "../src/used.js";\nstale;\n',
      "node_modules/pkg/index.js": "export const ignored = 1;\n",
    });

  it("analyses the default src directory and honours entry points", () => {
    const dead = findDeadExports(project(), { entryPoints: ["src/index.ts"] });
    expect(dead).toEqual([{ file: "src/used.ts", name: "stale", line: 2, category: "tests-only" }]);
  });

  it("without an entry point the barrel's own re-export is not a declaration, so only the unused name remains", () => {
    expect(names(findDeadExports(project()))).toEqual(["stale:tests-only"]);
  });

  it("accepts custom source directories with trailing slashes", () => {
    const root = makeProject({ "lib/a.ts": "export const a = 1;\n" });
    expect(findDeadExports(root, { srcDirs: ["lib/"] }).map((item) => item.name)).toEqual(["a"]);
  });
});

describe("loadTypeScript", () => {
  it("prefers the copy installed in the project being checked", () => {
    const root = makeProject({
      "node_modules/typescript/index.js":
        'module.exports = { marker: "project-copy", createSourceFile() {}, ScriptTarget: {} };\n',
    });
    mkdirSync(path.join(root, "node_modules/typescript"), { recursive: true });
    writeFileSync(path.join(root, "node_modules/typescript/package.json"), '{"name":"typescript","main":"index.js"}');
    expect((loadTypeScript([root]) as unknown as { marker: string }).marker).toBe("project-copy");
  });

  it("falls back to the copy next to this package", () => {
    const root = makeProject({});
    expect(loadTypeScript([root]).version).toMatch(/^\d+\./);
  });

  it("explains how to install TypeScript when it is nowhere", () => {
    const nowhere = makeProject({});
    expect(() => loadTypeScript([nowhere], path.join(nowhere, "x.js"))).toThrow(
      /^This command needs TypeScript\. .*npm install --save-dev typescript@6/,
    );
  });

  it("skips a copy without the compiler API (TypeScript 7) and names it when nothing else works", () => {
    const root = makeProject({ "node_modules/typescript/index.js": 'module.exports = { version: "7.0.2" };\n' });
    writeFileSync(path.join(root, "node_modules/typescript/package.json"), '{"name":"typescript","main":"index.js"}');
    expect(() => loadTypeScript([root], path.join(root, "x.js"))).toThrow(/found TypeScript 7\.0\.2\. .*typescript@6/);
    expect(loadTypeScript([root]).version).toMatch(/^[56]\./);
  });

  it("reports an unusable copy with no version", () => {
    const root = makeProject({ "node_modules/typescript/index.js": "module.exports = null;\n" });
    writeFileSync(path.join(root, "node_modules/typescript/package.json"), '{"name":"typescript","main":"index.js"}');
    expect(() => loadTypeScript([root], path.join(root, "x.js"))).toThrow(/found TypeScript unknown version/);
  });
});
