/**
 * `--version` and `-v` print the version from package.json on stdout and exit 0.
 * These run the committed dist/ entry point, which CI checks matches src/.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
const cli = path.join(root, "dist", "bin.js");
const version = (JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version: string }).version;

function run(args: string[]): { stdout: string; stderr: string; status: number | null } {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input: "", cwd: root });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

describe("command-line version", () => {
  it.each(["--version", "-v"])("%s prints the package.json version and exits 0", (flag) => {
    expect(run([flag])).toEqual({ stdout: version + "\n", stderr: "", status: 0 });
  });

  it("does not treat --version combined with other arguments as a version request", () => {
    const r = run(["--version", "--json"]);
    expect(r.status).toBe(2);
    expect(r.stdout).not.toBe(version + "\n");
  });

  it("documents --version and -v in the help", () => {
    expect(run(["help"]).stdout).toContain("--version, -v  Print the version and exit.");
  });
});
