import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ExitCode, run, USAGE } from "../src/index.js";
import type { AuditRunner } from "../src/index.js";
import { capture, makeProject, trackAll } from "./helpers/project.js";
import { fakeSecrets } from "./helpers/secrets.js";

/** Run the CLI and return its exit code and combined stdout/stderr. */
function cli(argv: string[], auditRunner?: AuditRunner): { code: number; out: string; err: string } {
  const captured = capture();
  const code = run(argv, captured.io, auditRunner ? { auditRunner } : {});
  return { code, out: captured.out.join(""), err: captured.err.join("") };
}

describe("usage", () => {
  it("prints usage and fails when no command is given", () => {
    expect(cli([])).toEqual({ code: ExitCode.Failure, out: USAGE, err: "" });
  });

  it("prints usage and succeeds for `help`", () => {
    expect(cli(["help"])).toEqual({ code: ExitCode.Ok, out: USAGE, err: "" });
  });

  it("rejects unknown commands, including inherited object property names", () => {
    expect(cli(["frobnicate"])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("Unknown command: frobnicate") as unknown });
    expect(cli(["toString"]).err).toContain("Unknown command: toString");
  });

  it("fails when --root is not a directory, rather than scanning nothing", () => {
    const missing = path.join(makeProject({}), "no-such-dir");
    expect(cli(["secrets", "--root", missing])).toEqual({ code: ExitCode.Failure, out: "", err: `Root directory not found: ${missing}\n` });
  });

  it("rejects unknown options and extra arguments", () => {
    expect(cli(["secrets", "--nope"])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("nope") as unknown });
    expect(cli(["secrets", "extra"])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("Unexpected argument: extra") as unknown });
    expect(cli(["help", "extra"])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("Unexpected argument: extra") as unknown });
    expect(cli(["--help", "nope"])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("Unexpected argument: nope") as unknown });
  });
});

describe("secrets", () => {
  const dirty = (): string =>
    makeProject({ "src/a.ts": `const k = "${fakeSecrets.githubToken()}";\n`, "ok.ts": "export {};\n" });

  it("exits 1 with file:line and kind, never the secret", () => {
    const root = dirty();
    const result = cli(["secrets", "--root", root]);
    expect(result.code).toBe(ExitCode.Findings);
    expect(result.out).toContain("src/a.ts:1  provider-key");
    expect(result.out).toContain("1 finding in 2 files scanned (0 skipped).");
    expect(result.out).not.toContain(fakeSecrets.githubToken());
  });

  it("exits 0 for a clean repository, with singular wording", () => {
    const root = makeProject({ "a.ts": "export {};\n" });
    expect(cli(["secrets", "--root", root])).toMatchObject({ code: ExitCode.Ok, out: "0 findings in 1 file scanned (0 skipped).\n" });
  });

  it("prints JSON and honours --all", () => {
    const root = makeProject({ "tracked.ts": "x\n" });
    trackAll(root);
    writeFileSync(path.join(root, "loose.ts"), `${fakeSecrets.xai()}\n`);
    expect(cli(["secrets", "--root", root]).code).toBe(ExitCode.Findings);
    const result = cli(["secrets", "--root", root, "--all", "--json"]);
    expect(result.code).toBe(ExitCode.Findings);
    expect((JSON.parse(result.out) as { findings: unknown[] }).findings).toHaveLength(1);
  });

  it("defaults the root to the working directory", () => {
    expect(cli(["secrets"]).out).toMatch(/files? scanned/);
  });
});

