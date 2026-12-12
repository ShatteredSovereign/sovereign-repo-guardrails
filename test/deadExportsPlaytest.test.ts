import { describe, expect, it } from "vitest";
import { analyse, inFile, names } from "./helpers/analyse.js";

/** Playtest regressions found by running the tool on real repositories (zod, bulletproof-react). */
const LIB = "export const a = 1;\nexport const b = 2;\nexport default function def() {}\n";
const unusedIn = (files: Record<string, string>, file = "src/lib.ts"): string[] => inFile(analyse(files, ["src/main.ts"]), file);

describe("members of an exported namespace are not exports of the file", () => {
  const lib = [
    "export interface Schema { s: Schema.Props }",
    "export declare namespace Schema {",
    "  export interface Props { v: 1 }",
    "  export type Result = Props | null;",
    "}",
    "export namespace Util { export const helper = 1; export type T = string; }",
    "export const topLevel = 1;",
    "",
  ].join("\n");

  it("neither reports Props, Result, helper or T, even when nothing reads them by name", () => {
    const main = 'import type { Schema } from "./lib.js";\nexport const x: Schema.Props = { v: 1 };\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["topLevel:unused"]);
  });

  it("an ambient module block is not the file's own export either", () => {
    const files = { "src/lib.ts": 'declare module "other" {\n  export const injected: number;\n}\nexport const kept = 1;\n', "src/main.ts": "export const m = 1;\n" };
    expect(unusedIn(files)).toEqual(["kept:unused"]);
  });
});

describe("import(...).then(callback) hands the module to the callback", () => {
  it("a plain parameter is an alias: only the members it reads count", () => {
    const main = 'export const p = import("./lib.js").then((m) => m.a);\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["b:unused", "default:unused"]);
  });

  it("a function expression and a typed parameter work the same way", () => {
    const main = 'export const p = import("./lib.js").then(function (m: typeof import("./lib.js")) { return m.b; });\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["a:unused", "default:unused"]);
  });

  it("an object pattern takes its keys", () => {
    const main = 'export const p = import("./lib.js").then(({ a, default: d }) => [a, d]);\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["b:unused"]);
  });

  it("an array pattern, a rest parameter, a callback passed by name, a call that returns one, or no callback take everything", () => {
    const shapes = [
      'export const p = import("./lib.js").then(([x]) => x);\n',
      'export const p = import("./lib.js").then((...all) => all);\n',
      'const convert = (m: unknown) => m;\nexport const p = import("./lib.js").then(convert);\n',
      'const convert = (_q: number) => (m: unknown) => m;\nexport const p = import("./lib.js").then(convert(1));\n',
      'export const p = import("./lib.js").then();\n',
      'export const p = import("./lib.js").then((m) => m);\n',
    ];
    for (const main of shapes) expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual([]);
  });

  it("catch, finally and a property that is not then take everything", () => {
    for (const member of ["catch", "finally", "other"]) {
      const main = 'export const p = import("./lib.js").' + member + "(() => 1);\n";
      expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual([]);
    }
  });

  it("then is only special on import(): an export named then on a require()d module is still read by name", () => {
    const lib = "export const then = 1;\nexport const other = 2;\n";
    const main = 'export const t = require("./lib.js").then;\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["other:unused"]);
  });

  it("an awaited import still narrows by what is read (unchanged)", () => {
    const main = 'export async function f() {\n  const m = await import("./lib.js");\n  return m.a;\n}\n';
    expect(names(analyse({ "src/lib.ts": LIB, "src/main.ts": main }, ["src/main.ts"]).filter((d) => d.file === "src/lib.ts"))).toEqual(["b:unused", "default:unused"]);
  });
});

