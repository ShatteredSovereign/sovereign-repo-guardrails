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

  it("a namespace that escapes (passed around) marks every export", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/main.ts": 'import * as lib from "./lib.js";\nconsole.log(lib);\n',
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
    // exports.x is a CommonJS export and nothing in src/user.js reads it.
    expect(names(dead)).toEqual(["x:unused"]);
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

  it("skips an exported namespace and an import-equals declaration, and does not report the members of a namespace as exports of the file", () => {
    expect(analyse({ "src/a.ts": "export namespace N { export const x = 1; }\nexport import fs = require(\"fs\");\nexport const kept = 1;\n" }).map((i) => i.name)).toEqual(["kept"]);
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

describe("export * barrels do not count as using everything they re-export", () => {
  const lib = "export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport default function d() { return 4; }\n";

  it("reports every name when nothing imports the barrel", () => {
    const dead = analyse({ "src/lib.ts": lib, "src/barrel.ts": 'export * from "./lib.js";\n' });
    expect(names(dead)).toEqual(["a:unused", "b:unused", "c:unused", "default:unused"]);
  });

  it("credits only the names an importer takes from the barrel", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/barrel.ts": 'export * from "./lib.js";\n',
      "src/main.ts": 'import { a } from "./barrel.js";\nexport const main = a;\n',
    });
    expect(names(dead)).toEqual(["b:unused", "c:unused", "default:unused", "main:unused"]);
  });

  it("follows a name through a chain of barrels, and through a renamed import", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/inner.ts": 'export * from "./lib.js";\n',
      "src/outer.ts": 'export * from "./inner.js";\n',
      "src/main.ts": 'import { b as renamed } from "./outer.js";\nexport const main = renamed;\n',
    });
    expect(names(dead)).toEqual(["a:unused", "c:unused", "default:unused", "main:unused"]);
  });

  it("follows a barrel that re-exports several files, and a file re-exported by two barrels", () => {
    const dead = analyse({
      "src/one.ts": "export const x = 1;\nexport const y = 2;\n",
      "src/two.ts": "export const z = 3;\n",
      "src/barrel.ts": 'export * from "./one.js";\nexport * from "./two.js";\n',
      "src/other.ts": 'export * from "./one.js";\n',
      "src/main.ts": 'import { x, z } from "./barrel.js";\nimport { y } from "./other.js";\nexport const main = [x, y, z];\n',
    });
    expect(names(dead)).toEqual(["main:unused"]);
  });

  it("does not re-export default through export *", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/barrel.ts": 'export * from "./lib.js";\n',
      "src/main.ts": 'import d from "./barrel.js";\nexport const main = d;\n',
    });
    expect(names(dead)).toContain("default:unused");
  });

  it("leaves a name the barrel declares itself with the barrel", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\n",
      "src/barrel.ts": 'export const a = 2;\nexport * from "./lib.js";\n',
      "src/main.ts": 'import { a } from "./barrel.js";\nexport const main = a;\n',
    });
    expect(dead.map((item) => `${item.file}:${item.name}`)).toEqual(["src/lib.ts:a", "src/main.ts:main"]);
  });

  it("counts a namespace import of the barrel by the properties read, and an escaping one as everything", () => {
    const base = { "src/lib.ts": lib, "src/barrel.ts": 'export * from "./lib.js";\n' };
    expect(names(analyse({ ...base, "src/main.ts": 'import * as all from "./barrel.js";\nexport const main = all.a;\n' }))).toEqual([
      "b:unused",
      "c:unused",
      "default:unused",
      "main:unused",
    ]);
    expect(names(analyse({ ...base, "src/main.ts": 'import * as all from "./barrel.js";\nexport const main = Object.keys(all);\n' }))).toEqual(["main:unused"]);
  });

  it("counts everything an entry-point barrel re-exports, since it is the public API", () => {
    const dead = analyse({ "src/lib.ts": lib, "src/index.ts": 'export * from "./lib.js";\n' }, ["src/index.ts"]);
    expect(dead).toEqual([]);
  });

  it("counts an entry-point barrel's star re-export through a second barrel", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/inner.ts": 'export * from "./lib.js";\n',
      "src/index.ts": 'export * from "./inner.js";\n',
    }, ["src/index.ts"]);
    expect(dead).toEqual([]);
  });

  it("reports a name that only tests import through the barrel as tests-only", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/barrel.ts": 'export * from "./lib.js";\n',
      "src/lib.test.ts": 'import { a } from "./barrel.js";\na;\n',
    });
    expect(names(dead)).toEqual(["a:tests-only", "b:unused", "c:unused", "default:unused"]);
  });

  it("lets production use win over a test import through the same barrel", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\n",
      "src/barrel.ts": 'export * from "./lib.js";\n',
      "src/lib.test.ts": 'import { a } from "./barrel.js";\na;\n',
      "src/main.ts": 'import { a } from "./barrel.js";\nexport const main = a;\n',
    });
    expect(names(dead)).toEqual(["main:unused"]);
  });

  it("settles on barrels that re-export each other, and on a barrel that re-exports itself", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/one.ts": 'export * from "./two.js";\nexport * from "./lib.js";\nexport * from "./one.js";\n',
      "src/two.ts": 'export * from "./one.js";\n',
      "src/main.ts": 'import { a } from "./two.js";\nexport const main = a;\n',
    });
    expect(names(dead)).toEqual(["b:unused", "main:unused"]);
  });

  it("ignores an export * from a package, and keeps export * as ns conservative (everything counts as used)", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\n",
      "src/ext.ts": 'export * from "some-package";\n',
      "src/ns.ts": 'export * as lib from "./lib.js";\n',
    });
    expect(dead).toEqual([]);
  });
});

