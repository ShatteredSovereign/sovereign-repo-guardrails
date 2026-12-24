/**
 * Star/Feedback links on the command line: shown for a person at a terminal,
 * and silent everywhere else (CI, pipes, JSON/SARIF, programmatic callers).
 * Process-level tests run the built CLI in dist/, which `prepare` builds on `npm ci`.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { run, USAGE } from "../src/runner.js";
import { ExitCode } from "../src/types.js";
import { ISSUES_URL, processTerminalFacts, REPOSITORY_URL, showStarLinks, STAR_LINKS_FEEDBACK, STAR_LINKS_HELP, type TerminalFacts } from "../src/starLinks.js";
import { feedbackUsage, runFeedback } from "../src/feedbackCli.js";
import type { FeedbackIo, FeedbackRuntime } from "../src/feedbackCli.js";
import { feedbackMain } from "../src/feedbackSystem.js";
import type { FeedbackProcess } from "../src/feedbackSystem.js";
import { capture } from "./helpers/project.js";

const CI_NAMES = ["CI", "CONTINUOUS_INTEGRATION", "GITHUB_ACTIONS", "BUILD_NUMBER", "TF_BUILD"];
const person: TerminalFacts = { stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ["help"] };
const LINKED_HELP = USAGE + STAR_LINKS_HELP + "\n";

describe("showStarLinks", () => {
  it("is true only for a person at a terminal outside CI", () => {
    expect(showStarLinks(person)).toBe(true);
  });

  it.each([
    ["stdout piped", { stdoutIsTty: false }],
    ["stdin not a terminal", { stdinIsTty: false }],
    ["neither a terminal", { stdoutIsTty: false, stdinIsTty: false }],
  ])("is false when %s", (_label, change) => {
    expect(showStarLinks({ ...person, ...change })).toBe(false);
  });

  it.each(CI_NAMES)("is false when %s is set", (name) => {
    for (const value of ["true", "1", "yes"]) expect(showStarLinks({ ...person, env: { [name]: value } })).toBe(false);
  });

  it.each(["", "false", "FALSE", "0"])("ignores a CI value of %j", (value) => {
    expect(showStarLinks({ ...person, env: { CI: value } })).toBe(true);
  });

  it.each([["--json"], ["--json=true"], ["--format", "json"], ["--format=json"], ["--format", "sarif"], ["--format=sarif"], ["help", "--json"]])(
    "is false for machine-readable output %j",
    (...argv) => {
      expect(showStarLinks({ ...person, argv })).toBe(false);
    },
  );

  it("allows --format text and a trailing --format with no value", () => {
    expect(showStarLinks({ ...person, argv: ["help", "--format", "text"] })).toBe(true);
    expect(showStarLinks({ ...person, argv: ["help", "--format"] })).toBe(true);
  });

  it("reads the running process without throwing", () => {
    const facts = processTerminalFacts(["help"]);
    expect(facts.argv).toEqual(["help"]);
    expect(typeof showStarLinks(facts)).toBe("boolean");
  });

  it("names the repository and the issues page", () => {
    expect(REPOSITORY_URL).toBe("https://github.com/ShatteredSovereign/sovereign-repo-guardrails");
    expect(ISSUES_URL).toBe(REPOSITORY_URL + "/issues");
    expect(STAR_LINKS_HELP).toContain("Star it on GitHub: " + REPOSITORY_URL);
    expect(STAR_LINKS_HELP).toContain(ISSUES_URL);
    expect(STAR_LINKS_FEEDBACK.trim().split("\n")).toHaveLength(1);
    expect(STAR_LINKS_FEEDBACK).toContain(REPOSITORY_URL);
  });
});

function help(argv: string[], facts: TerminalFacts): { code: number; out: string; err: string } {
  const captured = capture();
  const code = run(argv, captured.io, { terminal: () => facts });
  return { code, out: captured.out.join(""), err: captured.err.join("") };
}

describe("run: help", () => {
  it.each([["help"], ["--help"], ["-h"], ["secrets", "--help"], ["ratchet", "-h"]])("adds the links for a person at a terminal (%j)", (...argv) => {
    expect(help(argv, person)).toEqual({ code: ExitCode.Ok, out: LINKED_HELP, err: "" });
  });

  it.each([
    ["CI", { env: { CI: "true" } }],
    ["piped stdout", { stdoutIsTty: false }],
    ["no terminal on stdin", { stdinIsTty: false }],
    ["--json", { argv: ["help", "--json"] }],
    ["--format sarif", { argv: ["help", "--format", "sarif"] }],
  ])("prints exactly the old help under %s", (_label, change) => {
    const argv = "argv" in change ? [...change.argv] : ["help"];
    expect(help(argv, { ...person, ...change, argv })).toEqual({ code: ExitCode.Ok, out: USAGE, err: "" });
  });

  it("prints --help exactly as help when links are off", () => {
    expect(help(["--help"], { ...person, stdoutIsTty: false })).toEqual({ code: ExitCode.Ok, out: USAGE, err: "" });
  });

  it("never adds links when no command is given, even at a terminal", () => {
    expect(help([], person)).toEqual({ code: ExitCode.Failure, out: USAGE, err: "" });
  });

  it("never adds links to usage errors, even at a terminal", () => {
    const unknown = help(["bogus"], person);
    expect(unknown.code).toBe(ExitCode.Failure);
    expect(unknown.err).toContain(USAGE);
    expect(unknown.err).not.toContain("Star it on GitHub");
    const bad = help(["--bogus"], person);
    expect(bad.err).not.toContain("Star it on GitHub");
  });

  it("never adds links to check output", () => {
    const captured = capture();
    run(["secrets", "--all"], captured.io, { terminal: () => person });
    expect(captured.out.join("") + captured.err.join("")).not.toContain("Star it on GitHub");
  });

  it("uses this process's terminal facts by default", () => {
    const captured = capture();
    expect(run(["help"], captured.io)).toBe(ExitCode.Ok);
    const expected = showStarLinks(processTerminalFacts(["help"])) ? LINKED_HELP : USAGE;
    expect(captured.out.join("")).toBe(expected);
  });
});

function feedbackHarness(starLinks: boolean | undefined): { io: FeedbackIo; runtime: FeedbackRuntime; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const io: FeedbackIo = {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    interactive: false,
    ask: () => Promise.resolve(""),
    ...(starLinks === undefined ? {} : { starLinks }),
  };
  const runtime: FeedbackRuntime = {
    pkg: { name: "sovereign-repo-guardrails", version: "0.3.0" },
    readFile: () => "",
    writeFile: () => undefined,
    openUrl: () => Promise.resolve(true),
    runGh: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  };
  return { io, runtime, out, err };
}

describe("feedback command links", () => {
  it("adds the links to feedback --help only when allowed", async () => {
    const on = feedbackHarness(true);
    await runFeedback(["--help"], on.io, on.runtime);
    expect(on.out.join("")).toBe(feedbackUsage("sovereign-repo-guardrails") + STAR_LINKS_HELP + "\n");
    for (const flag of [false, undefined]) {
      const off = feedbackHarness(flag);
      await runFeedback(["--help"], off.io, off.runtime);
      expect(off.out.join("")).toBe(feedbackUsage("sovereign-repo-guardrails"));
    }
  });

  it("adds one star line after a feedback draft only when allowed", async () => {
    const args = ["--bug", "--title", "T", "--message", "M", "--no-open"];
    const on = feedbackHarness(true);
    expect(await runFeedback(args, on.io, on.runtime)).toBe(0);
    expect(on.out.join("").endsWith(STAR_LINKS_FEEDBACK)).toBe(true);

    const off = feedbackHarness(undefined);
    await runFeedback(args, off.io, off.runtime);
    expect(off.out.join("")).not.toContain("a star helps others find it");
    expect(off.out.join("") + STAR_LINKS_FEEDBACK).toBe(on.out.join(""));
  });

  it("adds nothing to feedback usage errors", async () => {
    const h = feedbackHarness(true);
    expect(await runFeedback(["--bogus"], h.io, h.runtime)).toBe(2);
    expect(h.err.join("")).not.toContain("Star it on GitHub");
    const missing = feedbackHarness(true);
    expect(await runFeedback([], missing.io, missing.runtime)).toBe(2);
    expect(missing.out.join("") + missing.err.join("")).not.toContain("Star it on GitHub");
  });
});

describe("feedbackMain decides from the process streams", () => {
  class Sink {
    text = "";
    isTTY: boolean;
    constructor(isTTY: boolean) {
      this.isTTY = isTTY;
    }
    write(chunk: string): boolean {
      this.text += chunk;
      return true;
    }
  }

  async function main(argv: string[], ttys: { stdin: boolean; stdout: boolean }, env: Record<string, string> = {}): Promise<string> {
    const { PassThrough } = await import("node:stream");
    const stdin = Object.assign(new PassThrough(), { isTTY: ttys.stdin });
    stdin.end();
    const out = new Sink(ttys.stdout);
    const err = new Sink(false);
    const saved = CI_NAMES.map((n) => [n, process.env[n]] as const);
    for (const n of CI_NAMES) Reflect.deleteProperty(process.env, n);
    Object.assign(process.env, env);
    try {
      const proc = { stdin, stdout: out, stderr: err, platform: "linux", spawn: () => { throw new Error("no spawn"); } } as unknown as FeedbackProcess;
      await feedbackMain(argv, { pkg: { name: "sovereign-repo-guardrails", version: "0.3.0" }, command: "npx sovereign-repo-guardrails" }, proc);
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) Reflect.deleteProperty(process.env, n);
        else process.env[n] = v;
      }
    }
    return out.text + err.text;
  }

  it("adds the links for a person at a terminal", async () => {
    expect(await main(["--help"], { stdin: true, stdout: true })).toContain("Star it on GitHub: " + REPOSITORY_URL);
    expect(await main(["--bug", "--title", "T", "--message", "M", "--no-open"], { stdin: true, stdout: true })).toContain("a star helps others find it");
  });

  it.each([
    ["stdout piped", { stdin: true, stdout: false }, {}],
    ["stdin piped", { stdin: false, stdout: true }, {}],
    ["CI", { stdin: true, stdout: true }, { CI: "true" }],
    ["--json", { stdin: true, stdout: true }, {}],
  ])("stays silent with %s", async (label, ttys, env) => {
    const argv = label === "--json" ? ["--help", "--json"] : ["--help"];
    const text = await main(argv, ttys, env);
    expect(text).not.toContain("Star it on GitHub");
  });
});

const dist = path.join(__dirname, "..", "dist");
const bin = path.join(dist, "bin.js");

function cleanEnv(env: Record<string, string> = {}): Record<string, string | undefined> {
  const clean: Record<string, string | undefined> = { ...process.env };
  for (const name of CI_NAMES) Reflect.deleteProperty(clean, name);
  return { ...clean, ...env };
}

describe("built CLI process output", () => {
  function runCli(args: string[], env: Record<string, string> = {}): { stdout: string; stderr: string; status: number | null } {
    const result = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env: cleanEnv(env), input: "" });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  // spawnSync pipes stdout and stdin, so these are the non-TTY cases.
  it.each([
    [["help"]],
    [["--help"]],
    [["-h"]],
    [["secrets", "--help"]],
    [["feedback", "--help"]],
    [["feedback", "--bug", "--title", "T", "--message", "M", "--no-open"]],
    [["secrets", "--all"]],
    [["secrets", "--all", "--json"]],
    [["secrets", "--all", "--format", "sarif"]],
    [["check-update", "--help"]],
    [[]],
    [["bogus"]],
  ])("piped %j prints no Star/Feedback links", (args) => {
    const r = runCli(args);
    expect(r.stdout + r.stderr).not.toContain("Star it on GitHub");
    expect(r.stdout + r.stderr).not.toContain("a star helps others find it");
  });

  it("piped help is byte-identical to USAGE", () => {
    expect(runCli(["help"]).stdout).toBe(USAGE);
    expect(runCli(["--help"])).toMatchObject({ stdout: USAGE, status: 0 });
  });

  it("importing the library prints nothing", () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", "await import(" + JSON.stringify(pathToFileURL(path.join(dist, "index.js")).href) + ")"], {
      encoding: "utf8",
      env: cleanEnv(),
    });
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe("");
  });
});

describe.skipIf(process.platform === "win32")("built CLI in a pseudo-terminal (Linux and macOS)", () => {
  /**
   * Run the built CLI with a pseudo-terminal on its stdin and stdout.
   * util-linux script (Linux) takes the command with -c; BSD script (macOS)
   * takes it as trailing arguments. Output goes to a file rather than through a
   * pipe, so script sees a terminal on its own stdout too.
   */
  function tty(args: string[], env: Record<string, string> = {}): string {
    const dir = mkdtempSync(path.join(tmpdir(), "cli-tty-"));
    const typescript = path.join(dir, "typescript.txt");
    try {
      const quote = (s: string): string => "'" + s.replace(/'/g, "'\\''") + "'";
      const command = [process.execPath, bin, ...args].map(quote).join(" ");
      const scriptArgs = process.platform === "darwin" ? ["-q", typescript, "/bin/sh", "-c", command] : ["-qec", command, typescript];
      const result = spawnSync("script", scriptArgs, { encoding: "utf8", env: cleanEnv(env), stdio: ["ignore", "pipe", "pipe"] });
      expect(result.error, "the script utility is needed for the pseudo-terminal test").toBeUndefined();
      return readFileSync(typescript, "utf8").replace(/\r/g, "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it.each([["help"], ["--help"], ["-h"]])("shows the links for %j for a person at a terminal", (flag) => {
    expect(tty([flag])).toContain("Star it on GitHub: " + REPOSITORY_URL);
  });

  it("shows the links in feedback --help", () => {
    expect(tty(["feedback", "--help"])).toContain("Send feedback:");
  });

  it("shows the star line after an interactive feedback draft", () => {
    expect(tty(["feedback", "--bug", "--title", "T", "--message", "M", "--no-open"])).toContain("a star helps others find it: " + REPOSITORY_URL);
  });

  it("stays silent in a terminal when CI is set or machine output is requested", () => {
    for (const name of CI_NAMES) {
      const plain = tty(["help"], { [name]: "true" });
      expect(plain).toContain("Usage: sovereign-repo-guardrails <command>");
      expect(plain).not.toContain("Star it on GitHub");
    }
    expect(tty(["feedback", "--help"], { GITHUB_ACTIONS: "true" })).not.toContain("Star it on GitHub");
    expect(tty(["help", "--json"])).not.toContain("Star it on GitHub");
  });

  it("never shows links after a check, even in a terminal", () => {
    expect(tty(["secrets", "--all"])).not.toContain("Star it on GitHub");
    expect(tty([])).not.toContain("Star it on GitHub");
  });
});
