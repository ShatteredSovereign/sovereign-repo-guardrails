#!/usr/bin/env node
/**
 * The `prepare` script: build `dist/` from `src/` when the TypeScript compiler is
 * installed, which it is for a checkout after `npm install` and when publishing.
 *
 * A git install (for example by the pre-commit framework, which installs this
 * repository globally) does not install development dependencies, so `tsc` is not
 * there. It does pack the repository first, and `prepack` runs `verify`, so the
 * packed copy already holds a freshly built `dist/`; in that case there is nothing
 * to build. With neither the compiler nor `dist/`, the install fails loudly.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

let hasCompiler = false;
try {
  hasCompiler = import.meta.resolve("typescript/package.json") !== "";
} catch {
  // Not installed: a git install without development dependencies.
}

if (hasCompiler) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["run", "build"], { stdio: "inherit", shell: process.platform === "win32" });
  process.exit(result.status ?? 1);
} else if (!existsSync(fileURLToPath(new URL("../dist/bin.js", import.meta.url)))) {
  console.error("sovereign-repo-guardrails: TypeScript is not installed and dist/ is missing, so the package cannot be built.");
  process.exit(1);
}
