import { describe, expect, it } from "vitest";
import { analyse, inFile, names } from "./helpers/analyse.js";

/** Three exports, so a test can see exactly which of them were credited. */
const LIB = "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n";
const unusedIn = (files: Record<string, string>, file = "src/lib.ts"): string[] => inFile(analyse(files, ["src/main.ts"]), file);

describe("namespace destructuring credits only the names taken", () => {
  it("import * as ns; const { a, b } = ns", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import * as ns from "./lib.js";\nconst { a, b: renamed } = ns;\nexport const out = [a, renamed];\n' })).toEqual(["c:unused"]);
  });

  it("const _imp_x = require(...); const { a } = _imp_x", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'const _imp_x = require("./lib.js");\nconst { a } = _imp_x;\nexport const out = a;\n' })).toEqual(["b:unused", "c:unused"]);
  });

  it("a rest element or a computed key takes everything", () => {
    const rest = 'import * as ns from "./lib.js";\nconst { a, ...others } = ns;\nexport const out = [a, others];\n';
    const computed = 'import * as ns from "./lib.js";\nconst key = "b";\nconst { [key]: v } = ns;\nexport const out = v;\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": rest })).toEqual([]);
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": computed })).toEqual([]);
  });

  it("a nested pattern credits only the outer key", () => {
    const main = 'import * as ns from "./lib.js";\nconst { a: { deep } } = ns;\nexport const out = deep;\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["b:unused", "c:unused"]);
  });

  it("a destructuring assignment and a parameter-free alias", () => {
    const assign = 'import * as ns from "./lib.js";\nlet a;\n({ a } = ns);\nexport const out = a;\n';
    const alias = 'import * as ns from "./lib.js";\nconst again = ns;\nexport const out = again.b;\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": assign })).toEqual(["b:unused", "c:unused"]);
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": alias })).toEqual(["a:unused", "c:unused"]);
  });

  it("an object-literal assignment with a spread takes everything", () => {
    const main = 'import * as ns from "./lib.js";\nlet a;\nlet rest;\n({ a, ...rest } = ns);\nexport const out = [a, rest];\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual([]);
  });

  it("goes through a barrel one name at a time", () => {
    const files = {
      "src/lib.ts": LIB,
      "src/barrel.ts": 'export * from "./lib.js";\n',
      "src/main.ts": 'import * as ns from "./barrel.js";\nconst { c } = ns;\nexport const out = c;\n',
    };
    expect(unusedIn(files)).toEqual(["a:unused", "b:unused"]);
  });
});

describe("namespace access forms", () => {
  it("a string-literal index credits that name; any other index takes everything", () => {
    const literal = 'import * as ns from "./lib.js";\nexport const out = ns["a"];\n';
    const dynamic = 'import * as ns from "./lib.js";\nexport const out = (key: string) => (ns as Record<string, number>)[key];\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": literal })).toEqual(["b:unused", "c:unused"]);
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": dynamic })).toEqual([]);
  });

  it("sees through non-null, parentheses, as and satisfies", () => {
    const main = 'import * as ns from "./lib.js";\nexport const out = [ns!.a, (ns).b, (ns as object as typeof ns).c];\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual([]);
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import * as ns from "./lib.js";\nexport const out = ns!.a;\n' })).toEqual(["b:unused", "c:unused"]);
  });

  it("a qualified type name, typeof, and an import type credit the one name", () => {
    const lib = "export interface Shape { size: number }\nexport interface Other { id: number }\nexport const value = 1;\nexport const spare = 2;\n";
    const main = 'import * as ns from "./lib.js";\nexport type A = ns.Shape;\nexport type B = typeof ns.value;\nexport type C = import("./lib.js").Other;\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["spare:unused"]);
  });

  it("a nested import-type qualifier credits its first name and never resolves to a local of the same name", () => {
    const lib = "export const inner = 1;\nexport const spare = 1;\n";
    const main = 'type inner = string;\nexport type A = import("./lib.js").inner.T.U;\nexport const x: inner = "";\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["spare:unused"]);
  });

  it("an import type with no qualifier, and a bare namespace type query, take everything", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'export type All = typeof import("./lib.js");\n' })).toEqual([]);
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import * as ns from "./lib.js";\nexport type All = typeof ns;\n' })).toEqual([]);
  });

  it("import x = require(...) binds a namespace", () => {
    const main = 'import lib = require("./lib.js");\nexport const out = lib.a;\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["b:unused", "c:unused"]);
  });

  it("an exported alias exposes the whole module", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import * as ns from "./lib.js";\nexport const again = ns;\n' })).toEqual([]);
  });

  it("export { ns } exposes the whole module", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import * as ns from "./lib.js";\nexport { ns };\n' })).toEqual([]);
  });

  it("require(...)['a'] credits the literal key", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'export const out = require("./lib.js")["a"];\n' })).toEqual(["b:unused", "c:unused"]);
  });
});

