import path from "node:path";
import { describe, expect, it } from "vitest";
import { gitTrackedFiles, listFiles, toPosix } from "../src/files.js";
import { makeProject, trackAll, trySymlink } from "./helpers/project.js";

describe("listFiles", () => {
  const layout = {
    "b.ts": "",
    "a.js": "",
    "src/deep/c.ts": "",
    "node_modules/x/index.js": "",
    "dist/out.js": "",
    ".git/config": "",
  };

  it("returns sorted POSIX paths relative to the root and skips build and dependency directories", () => {
    const root = makeProject(layout);
    expect(listFiles(root, root)).toEqual(["a.js", "b.ts", "src/deep/c.ts"]);
  });

  it("filters by extension", () => {
    const root = makeProject(layout);
    expect(listFiles(root, root, { extensions: new Set([".ts"]) })).toEqual(["b.ts", "src/deep/c.ts"]);
  });

  it("honours a custom skip list", () => {
    const root = makeProject(layout);
    expect(listFiles(root, root, { skipDirs: new Set(["src"]) })).toContain("node_modules/x/index.js");
    expect(listFiles(root, root, { skipDirs: new Set(["src"]) })).not.toContain("src/deep/c.ts");
  });

  it("is relative to the root even when walking a subdirectory", () => {
    const root = makeProject(layout);
    expect(listFiles(root, path.join(root, "src"))).toEqual(["src/deep/c.ts"]);
  });

  it("never follows a symbolic link, and lists links only when asked", () => {
    const root = makeProject({ "real/a.ts": "", "real/b.ts": "" });
    const fileLink = trySymlink(path.join(root, "real", "a.ts"), path.join(root, "link.ts"));
    const dirLink = trySymlink(path.join(root, "real"), path.join(root, "dirlink"), "dir");
    if (!fileLink || !dirLink) return; // Windows without symlink privilege.
    expect(listFiles(root, root)).toEqual(["real/a.ts", "real/b.ts"]);
    expect(listFiles(root, root, { includeSpecial: true })).toEqual(["dirlink", "link.ts", "real/a.ts", "real/b.ts"]);
    expect(listFiles(root, root, { includeSpecial: true, extensions: new Set([".ts"]) })).toEqual(["link.ts", "real/a.ts", "real/b.ts"]);
  });

  it("fails closed for a directory that does not exist", () => {
    const root = makeProject({});
    expect(() => listFiles(root, path.join(root, "missing"))).toThrow("Could not read directory");
  });

});

describe("gitTrackedFiles", () => {
  it("lists tracked files, including names with spaces", () => {
    const root = makeProject({ "a b.ts": "", "src/c.ts": "" });
    trackAll(root);
    expect(gitTrackedFiles(root)?.sort()).toEqual(["a b.ts", "src/c.ts"]);
  });

  it("returns null outside a git work tree", () => {
    expect(gitTrackedFiles(makeProject({ "a.ts": "" }))).toBeNull();
  });
});

describe("toPosix", () => {
  it("converts the platform separator to forward slashes", () => {
    expect(toPosix(["a", "b"].join(path.sep))).toBe("a/b");
  });
});