describe("dead-exports", () => {
  const files = {
    "src/index.ts": 'export { used } from "./used.js";\n',
    "src/used.ts": "export const used = 1;\nexport const stale = 2;\n",
  };

  it("lists dead exports and exits 0 by default", () => {
    const result = cli(["dead-exports", "--root", makeProject(files), "--entry", "src/index.ts"]);
    expect(result).toEqual({ code: ExitCode.Ok, out: "src/used.ts:2  stale  unused\n1 dead export.\n", err: "" });
  });

  it("exits 1 with --fail only for unused exports", () => {
    const root = makeProject(files);
    expect(cli(["dead-exports", "--root", root, "--entry", "src/index.ts", "--fail"]).code).toBe(ExitCode.Findings);
    const testsOnly = makeProject({ ...files, "test/a.test.ts": 'import { stale } from "../src/used.js";\nstale;\n' });
    expect(cli(["dead-exports", "--root", testsOnly, "--entry", "src/index.ts", "--fail"]).code).toBe(ExitCode.Ok);
  });

  it("prints JSON and accepts --src", () => {
    const root = makeProject({ "lib/a.ts": "export const a = 1;\n" });
    const result = cli(["dead-exports", "--root", root, "--src", "lib", "--json"]);
    expect(JSON.parse(result.out)).toEqual([{ file: "lib/a.ts", name: "a", line: 1, category: "unused" }]);
  });
});

describe("dead-exports: command-only exports", () => {
  const files = {
    "src/lib.ts": "export function runScan() {}\nexport function stale() {}\n",
    "src/extension.ts": 'registerCommand("runScan", () => 0);\n',
  };
  const args = (root: string, ...extra: string[]): string[] => ["dead-exports", "--root", root, "--entry", "src/extension.ts", ...extra];

  it("lists them in their own section, not among the dead exports, and does not count them as dead", () => {
    const result = cli(args(makeProject(files)));
    expect(result.code).toBe(ExitCode.Ok);
    expect(result.out).toBe(
      "src/lib.ts:2  stale  unused\n" +
        "1 dead export.\n" +
        "\n" +
        "Command-only, for review (nothing imports these; each is named in a command registration, so they are not counted as dead or as used):\n" +
        "src/lib.ts:1  runScan\n" +
        "1 command-only export.\n",
    );
  });

  it("prints no command-only section when there are none", () => {
    const root = makeProject({ "src/lib.ts": "export function stale() {}\n" });
    expect(cli(args(root)).out).toBe("src/lib.ts:1  stale  unused\n1 dead export.\n");
  });

  it("does not fail --fail for a command-only export, and still fails for an unused one", () => {
    const onlyCommand = makeProject({ "src/lib.ts": "export function runScan() {}\n", "src/extension.ts": files["src/extension.ts"] });
    expect(cli(args(onlyCommand, "--fail")).code).toBe(ExitCode.Ok);
    expect(cli(args(makeProject(files), "--fail")).code).toBe(ExitCode.Findings);
  });

  it("marks the category in JSON output", () => {
    const parsed = JSON.parse(cli(args(makeProject(files), "--json")).out) as { name: string; category: string }[];
    expect(parsed.map((item) => `${item.name}:${item.category}`)).toEqual(["runScan:command-only", "stale:unused"]);
  });

  it("takes other call names with --command-call, and none with --no-command-calls", () => {
    const root = makeProject({ "src/lib.ts": "export function runScan() {}\n", "src/extension.ts": 'addAction("runScan", 0);\n' });
    expect(cli(args(root)).out).toBe("src/lib.ts:1  runScan  unused\n1 dead export.\n");
    expect(cli(args(root, "--command-call", "addAction")).out).toContain("1 command-only export.");
    const registered = makeProject(files);
    expect(cli(args(registered, "--no-command-calls")).out).toContain("src/lib.ts:1  runScan  unused");
    expect(cli(args(registered, "--no-command-calls")).out).not.toContain("Command-only");
  });
});

