import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findDeadExports } from "../src/deadExports/analyze.js";
import { resolveSpecifier } from "../src/deadExports/resolve.js";
import { loadTsconfigPaths, parseJsonc } from "../src/deadExports/tsconfig.js";
import { analyse } from "./helpers/analyse.js";

const dirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "guardrails-tsconfig-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe("parseJsonc and loadTsconfigPaths", () => {
  it("parses JSONC with line comments, block comments, escaped strings, and trailing commas", () => {
    const raw = [
      "{",
      "  // line comment",
      '  "url": "https://example.com/*not-a-comment*/\\"quoted\\"",',
      "  /* multi-line",
      "     block comment */",
      '  "arr": [1, 2,],',
      "}",
    ].join("\n");
    expect(parseJsonc(raw)).toEqual({ url: 'https://example.com/*not-a-comment*/"quoted"', arr: [1, 2] });
  });

  it("throws on unterminated block comment or non-object tsconfig", () => {
    expect(() => parseJsonc("/* never closed")).toThrow(/Unterminated block comment/);
    const dir = makeDir();
    writeFileSync(path.join(dir, "tsconfig.json"), '["not-an-object"]');
    expect(() => loadTsconfigPaths(dir)).toThrow(/expected JSON object/);
  });

  it("loads baseUrl, paths, relative extends chains, cycle guards, and ignores external extends & prototype keys", () => {
    const dir = makeDir();
    writeFileSync(
      path.join(dir, "tsconfig.base.json"),
      JSON.stringify({
        extends: "@tsconfig/node22/tsconfig.json",
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@/*": ["src/*"],
            "@shared/*": ["src/shared/*"],
            __proto__: ["evil/*"],
            constructor: ["evil/*"],
          },
        },
      }),
    );
    writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "./tsconfig.base",
        compilerOptions: {
          paths: {
            "@/*": ["src/*"],
            "@ui/*": ["src/ui/*"],
          },
        },
      }),
    );

    const loaded = loadTsconfigPaths(dir);
    expect(loaded?.baseUrl).toBe(".");
    expect(loaded?.paths.get("@/*")).toEqual(["src/*"]);
    expect(loaded?.paths.get("@ui/*")).toEqual(["src/ui/*"]);
    expect(loaded?.paths.has("__proto__")).toBe(false);

    // Cycle guard
    const cycDir = makeDir();
    writeFileSync(path.join(cycDir, "a.json"), JSON.stringify({ extends: "./b.json", compilerOptions: { baseUrl: "src" } }));
    writeFileSync(path.join(cycDir, "b.json"), JSON.stringify({ extends: "./a.json" }));
    expect(loadTsconfigPaths(cycDir, "a.json")?.baseUrl).toBe("src");

    // Absent tsconfig or tsconfig without baseUrl/paths returns undefined
    const emptyDir = makeDir();
    expect(loadTsconfigPaths(emptyDir)).toBeUndefined();
    writeFileSync(path.join(emptyDir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
    expect(loadTsconfigPaths(emptyDir)).toBeUndefined();

    // Symlink escaping root fails closed
    const outside = makeDir();
    writeFileSync(path.join(outside, "ext.json"), JSON.stringify({ compilerOptions: { baseUrl: "." } }));
    const linkDir = makeDir();
    symlinkSync(path.join(outside, "ext.json"), path.join(linkDir, "tsconfig.json"));
    expect(() => loadTsconfigPaths(linkDir)).toThrow(/outside the root/);
  });
});

describe("resolveSpecifier with tsconfig path aliases", () => {
  it("resolves exact aliases, wildcard aliases with longest-prefix precedence, and baseUrl imports", () => {
    const known = new Set(["src/config.ts", "src/utils/math.ts", "src/ui/button/index.tsx", "src/lib/helper.ts"]);
    const tsconfigPaths = {
      baseUrl: "src",
      paths: new Map<string, readonly string[]>([
        ["config", ["src/config"]],
        ["@/*", ["src/*"]],
        ["@ui/*", ["src/missing/*", "src/ui/*"]],
        ["@ui/special/*", ["src/ui/*"]],
      ]),
    };

    expect(resolveSpecifier(known, "src/app.ts", "config", tsconfigPaths)).toBe("src/config.ts");
    expect(resolveSpecifier(known, "src/app.ts", "@/utils/math.js", tsconfigPaths)).toBe("src/utils/math.ts");
    expect(resolveSpecifier(known, "src/app.ts", "@ui/button", tsconfigPaths)).toBe("src/ui/button/index.tsx");
    expect(resolveSpecifier(known, "src/app.ts", "@ui/special/button", tsconfigPaths)).toBe("src/ui/button/index.tsx");
    expect(resolveSpecifier(known, "src/app.ts", "lib/helper", tsconfigPaths)).toBe("src/lib/helper.ts");
    expect(resolveSpecifier(known, "src/app.ts", "react", tsconfigPaths)).toBeUndefined();
  });

  it("auto-loads tsconfig.json in findDeadExports so aliased imports mark exports as used", () => {
    const dir = makeDir();
    mkdirSync(path.join(dir, "src", "utils"), { recursive: true });
    writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
    );
    writeFileSync(path.join(dir, "src", "utils", "math.ts"), "export const add = (a: number, b: number) => a + b;\nexport const unused = 1;\n");
    writeFileSync(path.join(dir, "src", "index.ts"), 'import { add } from "@/utils/math";\nconsole.log(add(1, 2));\n');

    const dead = findDeadExports(dir, { entryPoints: ["src/index.ts"] });
    expect(dead.map((d) => `${d.file}:${d.name}:${d.category}`)).toEqual(["src/utils/math.ts:unused:unused"]);
  });
});

describe("CommonJS module.exports and exports.* in dead-exports", () => {
  it("tracks module.exports object literals, exports.foo, module.exports.bar, methods, string keys, and single default export", () => {
    const dead = analyse({
      "src/lib.cjs": [
        "function usedShorthand() { return 1; }",
        "function unusedShorthand() { return 2; }",
        "function ownOnly() { return 3; }",
        "ownOnly();",
        "function renamedLocal() { return 4; }",
        'module.exports = { usedShorthand, unusedShorthand, ownOnly, aliased: renamedLocal, "strKey": 5, method() {}, [dynamicKey]: 6 };',
      ].join("\n"),
      "src/named.cjs": [
        "const val = 1;",
        "exports.usedNamed = val;",
        "exports.unusedNamed = 2;",
        "module.exports.usedMod = 3;",
        "module.exports.unusedMod = 4;",
      ].join("\n"),
      "src/single.cjs": "function greet() { return 'hi'; }\nmodule.exports = greet;\n",
      "src/singleUnused.cjs": "module.exports = function() { return 0; };\n",
      "src/consumer.cjs": [
        'const { usedShorthand, aliased } = require("./lib.cjs");',
        'const named = require("./named.cjs");',
        'const greet = require("./single.cjs");',
        "usedShorthand(); aliased(); named.usedNamed; named.usedMod; greet();",
      ].join("\n"),
    });

    expect(dead.map((d) => `${d.file}:${d.name}:${d.category}`)).toEqual([
      "src/lib.cjs:unusedShorthand:unused",
      "src/lib.cjs:ownOnly:own-file-only",
      "src/lib.cjs:strKey:unused",
      "src/lib.cjs:method:unused",
      "src/named.cjs:unusedNamed:unused",
      "src/named.cjs:unusedMod:unused",
      "src/singleUnused.cjs:default:unused",
    ]);
  });

  it("tracks CommonJS re-exports through require()", () => {
    const dead = analyse(
      {
        "src/a.cjs": "exports.used = 1;\nexports.dead = 2;\n",
        "src/b.cjs": "exports.allUsed = 1;\n",
        "src/barrel.cjs": 'const { used } = require("./a.cjs");\nconst b = require("./b.cjs");\nmodule.exports = { used, b };\n',
      },
      ["src/barrel.cjs"],
    );
    expect(dead.map((d) => `${d.file}:${d.name}:${d.category}`)).toEqual(["src/a.cjs:dead:unused"]);
  });
});

describe("additional tsconfig and CommonJS edge cases", () => {
  it("handles unterminated strings, missing/escaping extends, non-array paths, paths-only configs, and oversized tsconfig", () => {
    expect(() => parseJsonc('{"a": "unterminated')).toThrow(/Unterminated string/);

    const dir = makeDir();
    const outside = makeDir();
    writeFileSync(path.join(outside, "parent.json"), JSON.stringify({ compilerOptions: { baseUrl: "src" } }));
    symlinkSync(path.join(outside, "parent.json"), path.join(dir, "escape.json"));
    writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "./escape.json",
        compilerOptions: {
          paths: { "@a/*": ["src/*"], bad: "not-an-array" },
        },
      }),
    );
    expect(() => loadTsconfigPaths(dir)).toThrow(/outside the root/);

    const pathsOnlyDir = makeDir();
    writeFileSync(
      path.join(pathsOnlyDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { paths: { "@a/*": ["src/*"], bad: "not-an-array" } } }),
    );
    const pathsOnly = loadTsconfigPaths(pathsOnlyDir);
    expect(pathsOnly?.baseUrl).toBeUndefined();
    expect(pathsOnly?.paths.get("@a/*")).toEqual(["src/*"]);

    // Missing relative extends
    const missDir = makeDir();
    writeFileSync(path.join(missDir, "tsconfig.json"), JSON.stringify({ extends: "./missing.json", compilerOptions: { paths: { "@x/*": ["src/*"] } } }));
    expect(loadTsconfigPaths(missDir)?.paths.get("@x/*")).toEqual(["src/*"]);

    // Oversized tsconfig fails closed
    const bigDir = makeDir();
    writeFileSync(path.join(bigDir, "tsconfig.json"), " ".repeat(1_000_005));
    expect(() => loadTsconfigPaths(bigDir)).toThrow(/exceeds/);

    // resolveSpecifier with paths-only config (no baseUrl) and shorter-prefix wildcard after longer-prefix
    const known = new Set(["src/ui/btn.ts"]);
    const cfg = {
      paths: new Map<string, readonly string[]>([
        ["@ui/deep/*", ["src/ui/*"]],
        ["@ui/*", ["src/other/*"]],
      ]),
    };
    expect(resolveSpecifier(known, "src/app.ts", "@ui/deep/btn", cfg)).toBe("src/ui/btn.ts");
    expect(resolveSpecifier(known, "src/app.ts", "unmatched/pkg", cfg)).toBeUndefined();
  });

  it("ignores non-exports top-level assignments, spreads, and computed methods in CommonJS", () => {
    const dead = analyse({
      "src/misc.cjs": [
        "let x = 0;",
        "x = 1;",
        "const obj = {};",
        "obj.prop = 2;",
        "const extra = { a: 1 };",
        "const sym = Symbol('k');",
        "module.exports = { ...extra, [sym]() {}, real: 1 };",
      ].join("\n"),
    });
    expect(dead.map((d) => `${d.name}:${d.category}`)).toEqual(["real:unused"]);
  });
});