describe("named re-exports are not uses either", () => {
  it("reports a name that a barrel re-exports by name when nothing imports the barrel", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/barrel.ts": 'export { a } from "./lib.js";\n',
    });
    expect(names(dead)).toEqual(["a:unused", "b:unused"]);
  });

  it("credits only the re-exported name an importer takes from the barrel", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\n",
      "src/barrel.ts": 'export { a, b } from "./lib.js";\n',
      "src/main.ts": 'import { a } from "./barrel.js";\nexport const main = a;\n',
    });
    expect(names(dead)).toEqual(["b:unused", "main:unused"]);
  });

  it("follows a renamed re-export, export { a as b } from, by the name the barrel exposes", () => {
    const files = {
      "src/lib.ts": "export const a = 1;\n",
      "src/barrel.ts": 'export { a as renamed } from "./lib.js";\n',
    };
    expect(names(analyse(files))).toEqual(["a:unused"]);
    expect(names(analyse({ ...files, "src/main.ts": 'import { renamed } from "./barrel.js";\nexport const main = renamed;\n' }))).toEqual(["main:unused"]);
    expect(names(analyse({ ...files, "src/main.ts": 'import { a } from "./barrel.js";\nexport const main = a;\n' }))).toEqual(["a:unused", "main:unused"]);
  });

  it("follows a name through a chain of named and star barrels, and through cycles", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
      "src/one.ts": 'export { a as alpha, b } from "./lib.js";\n',
      "src/two.ts": 'export * from "./one.js";\nexport { b as beta } from "./one.js";\n',
      "src/three.ts": 'export { alpha } from "./two.js";\nexport * from "./two.js";\n',
      "src/loopA.ts": 'export { c } from "./loopB.js";\n',
      "src/loopB.ts": 'export { c } from "./loopA.js";\n',
      "src/main.ts": 'import { alpha, beta } from "./three.js";\nexport const main = [alpha, beta];\n',
    });
    expect(names(dead)).toEqual(["c:unused", "main:unused"]);
  });

  it("does not let a star re-export pass a name that a named re-export of the same barrel shadows", () => {
    const dead = analyse({
      "src/star.ts": "export const a = 1;\n",
      "src/named.ts": "export const a = 2;\n",
      "src/barrel.ts": 'export * from "./star.js";\nexport { a } from "./named.js";\n',
      "src/main.ts": 'import { a } from "./barrel.js";\nexport const main = a;\n',
    });
    expect(dead.map((item) => `${item.file}:${item.name}`)).toEqual(["src/main.ts:main", "src/star.ts:a"]);
  });

  it("follows default re-exported by name, which export * never does", () => {
    const dead = analyse({
      "src/lib.ts": "export default function d() { return 1; }\n",
      "src/barrel.ts": 'export { default } from "./lib.js";\n',
      "src/main.ts": 'import d from "./barrel.js";\nexport const main = d;\n',
    });
    expect(names(dead)).toEqual(["main:unused"]);
    expect(names(analyse({ "src/lib.ts": "export default function d() { return 1; }\n", "src/barrel.ts": 'export { default } from "./lib.js";\n' }))).toEqual(["default:unused"]);
  });

  it("counts a namespace import of a named-re-export barrel by the properties read, and an escaping one as everything", () => {
    const base = { "src/lib.ts": "export const a = 1;\nexport const b = 2;\n", "src/barrel.ts": 'export { a, b } from "./lib.js";\n' };
    expect(names(analyse({ ...base, "src/main.ts": 'import * as all from "./barrel.js";\nexport const main = all.a;\n' }))).toEqual(["b:unused", "main:unused"]);
    expect(names(analyse({ ...base, "src/main.ts": 'import * as all from "./barrel.js";\nexport const main = Object.keys(all);\n' }))).toEqual(["main:unused"]);
  });

  it("counts a named re-export from an entry-point barrel, directly or through another barrel", () => {
    expect(analyse({ "src/lib.ts": "export const a = 1;\n", "src/index.ts": 'export { a } from "./lib.js";\n' }, ["src/index.ts"])).toEqual([]);
    expect(
      analyse(
        {
          "src/lib.ts": "export const a = 1;\n",
          "src/inner.ts": 'export { a as b } from "./lib.js";\n',
          "src/index.ts": 'export * from "./inner.js";\n',
        },
        ["src/index.ts"],
      ),
    ).toEqual([]);
  });

  it("reports a name that only tests import through a named re-export as tests-only", () => {
    const dead = analyse({
      "src/lib.ts": "export const a = 1;\n",
      "src/barrel.ts": 'export { a } from "./lib.js";\n',
      "src/lib.test.ts": 'import { a } from "./barrel.js";\na;\n',
    });
    expect(names(dead)).toEqual(["a:tests-only"]);
  });

  it("ignores a named re-export from a package that is not analysed", () => {
    expect(analyse({ "src/barrel.ts": 'export { thing } from "some-package";\n' })).toEqual([]);
  });
});