describe("a module cast to typeof import(...) is read for what it is used for", () => {
  it("_imp_x as typeof import('./x'): destructuring and property access credit only the names read", () => {
    const main = [
      'import * as _imp_lib from "./lib.js";',
      'export function f(): number {',
      '  const { a } = _imp_lib as typeof import("./lib.js");',
      '  return a + (_imp_lib as typeof import("./lib.js")).b;',
      '}',
    ].join("\n");
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["c:unused"]);
  });

  it("covers satisfies and angle-bracket casts, and an untracked value cast to a module type", () => {
    const main = [
      "declare const loaded: unknown;",
      'export const x = (loaded as typeof import("./lib.js")).a;',
      'export const y = (loaded satisfies typeof import("./lib.js")).b;',
    ].join("\n");
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["c:unused"]);
    const angle = 'declare const loaded: unknown;\nexport const z = (<typeof import("./lib.js")>loaded).c;\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": angle })).toEqual(["a:unused", "b:unused"]);
  });

  it("a cast value that escapes takes everything; a bare typeof import type takes everything", () => {
    const escapes = 'declare const loaded: unknown;\nexport const m = loaded as typeof import("./lib.js");\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": escapes })).toEqual([]);
    const annotation = 'export type Shape = typeof import("./lib.js");\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": annotation })).toEqual([]);
  });
});

describe("a function that returns a module stands for it at its call sites", () => {
  const files = (main: string): Record<string, string> => ({ "src/lib.ts": LIB, "src/main.ts": main });

  it("a declared loader, an arrow loader, and an async loader credit what the callers read", () => {
    const declared = 'function load() { return require("./lib.js"); }\nexport const x = load().a;\n';
    const arrow = 'const load = () => require("./lib.js");\nconst m = load();\nexport const y = m.b;\n';
    const asynchronous = 'async function load() { return await import("./lib.js"); }\nexport async function z() { const { c } = await load(); return c; }\n';
    expect(unusedIn(files(declared))).toEqual(["b:unused", "c:unused"]);
    expect(unusedIn(files(arrow))).toEqual(["a:unused", "c:unused"]);
    expect(unusedIn(files(asynchronous))).toEqual(["a:unused", "b:unused"]);
  });

  it("a loader that is exported, anonymous, passed on, or called with the result passed on takes everything", () => {
    expect(unusedIn(files('export function load() { return require("./lib.js"); }\n'))).toEqual([]);
    expect(unusedIn(files('export const load = () => require("./lib.js");\n'))).toEqual([]);
    expect(unusedIn(files('register(() => { return require("./lib.js"); });\ndeclare function register(f: () => unknown): void;\n'))).toEqual([]);
    expect(unusedIn(files('function load() { return require("./lib.js"); }\nexport const f = load;\n'))).toEqual([]);
    expect(unusedIn(files('function load() { return require("./lib.js"); }\nexport const m = load();\n'))).toEqual([]);
  });

  it("an uncalled loader credits nothing; a same-named function elsewhere is a different binding", () => {
    expect(unusedIn(files('function load() { return require("./lib.js"); }\nexport const x = 1;\n'))).toEqual(["a:unused", "b:unused", "c:unused"]);
    const shadowed = 'function load() { return require("./lib.js"); }\nexport const x = load().a;\nexport function other(load: () => { b: number }) { return load().b; }\n';
    expect(unusedIn(files(shadowed))).toEqual(["b:unused", "c:unused"]);
  });

  it("follows loaders that return each other's results, and a loader that calls itself", () => {
    const chain = 'function inner() { return require("./lib.js"); }\nfunction outer() { return inner(); }\nexport const x = outer().c;\n';
    const self = 'function pick(n: number): { a: number } {\n  if (n > 0) return pick(n - 1);\n  return require("./lib.js");\n}\nexport const x = pick(1).a;\n';
    expect(unusedIn(files(chain))).toEqual(["a:unused", "b:unused"]);
    expect(unusedIn(files(self))).toEqual(["b:unused", "c:unused"]);
  });

  it("a return outside any function is invalid and takes everything", () => {
    expect(unusedIn(files('return require("./lib.js");\n'))).toEqual([]);
  });
});

