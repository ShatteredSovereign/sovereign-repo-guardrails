import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findDeadExports, measureProject } from "../src/index.js";
import { isUnder, requireSourceFiles, resolveSourceDirs } from "../src/sourceDirs.js";
import { isCaseInsensitiveFileSystem, makeProject, trySymlink } from "./helpers/project.js";

const layout = { "src/a.ts": "export const a = 1;\n", "lib/b.ts": "export const b = 1;\ntry { f(); } catch {}\n", "docs/readme.md": "x\n" };

describe("resolveSourceDirs", () => {
  it("uses the defaults when nothing was requested, and returns POSIX paths relative to the root", () => {
    const root = makeProject(layout);
    expect(resolveSourceDirs(root, undefined, ["src"])).toEqual(["src"]);
    expect(resolveSourceDirs(root, ["lib", "src"], ["src"])).toEqual(["lib", "src"]);
  });

  it.each([["./src"], ["src/"], ["src//"], ["lib/../src"]])("normalises %s", (written) => {
    expect(resolveSourceDirs(makeProject(layout), [written], ["src"])).toEqual(["src"]);
  });

  it("treats `.` as the root itself (the empty string) and drops duplicates", () => {
    const root = makeProject(layout);
    expect(resolveSourceDirs(root, [".", "./", "src", "src/"], ["src"])).toEqual(["", "src"]);
  });

  it("accepts an absolute path inside the root", () => {
    const root = makeProject(layout);
    expect(resolveSourceDirs(root, [path.join(root, "lib")], ["src"])).toEqual(["lib"]);
  });

  it("fails for a missing directory, naming it, including the default one", () => {
    const root = makeProject(layout);
    expect(() => {
      resolveSourceDirs(root, ["srcc"], ["src"]);
    }).toThrow("Source directory not found: srcc");
    expect(() => {
      resolveSourceDirs(makeProject({ "lib/b.ts": "" }), undefined, ["src"]);
    }).toThrow("Source directory not found: src");
  });

  it("fails for a file given as a directory", () => {
    expect(() => {
      resolveSourceDirs(makeProject(layout), ["src/a.ts"], ["src"]);
    }).toThrow("Source path is not a directory: src/a.ts");
  });

  it("fails for a directory outside the root, however it is spelled", () => {
    const root = makeProject(layout);
    const sibling = makeProject({ "x/y.ts": "" });
    expect(() => {
      resolveSourceDirs(root, [".."], ["src"]);
    }).toThrow("outside the root");
    expect(() => {
      resolveSourceDirs(root, ["src/../.."], ["src"]);
    }).toThrow("outside the root");
    expect(() => {
      resolveSourceDirs(root, [sibling], ["src"]);
    }).toThrow("outside the root");
  });

  it("fails for a symbolic link that leads out of the root, and follows one that stays inside", () => {
    const root = makeProject(layout);
    const outside = makeProject({ "z.ts": "" });
    const out = trySymlink(outside, path.join(root, "escape"), "dir");
    const inside = trySymlink(path.join(root, "lib"), path.join(root, "alias"), "dir");
    if (!out || !inside) return; // Windows without symlink privilege.
    expect(() => {
      resolveSourceDirs(root, ["escape"], ["src"]);
    }).toThrow("outside the root");
    expect(resolveSourceDirs(root, ["alias"], ["src"])).toEqual(["lib"]);
  });

  it.skipIf(!isCaseInsensitiveFileSystem())("returns the file system's own letter case on a case-insensitive system", () => {
    expect(resolveSourceDirs(makeProject(layout), ["SRC", "Lib"], ["src"])).toEqual(["src", "lib"]);
  });
});

describe("isUnder", () => {
  it("matches whole path segments only, and everything for the root", () => {
    expect(isUnder("src", "src/a.ts")).toBe(true);
    expect(isUnder("src", "src2/a.ts")).toBe(false);
    expect(isUnder("src", "src")).toBe(false);
    expect(isUnder("", "anything/at/all.ts")).toBe(true);
  });
});

describe("requireSourceFiles", () => {
  it("fails only when a directory has no files, and calls the root `.`", () => {
    expect(() => {
      requireSourceFiles("src", 1);
    }).not.toThrow();
    expect(() => {
      requireSourceFiles("src", 0);
    }).toThrow("under source directory: src");
    expect(() => {
      requireSourceFiles("", 0);
    }).toThrow("under source directory: .");
  });
});

describe("commands no longer pass by examining nothing", () => {
  it("dead-exports and ratchet reject a mistyped directory", () => {
    const root = makeProject(layout);
    expect(() => {
      findDeadExports(root, { srcDirs: ["srcc"] });
    }).toThrow("Source directory not found");
    expect(() => {
      measureProject(root, { srcDirs: ["srcc"] });
    }).toThrow("Source directory not found");
  });

  it("both reject a directory with nothing to analyse, even when other directories have files", () => {
    const root = makeProject(layout);
    expect(() => {
      findDeadExports(root, { srcDirs: ["src", "docs"] });
    }).toThrow("No TypeScript or JavaScript files found under source directory: docs");
    expect(() => {
      measureProject(root, { srcDirs: ["src", "docs"] });
    }).toThrow("No TypeScript or JavaScript files found under source directory: docs");
    mkdirSync(path.join(root, "empty"));
    expect(() => {
      measureProject(root, { srcDirs: ["empty"] });
    }).toThrow("source directory: empty");
  });

  it("a declaration file alone does not count as something to analyse", () => {
    const root = makeProject({ "types/only.d.ts": "export declare const x: number;\n" });
    expect(() => {
      measureProject(root, { srcDirs: ["types"] });
    }).toThrow("No TypeScript or JavaScript files");
  });

  it("`.` examines the whole root, not nothing", () => {
    const root = makeProject(layout);
    writeFileSync(path.join(root, "top.ts"), "export const top = 1;\n");
    const dead = findDeadExports(root, { srcDirs: ["."] }).map((item) => item.file);
    expect(dead).toEqual(["lib/b.ts", "src/a.ts", "top.ts"]);
    expect(measureProject(root, { srcDirs: ["."] }).totals.emptyCatch).toBe(1);
  });

  it("a file reachable through two overlapping directories is counted once", () => {
    const root = makeProject(layout);
    expect(measureProject(root, { srcDirs: [".", "lib"] }).totals.emptyCatch).toBe(1);
  });

  it("`./src` and `src` find the same exports", () => {
    const root = makeProject(layout);
    expect(findDeadExports(root, { srcDirs: ["./src"] })).toEqual(findDeadExports(root, { srcDirs: ["src"] }));
  });
});