describe("command-only exports (named in registerCommand, imported by nothing)", () => {
  const lib = "export function runScan() {}\nexport function other() {}\n";

  it("reports a name registered as a command in another file as command-only, not unused and not used", () => {
    const dead = analyse({ "src/lib.ts": lib, "src/extension.ts": 'registerCommand("runScan", () => 0);\n' });
    expect(names(dead)).toEqual(["runScan:command-only", "other:unused"]);
  });

  it("matches the vscode.commands.registerCommand form and a template literal without substitutions", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/extension.ts": 'vscode.commands.registerCommand("runScan", () => 0);\nregisterCommand(`other`, () => 0);\n',
    });
    expect(names(dead)).toEqual(["runScan:command-only", "other:command-only"]);
  });

  it("does not credit anything when the first argument is not a plain string", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/extension.ts": 'const id = "runScan";\nregisterCommand(id, () => 0);\nregisterCommand();\nregisterCommand(`x${id}`, 0);\nregistry["registerCommand"]("other", 0);\n',
    });
    expect(names(dead)).toEqual(["runScan:unused", "other:unused"]);
  });

  it("is not used when something also imports it: real use wins", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/extension.ts": 'import { runScan } from "./lib.js";\nregisterCommand("runScan", runScan);\n',
    });
    expect(names(dead)).toEqual(["other:unused"]);
  });

  it("does not count a registration in the file that declares the export, or in a test file", () => {
    const dead = analyse({
      "src/lib.ts": 'export function runScan() {}\nregisterCommand("runScan", runScan);\n',
      "src/lib.test.ts": 'registerCommand("other", 0);\n',
      "src/more.ts": "export function other() {}\n",
    });
    expect(names(dead)).toEqual(["runScan:own-file-only", "other:unused"]);
  });

  it("takes precedence over tests-only, because a registered command needs a human to confirm it", () => {
    const dead = analyse({
      "src/lib.ts": lib,
      "src/lib.test.ts": 'import { runScan } from "./lib.js";\nrunScan();\n',
      "src/extension.ts": 'registerCommand("runScan", () => 0);\n',
    });
    expect(names(dead)).toEqual(["runScan:command-only", "other:unused"]);
  });

  it("is switched off by an empty list, and can use other call names", () => {
    const files = { "src/lib.ts": lib, "src/extension.ts": 'registerCommand("runScan", 0);\nregisterEditorAction("other", 0);\n' };
    const run = (commandCalls: string[]): string[] =>
      names(analyzeExports(ts, Object.entries(files).map(([filePath, text]) => ({ path: filePath, text })), { isSource: (f) => f.startsWith("src/"), commandCalls }));
    expect(run([])).toEqual(["runScan:unused", "other:unused"]);
    expect(run(["registerEditorAction"])).toEqual(["runScan:unused", "other:command-only"]);
    expect(run(["registerCommand", "registerEditorAction"])).toEqual(["runScan:command-only", "other:command-only"]);
  });

  it("is reported by findDeadExports on disk, and the option reaches it", () => {
    const root = makeProject({ "src/lib.ts": lib, "src/extension.ts": 'registerCommand("runScan", () => 0);\n' });
    expect(names(findDeadExports(root, { entryPoints: ["src/extension.ts"] }))).toEqual(["runScan:command-only", "other:unused"]);
    expect(names(findDeadExports(root, { entryPoints: ["src/extension.ts"], commandCalls: [] }))).toEqual(["runScan:unused", "other:unused"]);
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

  it("without an entry point the barrel's named re-export is not a use, so the re-exported name is reported too", () => {
    expect(names(findDeadExports(project()))).toEqual(["used:unused", "stale:tests-only"]);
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