describe("typeof import(...) as a declared type", () => {
  const files = (main: string): Record<string, string> => ({ "src/lib.ts": LIB, "src/main.ts": main });

  it("a function's declared return type makes its calls modules", () => {
    const main = 'function load(): typeof import("./lib.js") { return globalThis as never; }\nexport const x = load().a;\nconst { b } = load();\nexport const y = b;\n';
    expect(unusedIn(files(main))).toEqual(["c:unused"]);
  });

  it("a variable or parameter of the type reads only the members it uses", () => {
    const variable = 'declare const lib: typeof import("./lib.js");\nexport const x = lib.a;\n';
    const parameter = 'export function f(lib: typeof import("./lib.js")) { return lib.b; }\n';
    expect(unusedIn(files(variable))).toEqual(["b:unused", "c:unused"]);
    expect(unusedIn(files(parameter))).toEqual(["a:unused", "c:unused"]);
  });

  it("an exported variable, a destructured one, a property, an exported loader, and a loader type take everything", () => {
    expect(unusedIn(files('export declare const lib: typeof import("./lib.js");\n'))).toEqual([]);
    expect(unusedIn(files('declare const { a }: typeof import("./lib.js");\nexport const x = a;\n'))).toEqual([]);
    expect(unusedIn(files('export interface Holder { lib: typeof import("./lib.js") }\n'))).toEqual([]);
    expect(unusedIn(files('export function load(): typeof import("./lib.js") { return globalThis as never; }\n'))).toEqual([]);
    expect(unusedIn(files('export type Loader = () => typeof import("./lib.js");\n'))).toEqual([]);
  });
});