describe("audit", () => {
  const vulnerable: AuditRunner = () => ({
    stdout: JSON.stringify({
      vulnerabilities: {
        bad: { name: "bad", severity: "high", isDirect: true, fixAvailable: true },
        meh: { name: "meh", severity: "low", isDirect: false, fixAvailable: false },
      },
    }),
  });
  const root = (): string => makeProject({ "package-lock.json": "{}" });

  it("lists advisories and exits 1 at the default high threshold", () => {
    const result = cli(["audit", "--root", root()], vulnerable);
    expect(result.code).toBe(ExitCode.Findings);
    expect(result.out).toBe(".: 2 vulnerable packages\n  high  bad  direct  fix: compatible\n  low  meh  transitive  fix: none\n");
  });

  it("respects --fail-on", () => {
    expect(cli(["audit", "--root", root(), "--fail-on", "critical"], vulnerable).code).toBe(ExitCode.Ok);
    expect(cli(["audit", "--root", root(), "--fail-on", "low"], vulnerable).code).toBe(ExitCode.Findings);
    expect(cli(["audit", "--root", root(), "--fail-on", "none"], vulnerable).code).toBe(ExitCode.Ok);
  });

  it("rejects an unknown --fail-on value", () => {
    expect(cli(["audit", "--root", root(), "--fail-on", "severe"], vulnerable)).toMatchObject({
      code: ExitCode.Failure,
      err: expect.stringContaining("--fail-on must be one of") as unknown,
    });
  });

  it("fails when an audit is unavailable and says why", () => {
    const result = cli(["audit", "--root", root()], () => ({ stdout: "", error: "offline" }));
    expect(result).toMatchObject({ code: ExitCode.Failure, out: ".: audit unavailable (offline)\n" });
  });

  it("says so when there is no lockfile, and passes", () => {
    expect(cli(["audit", "--root", makeProject({})], vulnerable)).toEqual({ code: ExitCode.Ok, out: "No package-lock.json found.\n", err: "" });
  });

  it("prints JSON", () => {
    const result = cli(["audit", "--root", root(), "--json", "--production", "--fail-on", "none"], vulnerable);
    expect((JSON.parse(result.out) as { advisories: unknown[] }[])[0]?.advisories).toHaveLength(2);
  });

  it("uses the real npm runner when none is injected", () => {
    const empty = cli(["audit", "--root", makeProject({})]);
    expect(empty.code).toBe(ExitCode.Ok);
  });
});

describe("ratchet", () => {
  const smelly = "try { f(); } catch {}\n";
  const baselineIn = (root: string): string => path.join(root, ".guardrails-baseline.json");

  it("fails with a hint when there is no baseline", () => {
    const root = makeProject({ "src/a.ts": smelly });
    expect(cli(["ratchet", "--root", root])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("--update") as unknown });
  });

  it("counts long functions only under --long-function-dir, at --max-function-lines", () => {
    const long = `function f() {\n${"  step();\n".repeat(30)}}\n`;
    const root = makeProject({ "src/engine/a.ts": long, "src/other/b.ts": long });
    expect(cli(["ratchet", "--root", root, "--max-function-lines", "20", "--update"]).out).toContain("longFunction: 2\n");
    const scoped = ["--max-function-lines", "20", "--long-function-dir", "src/engine", "--baseline", "scoped.json", "--update"];
    expect(cli(["ratchet", "--root", root, ...scoped]).out).toContain("longFunction: 1\n");
  });

  it("exits 2 and names the directory when --long-function-dir does not exist or holds nothing measured", () => {
    const root = makeProject({ "src/a.ts": "export {};\n", "src/empty/readme.md": "x" });
    expect(cli(["ratchet", "--root", root, "--long-function-dir", "src/engin"])).toEqual({
      code: ExitCode.Failure,
      out: "",
      err: "Source directory not found: src/engin\n",
    });
    expect(cli(["ratchet", "--root", root, "--long-function-dir", "src/empty"]).err).toBe(
      "No measured file under long-function directory: src/empty\n",
    );
  });

  it("creates the baseline with --update, then passes against it", () => {
    const root = makeProject({ "src/a.ts": smelly });
    const created = cli(["ratchet", "--root", root, "--update"]);
    expect(created.code).toBe(ExitCode.Ok);
    expect(created.out).toContain("emptyCatch: 1");
    expect(created.out).toContain("Baseline written");
    expect(JSON.parse(readFileSync(baselineIn(root), "utf8"))).toEqual({ emptyCatch: 1, requireInFunction: 0, longFunction: 0, dangerousCall: 0 });
    expect(cli(["ratchet", "--root", root]).code).toBe(ExitCode.Ok);
  });

  it("fails on a regression and refuses to loosen the baseline even with --update", () => {
    const root = makeProject({ "src/a.ts": smelly });
    cli(["ratchet", "--root", root, "--update"]);
    writeFileSync(path.join(root, "src/b.ts"), smelly);
    const result = cli(["ratchet", "--root", root, "--update"]);
    expect(result.code).toBe(ExitCode.Findings);
    expect(result.out).toContain("REGRESSION emptyCatch: 1 -> 2");
    expect(result.out).not.toContain("Baseline written");
    expect(JSON.parse(readFileSync(baselineIn(root), "utf8"))).toMatchObject({ emptyCatch: 1 });
  });

  it("reports improvements and tightens the baseline with --update", () => {
    const root = makeProject({ "src/a.ts": smelly, "src/b.ts": smelly });
    cli(["ratchet", "--root", root, "--update"]);
    writeFileSync(path.join(root, "src/b.ts"), "export {};\n");
    const plain = cli(["ratchet", "--root", root]);
    expect(plain).toMatchObject({ code: ExitCode.Ok });
    expect(plain.out).toContain("improved emptyCatch: 2 -> 1");
    cli(["ratchet", "--root", root, "--update"]);
    expect(JSON.parse(readFileSync(baselineIn(root), "utf8"))).toMatchObject({ emptyCatch: 1 });
  });

  it("accepts a custom baseline path, --src and --max-function-lines, and prints JSON", () => {
    const root = makeProject({ "lib/a.ts": "function f() {\n  a();\n  b();\n}\n" });
    const args = ["ratchet", "--root", root, "--src", "lib", "--baseline", "custom.json", "--max-function-lines", "3"];
    expect(cli([...args, "--update"]).code).toBe(ExitCode.Ok);
    const result = cli([...args, "--json"]);
    expect(JSON.parse(readFileSync(path.join(root, "custom.json"), "utf8"))).toMatchObject({ longFunction: 1 });
    expect(JSON.parse(result.out)).toMatchObject({ totals: { longFunction: 1 }, regressions: [], improvements: [] });
  });

  it.each(["0", "-2", "1.5", "abc"])("rejects --max-function-lines %s", (value) => {
    const result = cli(["ratchet", "--root", makeProject({}), `--max-function-lines=${value}`]);
    expect(result).toMatchObject({ code: ExitCode.Failure, err: "--max-function-lines must be a positive integer.\n" });
  });

  it("reports a corrupt baseline as a failure, not a crash", () => {
    const root = makeProject({ "src/a.ts": smelly, ".guardrails-baseline.json": "{}" });
    expect(cli(["ratchet", "--root", root])).toMatchObject({ code: ExitCode.Failure, err: expect.stringContaining("is invalid") as unknown });
  });
});

