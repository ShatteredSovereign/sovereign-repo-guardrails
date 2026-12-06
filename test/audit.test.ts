import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { advisoriesAtOrAbove, auditDependencies, createNpmRunner, npmInvocation, parseAuditOutput } from "../src/index.js";
import type { AuditEntry, AuditRunner } from "../src/index.js";
import { makeProject } from "./helpers/project.js";

const report = (vulnerabilities: Record<string, unknown>): string => JSON.stringify({ auditReportVersion: 2, vulnerabilities });

describe("parseAuditOutput", () => {
  it("reads severity, directness and fix kind, most severe first then by name", () => {
    const parsed = parseAuditOutput(
      report({
        zeta: { name: "zeta", severity: "high", isDirect: true, fixAvailable: true },
        alpha: { name: "alpha", severity: "high", isDirect: false, fixAvailable: { name: "x", version: "2.0.0", isSemVerMajor: true } },
        mid: { name: "mid", severity: "low", isDirect: false, fixAvailable: { name: "y", version: "1.0.1", isSemVerMajor: false } },
        top: { name: "top", severity: "critical", isDirect: false, fixAvailable: false },
      }),
    );
    expect(parsed).toEqual({
      advisories: [
        { name: "top", severity: "critical", direct: false, fix: "none" },
        { name: "alpha", severity: "high", direct: false, fix: "breaking" },
        { name: "zeta", severity: "high", direct: true, fix: "compatible" },
        { name: "mid", severity: "low", direct: false, fix: "compatible" },
      ],
    });
  });

  it("uses the object key when an entry has no name and skips entries with an unknown severity", () => {
    expect(parseAuditOutput(report({ keyed: { severity: "moderate" }, odd: { severity: "bad" } }))).toEqual({
      advisories: [{ name: "keyed", severity: "moderate", direct: false, fix: "none" }],
    });
  });

  it("accepts a clean report", () => {
    expect(parseAuditOutput(report({}))).toEqual({ advisories: [] });
  });

  it.each([
    ["not json", "npm audit did not print JSON"],
    ["[]", "npm audit printed an unexpected document"],
    ["{}", "npm audit printed no vulnerability list"],
    [JSON.stringify({ error: { summary: "offline" } }), "offline"],
    [JSON.stringify({ error: {} }), "npm audit reported an error"],
    [JSON.stringify({ message: "request failed, reason: ECONNREFUSED", error: { summary: "" } }), "request failed, reason: ECONNREFUSED"],
    [JSON.stringify({ message: "", error: { summary: "" } }), "npm audit reported an error"],
  ])("rejects %s", (stdout, reason) => {
    expect(parseAuditOutput(stdout)).toEqual({ reason });
  });
});

describe("auditDependencies", () => {
  const clean: AuditRunner = () => ({ stdout: report({}) });

  it("runs once per lockfile directory, ignoring node_modules", () => {
    const root = makeProject({
      "package-lock.json": "{}",
      "tools/package-lock.json": "{}",
      "node_modules/dep/package-lock.json": "{}",
    });
    const directories: string[] = [];
    const entries = auditDependencies(root, {
      runner: (directory) => {
        directories.push(path.relative(root, directory) || ".");
        return { stdout: report({}) };
      },
    });
    expect(entries.map((entry) => entry.directory)).toEqual([".", "tools"]);
    expect(directories).toEqual([".", "tools"]);
  });

  it("passes the production flag to the runner", () => {
    const root = makeProject({ "package-lock.json": "{}" });
    const seen: boolean[] = [];
    const runner: AuditRunner = (_directory, production) => {
      seen.push(production);
      return { stdout: report({}) };
    };
    auditDependencies(root, { runner });
    auditDependencies(root, { runner, production: true });
    expect(seen).toEqual([false, true]);
  });

  it("marks a lockfile unavailable when the runner fails or prints garbage", () => {
    const root = makeProject({ "package-lock.json": "{}" });
    expect(auditDependencies(root, { runner: () => ({ stdout: "", error: "spawn npm ENOENT" }) })).toEqual([
      { directory: ".", status: "unavailable", reason: "spawn npm ENOENT", advisories: [] },
    ]);
    expect(auditDependencies(root, { runner: () => ({ stdout: "oops" }) })[0]).toMatchObject({
      status: "unavailable",
      reason: "npm audit did not print JSON",
    });
  });

  it("returns nothing when there is no lockfile", () => {
    expect(auditDependencies(makeProject({ "a.txt": "" }), { runner: clean })).toEqual([]);
  });
});

describe("advisoriesAtOrAbove", () => {
  const entries: AuditEntry[] = [
    {
      directory: ".",
      status: "ok",
      advisories: [
        { name: "a", severity: "critical", direct: true, fix: "none" },
        { name: "b", severity: "moderate", direct: true, fix: "none" },
      ],
    },
    { directory: "x", status: "ok", advisories: [{ name: "c", severity: "high", direct: false, fix: "none" }] },
  ];

  it("includes the threshold severity and everything above, across directories", () => {
    expect(advisoriesAtOrAbove(entries, "high").map((advisory) => advisory.name)).toEqual(["a", "c"]);
    expect(advisoriesAtOrAbove(entries, "moderate")).toHaveLength(3);
    expect(advisoriesAtOrAbove(entries, "critical")).toHaveLength(1);
  });
});

describe("createNpmRunner", () => {
  /** A stand-in for npm: prints the arguments it received as a package name. */
  function fakeNpm(): { command: string; prefixArgs: string[] } {
    const root = makeProject({});
    const script = path.join(root, "fake-npm.mjs");
    writeFileSync(
      script,
      'console.log(JSON.stringify({ vulnerabilities: { [process.argv.slice(2).join(" ")]: { severity: "low" } } }));\n',
    );
    return { command: process.execPath, prefixArgs: [script] };
  }

  it("runs `audit --json` and returns standard output", () => {
    const runner = createNpmRunner(fakeNpm());
    const output = runner(".", false).stdout;
    expect(Object.keys((JSON.parse(output) as { vulnerabilities: object }).vulnerabilities)).toEqual(["audit --json"]);
  });

  it("adds --omit=dev in production mode", () => {
    const runner = createNpmRunner(fakeNpm());
    expect(runner(".", true).stdout).toContain("audit --json --omit=dev");
  });

  it("reports a command that cannot be started", () => {
    const runner = createNpmRunner({ command: "definitely-not-a-real-command-xyz" });
    expect(runner(".", false)).toMatchObject({ stdout: "", error: expect.stringContaining("ENOENT") as unknown });
  });

  it("starts npm through the command interpreter on Windows and directly elsewhere", () => {
    expect(npmInvocation("win32", "C:\\Windows\\System32\\cmd.exe")).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      prefixArgs: ["/d", "/s", "/c", "npm"],
    });
    expect(npmInvocation("win32", undefined)).toEqual({ command: "cmd.exe", prefixArgs: ["/d", "/s", "/c", "npm"] });
    expect(npmInvocation("linux")).toEqual({ command: "npm", prefixArgs: [] });
    expect(npmInvocation("darwin")).toEqual({ command: "npm", prefixArgs: [] });
  });

  it("really starts the installed npm on this platform (a directory with no lockfile is reported by npm itself, not by a failed spawn)", () => {
    const root = makeProject({ "package.json": "{}" });
    const result = createNpmRunner()(root, false);
    expect(result.error).toBeUndefined();
    expect(parseAuditOutput(result.stdout)).toHaveProperty("reason");
  });
});
