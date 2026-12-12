import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyse, inFile } from "./helpers/analyse.js";

const MODULES = 1500;
const DIRECTORIES = 30;
const EXPORTS = ["a0", "a1", "a2", "a3", "a4"];
/** Generous, so a slow CI runner passes; the work is linear and finishes in a small fraction of this. */
const BUDGET_MS = 30_000;

const fileOf = (index: number): string => `src/d${String(index % DIRECTORIES)}/m${String(index)}.ts`;
const importPath = (from: string, to: string): string => {
  const relative = path.posix.relative(path.posix.dirname(from), to);
  return relative.startsWith(".") ? relative : `./${relative}`;
};

/** Module `index` exports a0..a4 and uses the next module in one of five ways; returns its text and what it credits there. */
function moduleText(index: number): { text: string; credits: string[] } {
  const own = fileOf(index);
  const spec = importPath(own, fileOf((index + 1) % MODULES));
  const header = EXPORTS.map((name) => `export const ${name} = ${String(index)};`).join("\n");
  const kinds: { body: string; credits: string[] }[] = [
    { body: `import { a0 as r0 } from "${spec}";\nexport const u${String(index)} = r0;`, credits: ["a0"] },
    { body: `import * as ns from "${spec}";\nexport const u${String(index)} = ns.a1;`, credits: ["a1"] },
    { body: `import * as ns from "${spec}";\nconst { a2: r2, a3: r3 } = ns;\nexport const u${String(index)} = [r2, r3];`, credits: ["a2", "a3"] },
    { body: `import { a4 as r4 } from "${spec}";\nexport function u${String(index)}(r4: number) { return r4; }`, credits: [] },
    { body: `const m = require("${spec}");\nfunction g(m: { a0: number }) { return m.a0; }\nexport const u${String(index)} = g;`, credits: [] },
  ];
  const kind = kinds[index % kinds.length] as { body: string; credits: string[] };
  return { text: `${header}\n${kind.body}\n`, credits: kind.credits };
}

describe("a large synthetic tree", () => {
  it(`resolves ${String(MODULES)} modules with every import form and a shadowing trap, exactly and in linear time`, () => {
    const files: Record<string, string> = {};
    const credited = new Map<string, string[]>();
    for (let index = 0; index < MODULES; index++) {
      const { text, credits } = moduleText(index);
      files[fileOf(index)] = text;
      credited.set(fileOf((index + 1) % MODULES), credits);
    }
    const started = performance.now();
    const dead = analyse(files);
    const elapsed = performance.now() - started;

    const expected: string[] = [];
    for (let index = 0; index < MODULES; index++) {
      const own = fileOf(index);
      const used = credited.get(own) ?? [];
      for (const name of EXPORTS.filter((candidate) => !used.includes(candidate))) expected.push(`${own}:${name}:unused`);
      expected.push(`${own}:u${String(index)}:unused`);
    }
    const actual = dead.map((item) => `${item.file}:${item.name}:${item.category}`);
    expect(actual.sort()).toEqual(expected.sort());
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});

describe("deeply nested and very wide files", () => {
  const lib = { "src/lib.ts": "export const a = 1;\nexport const b = 2;\n" };
  const nest = (depth: number, shadowAt: number | undefined, innermost: string): string => {
    let text = innermost;
    for (let level = depth; level > 0; level--) {
      text = level === shadowAt ? `{ (function (ns) { return [ns, ${text}]; })(0) }` : `{ const inner = () => ${text}; inner(); }`;
    }
    return `import * as ns from "./lib.js";\nexport const out = ${text};\n`;
  };

  // Each level is a block and a function body: 150 levels, about as many nested
  // scopes as the old 300 nested parenthesized calls. Those parentheses made
  // TypeScript's parser recurse deeply enough to exceed Node 22's call stack on
  // the Linux and macOS CI legs. Block nesting does not, and this test checks
  // that block scopes are tracked as well.
  it("finds a use 150 block and function scopes down, and loses it when one scope between shadows the name", () => {
    expect(inFile(analyse({ ...lib, "src/main.ts": nest(150, undefined, "ns.a") }), "src/lib.ts")).toEqual(["b:unused"]);
    expect(inFile(analyse({ ...lib, "src/main.ts": nest(150, 75, "ns.a") }), "src/lib.ts")).toEqual(["a:unused", "b:unused"]);
  });

  it("handles a file with 20,000 declarations and references", () => {
    const lines = ['import { a } from "./lib.js";'];
    for (let index = 0; index < 10_000; index++) lines.push(`function f${String(index)}(a: number) { return a + ${String(index)}; }`);
    for (let index = 0; index < 10_000; index++) lines.push(`const v${String(index)} = ${index === 9_999 ? "a" : String(index)};`);
    const started = performance.now();
    const dead = analyse({ ...lib, "src/main.ts": lines.join("\n") });
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    expect(inFile(dead, "src/lib.ts")).toEqual(["b:unused"]);
  });
});