describe("a shadowing name is not a use of the import", () => {
  it("a parameter shadows a namespace import", () => {
    const main = 'import * as ns from "./lib.js";\nexport function f(ns: { a: number }) { return ns.a; }\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["a:unused", "b:unused", "c:unused"]);
  });

  it("a local variable shadows a named import, and the import is otherwise unused", () => {
    const main = 'import { a } from "./lib.js";\nexport function f() { const a = 1; return a; }\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["a:unused", "b:unused", "c:unused"]);
  });

  it("an import that is never referenced is not a use", () => {
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import { a, b } from "./lib.js";\nexport const out = b;\n' })).toEqual(["a:unused", "c:unused"]);
  });

  it("a use outside the shadowing scope still counts", () => {
    const main = 'import { a, b } from "./lib.js";\nexport function f(a: number) { return a; }\nexport const out = [a, b];\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["c:unused"]);
  });

  it("every way of declaring a name shadows", () => {
    const shadows = [
      "function f(a) { return a; }",
      "const g = (a) => a;",
      "function h({ a }) { return a; }",
      "function i([a]) { return a; }",
      "function j() { try { throw 1; } catch (a) { return a; } }",
      "function k() { for (let a = 0; a < 1; a++) { return a; } }",
      "function l() { for (const a of []) { return a; } }",
      "function m() { { let a = 1; return a; } }",
      "function n() { var a = 1; return a; }",
      "function o() { if (true) { var a = 2; } return a; }",
      "const p = function a() { return a; };",
      "const q = class a { static make() { return a; } };",
      "function r() { function a() {} return a; }",
      "function s() { class a {} return a; }",
      "function t(x) { switch (x) { case 1: { const a = 1; return a; } } }",
      "class U { m(a) { return a; } }",
      "class V { constructor(a) { this.a = a; } }",
      "const w = { m(a) { return a; }, get g() { const a = 1; return a; } };",
      "class X { static { const a = 1; Y.v = a; } }",
      "const Y = { v: 0 };",
      "enum Z { a = 1, b = a }",
    ];
    const main = ['import { a } from "./lib.js";', ...shadows, "export { f, g, h, i, j, k, l, m, n, o, p, q, r, s, t, U, V, w, X, Y, Z };"].join("\n");
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["a:unused", "b:unused", "c:unused"]);
  });

  it("a type parameter shadows an imported type, and a value does not shadow a type", () => {
    const lib = "export interface T { id: number }\nexport interface U { id: number }\n";
    const shadowed = 'import type { T } from "./lib.js";\nexport function f<T>(x: T): T { return x; }\n';
    const valueOnly = 'import type { U } from "./lib.js";\nexport function g(U: number): U | undefined { return U > 0 ? undefined : undefined; }\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": shadowed })).toEqual(["T:unused", "U:unused"]);
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": valueOnly })).toEqual(["T:unused"]);
  });

  it("a mapped-type key and an infer name shadow too", () => {
    const lib = "export type K = string;\nexport type R = number;\n";
    const main = 'import type { K, R } from "./lib.js";\nexport type M = { [K in "x" | "y"]: K };\nexport type I<T> = T extends Array<infer R> ? R : never;\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["K:unused", "R:unused"]);
  });

  it("two scopes may bind the same name to different modules", () => {
    const files = {
      "src/one.ts": "export const x = 1;\nexport const y = 2;\n",
      "src/two.ts": "export const x = 1;\nexport const y = 2;\n",
      "src/main.ts": 'export function f() { const m = require("./one.js"); return m.x; }\nexport function g() { const m = require("./two.js"); return m.y; }\n',
    };
    const dead = analyse(files, ["src/main.ts"]);
    expect(inFile(dead, "src/one.ts")).toEqual(["y:unused"]);
    expect(inFile(dead, "src/two.ts")).toEqual(["x:unused"]);
  });

  it("a shadowed namespace in a nested function does not take the outer module's names", () => {
    const main = [
      'import * as ns from "./lib.js";',
      "export function outer() {",
      "  const first = ns.a;",
      "  function inner(ns: { b: number }) { return ns.b; }",
      "  return [first, inner({ b: 1 })];",
      "}",
    ].join("\n");
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["b:unused", "c:unused"]);
  });

  it("export { name } of an imported binding is a re-export, followed like one", () => {
    const files = { "src/lib.ts": LIB, "src/barrel.ts": 'import { a, b } from "./lib.js";\nexport { a, b as renamed };\n' };
    expect(unusedIn(files)).toEqual(["a:unused", "b:unused", "c:unused"]);
    const used = { ...files, "src/main.ts": 'import { renamed } from "./barrel.js";\nexport const out = renamed;\n' };
    expect(unusedIn(used)).toEqual(["a:unused", "c:unused"]);
  });

  it("a JSX lower-case tag is not a use of a binding with that name", () => {
    const lib = "export const div = 1;\nexport const Box = 2;\n";
    const main = 'import { div, Box } from "./lib.js";\nexport const x = <div><Box /></div>;\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.tsx": main })).toEqual(["div:unused"]);
  });
});