describe("--src", () => {
  const layout = { "src/a.ts": "export const unusedA = 1;\ntry { f(); } catch {}\n", "tools/t.ts": "export const unusedT = 1;\n" };

  it.each([["dead-exports"], ["ratchet"]])("%s exits 2 and names the directory when --src does not exist", (command) => {
    const root = makeProject(layout);
    expect(cli([command, "--root", root, "--src", "srcc"])).toEqual({ code: ExitCode.Failure, out: "", err: "Source directory not found: srcc\n" });
  });

  it("a mistyped --src can no longer turn a ratchet regression into a pass", () => {
    const root = makeProject(layout);
    expect(cli(["ratchet", "--root", root, "--update"]).code).toBe(ExitCode.Ok);
    expect(cli(["ratchet", "--root", root, "--src", "srcc"]).code).toBe(ExitCode.Failure);
    expect(readFileSync(path.join(root, ".guardrails-baseline.json"), "utf8")).toContain('"emptyCatch": 1');
  });

  it("exits 2 when the project has no default `src` directory and none was given", () => {
    const root = makeProject({ "lib/a.ts": "export const a = 1;\n" });
    expect(cli(["dead-exports", "--root", root]).err).toBe("Source directory not found: src\n");
  });

  it("`--src .` examines the whole project", () => {
    const root = makeProject(layout);
    const result = cli(["dead-exports", "--root", root, "--src", ".", "--fail"]);
    expect(result.code).toBe(ExitCode.Findings);
    expect(result.out).toContain("tools/t.ts:1  unusedT  unused");
    expect(result.out).toContain("src/a.ts:1  unusedA  unused");
  });
});