describe("shapes that need their own branch", () => {
  it("takes only the key of a renamed destructuring assignment, and everything from an array pattern", () => {
    const renamed = 'import * as ns from "./lib.js";\nlet v;\n({ b: v } = ns);\nexport const out = v;\n';
    const array = 'import * as ns from "./lib.js";\nconst [first] = ns as unknown as number[];\nexport const out = first;\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": renamed })).toEqual(["a:unused", "c:unused"]);
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": array })).toEqual([]);
  });

  it("a string-literal key in a pattern names the export", () => {
    const lib = 'const odd = 1;\nexport { odd as "a-b" };\nexport const spare = 2;\n';
    const main = 'import * as ns from "./lib.js";\nconst { "a-b": odd } = ns;\nexport const out = odd;\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["spare:unused"]);
  });

  it("a method in a destructuring assignment target cannot be narrowed", () => {
    const main = 'import * as ns from "./lib.js";\n({ m() { return 1; } } = ns);\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual([]);
  });

  it("implements and interface extends name types; class extends names a value", () => {
    const lib = "export interface Shape { size: number }\nexport class Base {}\nexport interface Spare { id: number }\n";
    const main = [
      'import type { Shape, Base } from "./lib.js";',
      "export class A implements Shape { size = 1; }",
      "export interface B extends Shape { extra: number }",
      "export function f(Shape: number, Base: number): Base | undefined { return Shape > Base ? undefined : undefined; }",
    ].join("\n");
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["Spare:unused"]);
    const valueExtends = 'import { Base } from "./lib.js";\nexport class C extends Base {}\nexport function g(Base: number) { return Base; }\n';
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": valueExtends })).toEqual(["Shape:unused", "Spare:unused"]);
  });

  it("a computed or string enum member name declares nothing", () => {
    const main = 'import { a } from "./lib.js";\nexport enum E { "x-y" = 1, z = a }\n';
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["b:unused", "c:unused"]);
  });

  it("an unresolved module is ignored in every form", () => {
    const main = [
      'import * as a from "./missing-a.js";',
      'import b = require("./missing-b.js");',
      'import c = require(dynamicPath);',
      'export * as d from "./missing-d.js";',
      'export type T = import("./missing-e.js").X;',
      "export const out = [a, b, c];",
    ].join("\n");
    expect(unusedIn({ "src/lib.ts": LIB, "src/main.ts": main })).toEqual(["a:unused", "b:unused", "c:unused"]);
  });

  it("invalid source that leaves a nameless import does not throw", () => {
    expect(() => unusedIn({ "src/lib.ts": LIB, "src/main.ts": 'import { a as } from "./lib.js";\nimport a, from "./lib.js";\nexport enum {}\ntype X = infer U;\n' })).not.toThrow();
  });
});

describe("names that are not references", () => {
  it("a label and a type predicate's parameter name are not uses of an import", () => {
    const lib = "export const a = 1;\nexport const x = 2;\nexport const spare = 3;\n";
    const main = [
      'import { a, x } from "./lib.js";',
      "export function f(): void { a: for (;;) { b: for (;;) { continue a; } break a; } }",
      "export function g(value: unknown): x is string { return typeof value === 'string'; }",
    ].join("\n");
    expect(unusedIn({ "src/lib.ts": lib, "src/main.ts": main })).toEqual(["a:unused", "x:unused", "spare:unused"]);
  });
});

describe("own-file uses ignore shadowing names", () => {
  it("a parameter with the export's name is not a use of the export", () => {
    const lib = "export const a = 1;\nexport const b = 2;\nexport function f(a: number) { return a; }\nexport function g() { return b; }\n";
    expect(names(analyse({ "src/lib.ts": lib }))).toEqual(["a:unused", "b:own-file-only", "f:unused", "g:unused"]);
  });

  it("a property key or member of the same name is not a use either, and shorthand is", () => {
    const lib = "export const a = 1;\nexport const b = 2;\nexport const o = { a: 5, b };\nexport const p = o.a;\n";
    expect(names(analyse({ "src/lib.ts": lib }))).toEqual(["a:unused", "b:own-file-only", "o:own-file-only", "p:unused"]);
  });

  it("export { local as other } is not a use of the local", () => {
    expect(names(analyse({ "src/lib.ts": "const local = 1;\nexport { local as other };\n" }))).toEqual(["other:unused"]);
  });
});

describe("semantics kept from 0.2.0", () => {
  it("export * is not a use and registerCommand is its own category, with destructuring in play", () => {
    const files = {
      "src/lib.ts": LIB,
      "src/barrel.ts": 'export * from "./lib.js";\n',
      "src/cmd.ts": 'export const run = 1;\nexport const other = 2;\n',
      "src/main.ts": 'registerCommand("run", () => 1);\nregisterCommand("a", () => 2);\n',
    };
    const dead = analyse(files);
    expect(inFile(dead, "src/lib.ts")).toEqual(["a:command-only", "b:unused", "c:unused"]);
    expect(inFile(dead, "src/cmd.ts")).toEqual(["run:command-only", "other:unused"]);
  });
});
