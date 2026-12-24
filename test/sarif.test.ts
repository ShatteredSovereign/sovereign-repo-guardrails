import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ajvDraft04 from "ajv-draft-04";

// ajv-draft-04 is CommonJS; under NodeNext its default export is typed as the module itself.
const Ajv = ajvDraft04 as unknown as new (options: { strict: boolean; validateFormats: boolean; allErrors: boolean }) => AjvLike;
interface AjvLike {
  compile(schema: object): ValidateFunction;
}
interface ValidateFunction {
  (data: unknown): boolean;
  errors?: unknown[] | null;
}
import { describe, expect, it } from "vitest";
import { ExitCode, run } from "../src/index.js";
import { cleanText, ratchetToSarif, relativeUri, secretsToSarif } from "../src/sarif.js";
import type { SarifLog } from "../src/sarif.js";
import type { ScanResult, SecretFinding } from "../src/secrets/scan.js";
import { capture, makeProject, trackAll } from "./helpers/project.js";
import { fakePrivateKeyBlock, fakeSecrets } from "./helpers/secrets.js";

const schema: unknown = JSON.parse(readFileSync(new URL("./fixtures/sarif-schema-2.1.0.json", import.meta.url), "utf8"));
const validate = new Ajv({ strict: false, validateFormats: false, allErrors: true }).compile(schema as object);

interface Result {
  ruleId: string;
  ruleIndex: number;
  level: string;
  message: { text: string };
  locations: { physicalLocation?: { artifactLocation: { uri: string; uriBaseId: string }; region?: { startLine: number } }; logicalLocations?: { name: string }[] }[];
  partialFingerprints: Record<string, string>;
}
interface Run {
  tool: { driver: { name: string; version: string; rules: { id: string }[] } };
  invocations: { arguments: string[]; properties: Record<string, unknown> }[];
  results: Result[];
}

function cli(argv: string[]): { code: number; out: string; err: string } {
  const captured = capture();
  const code = run(argv, captured.io);
  return { code, out: captured.out.join(""), err: captured.err.join("") };
}

function expectValid(log: unknown, label: string): void {
  const ok = validate(JSON.parse(JSON.stringify(log)));
  expect(ok, label + ": " + JSON.stringify(validate.errors?.slice(0, 3))).toBe(true);
}

const runOf = (log: SarifLog): Run => (log.runs as Run[])[0] as Run;

const skipped = { symlink: 0, "not-a-file": 0, "too-large": 0, binary: 0, unreadable: 0 };
const scan = (findings: SecretFinding[]): ScanResult => ({ findings, filesScanned: findings.length, filesSkipped: 0, skippedByReason: { ...skipped } });
const root = path.resolve("/repo");

describe("SARIF schema", () => {
  it("rejects logs that are not SARIF 2.1.0, so the check is not vacuous", () => {
    expect(validate({ version: "9.9", runs: [] })).toBe(false);
    expect(validate({ version: "2.1.0", runs: [{ tool: {} }] })).toBe(false);
  });

  it("accepts empty, secret and ratchet logs, including hostile paths", () => {
    const emptyLog = secretsToSarif(scan([]), { root });
    expect(validate(emptyLog)).toBe(true);
    expectValid(emptyLog, "empty");
    const findings: SecretFinding[] = [
      { file: "src/a.ts", line: 3, kind: "provider-key" },
      { file: "a b/c#d?.env", line: 1, kind: "env-assignment" },
      { file: "../outside.ts", line: 1, kind: "bearer-token" },
      { file: "src/\u001b[31mred\u202Etxt.ts", line: 2, kind: "private-key" },
    ];
    expectValid(secretsToSarif(scan(findings), { root, args: ["secrets", "--all"] }), "secrets");
    const totals = { emptyCatch: 2, requireInFunction: 0, longFunction: 1, dangerousCall: 0 };
    expectValid(ratchetToSarif({ totals, regressions: [{ rule: "emptyCatch", baseline: 1, current: 2 }], improvements: [{ rule: "longFunction", baseline: 3, current: 1 }], baselineFile: ".guardrails-baseline.json" }, { root }), "ratchet");
    expectValid(ratchetToSarif({ totals, regressions: [], improvements: [], baselineFile: "/elsewhere/base.json" }, { root }), "ratchet outside");
  });
});

describe("secrets --format sarif", () => {
  const dirty = (): string => {
    const dir = makeProject({
      "src/a.ts": "const a = 1;\nconst k = \"" + fakeSecrets.githubToken() + "\";\n",
      ".env": "API_SECRET=" + fakeSecrets.aws() + "\n",
      "key.pem": fakePrivateKeyBlock() + "\n",
      "ok.ts": "export {};\n",
    });
    trackAll(dir);
    return dir;
  };

  it("prints a valid SARIF log, keeps the exit code and names file, line and kind", () => {
    const dir = dirty();
    const result = cli(["secrets", "--root", dir, "--format", "sarif"]);
    expect(result.code).toBe(ExitCode.Findings);
    expect(result.err).toBe("");
    const log = JSON.parse(result.out) as SarifLog;
    expectValid(log, "cli secrets");
    const first = runOf(log);
    expect(log.version).toBe("2.1.0");
    expect(first.tool.driver.name).toBe("sovereign-repo-guardrails");
    expect(first.tool.driver.rules.map((r) => r.id)).toEqual(["secrets/provider-key", "secrets/env-assignment", "secrets/private-key"]);
    const placed = first.results.map((r) => [r.ruleId, r.locations[0]?.physicalLocation?.artifactLocation.uri, r.locations[0]?.physicalLocation?.region?.startLine]);
    expect(placed).toEqual([
      ["secrets/provider-key", ".env", 1],
      ["secrets/env-assignment", ".env", 1],
      ["secrets/private-key", "key.pem", 1],
      ["secrets/provider-key", "src/a.ts", 2],
    ]);
    expect(first.results.every((r) => r.level === "error")).toBe(true);
    expect(first.invocations[0]?.arguments).toEqual(["secrets"]);
  });

  it("never contains the matched secret text, for any kind", () => {
    const dir = dirty();
    const out = cli(["secrets", "--root", dir, "--format", "sarif"]).out;
    for (const secret of [fakeSecrets.githubToken(), fakeSecrets.aws()]) expect(out).not.toContain(secret);
    // A distinctive run of the private-key body.
    expect(out).not.toContain("a1B2/+Zz".repeat(4));
    expect(out).not.toContain("API_SECRET=");
  });

  it("writes an empty, valid log and exits 0 for a clean repository", () => {
    const dir = makeProject({ "a.ts": "export {};\n" });
    const result = cli(["secrets", "--root", dir, "--format=sarif"]);
    expect(result.code).toBe(ExitCode.Ok);
    const log = JSON.parse(result.out) as SarifLog;
    expectValid(log, "clean");
    expect(runOf(log).results).toEqual([]);
    expect(runOf(log).tool.driver.rules).toEqual([]);
  });

  it("records --all and --staged in the invocation", () => {
    const dir = dirty();
    const all = JSON.parse(cli(["secrets", "--root", dir, "--all", "--format", "sarif"]).out) as SarifLog;
    expect(runOf(all).invocations[0]?.arguments).toEqual(["secrets", "--all"]);
    const staged = JSON.parse(cli(["secrets", "--root", dir, "--staged", "--format", "sarif"]).out) as SarifLog;
    expect(runOf(staged).invocations[0]?.arguments).toEqual(["secrets", "--staged"]);
  });

  it("gives identical findings distinct fingerprints and the same finding the same one across runs", () => {
    const log = secretsToSarif(scan([{ file: "a.ts", line: 1, kind: "provider-key" }, { file: "a.ts", line: 1, kind: "provider-key" }]), { root });
    const [a, b] = runOf(log).results.map((r) => r.partialFingerprints["sovereignRepoGuardrails/v1"]);
    expect(a).not.toBe(b);
    expect(a?.endsWith(":1")).toBe(true);
    expect(b?.endsWith(":2")).toBe(true);
    const again = secretsToSarif(scan([{ file: "a.ts", line: 1, kind: "provider-key" }]), { root });
    expect(runOf(again).results[0]?.partialFingerprints["sovereignRepoGuardrails/v1"]).toBe(a);
  });
});

describe("--format selection", () => {
  it("--format json is the same as --json, and --json with --format json is accepted", () => {
    const dir = makeProject({ "src/a.ts": "export {};\n" });
    const json = cli(["secrets", "--root", dir, "--json"]).out;
    expect(cli(["secrets", "--root", dir, "--format", "json"]).out).toBe(json);
    expect(cli(["secrets", "--root", dir, "--json", "--format", "json"]).out).toBe(json);
  });

  it("--format text is the default output", () => {
    const dir = makeProject({ "src/a.ts": "export {};\n" });
    expect(cli(["secrets", "--root", dir, "--format", "text"]).out).toBe(cli(["secrets", "--root", dir]).out);
  });

  it("rejects an unknown format, a conflicting --json, and sarif on commands that do not support it", () => {
    const dir = makeProject({ "src/a.ts": "export {};\n" });
    expect(cli(["secrets", "--root", dir, "--format", "xml"])).toEqual({ code: ExitCode.Failure, out: "", err: "--format must be one of: text, json, sarif (got xml).\n" });
    expect(cli(["secrets", "--root", dir, "--json", "--format", "sarif"]).err).toBe("--json cannot be combined with --format sarif; use one of them.\n");
    expect(cli(["secrets", "--root", dir, "--json", "--format", "text"]).code).toBe(ExitCode.Failure);
    for (const command of ["dead-exports", "audit"]) {
      const result = cli([command, "--root", dir, "--format", "sarif"]);
      expect(result.code).toBe(ExitCode.Failure);
      expect(result.err).toBe("--format sarif is supported by secrets and ratchet only, not " + command + ".\n");
    }
  });

  it("checks the format before touching the root", () => {
    expect(cli(["secrets", "--root", "/no/such/dir", "--format", "xml"]).err).toContain("--format must be one of");
  });

  it("lists --format in the usage text", () => {
    expect(cli(["help"]).out).toContain("--format <f>");
  });
});

describe("ratchet --format sarif", () => {
  const smelly = "try { f(); } catch {}\n";

  function regressed(): string {
    const dir = makeProject({ "src/a.ts": smelly });
    cli(["ratchet", "--root", dir, "--update"]);
    return dir;
  }

  it("writes an empty valid log when nothing regressed", () => {
    const dir = regressed();
    const result = cli(["ratchet", "--root", dir, "--format", "sarif"]);
    expect(result.code).toBe(ExitCode.Ok);
    const log = JSON.parse(result.out) as SarifLog;
    expectValid(log, "ratchet clean");
    expect(runOf(log).results).toEqual([]);
  });

  it("reports each regression as a warning on the baseline file and exits 1", () => {
    const dir = regressed();
    writeFileSync(path.join(dir, "src/b.ts"), smelly + "function f() {\n  require(\"x\");\n}\n");
    const result = cli(["ratchet", "--root", dir, "--format", "sarif"]);
    expect(result.code).toBe(ExitCode.Findings);
    const log = JSON.parse(result.out) as SarifLog;
    expectValid(log, "ratchet regression");
    const results = runOf(log).results;
    expect(results.map((r) => r.ruleId)).toEqual(["ratchet/emptyCatch", "ratchet/requireInFunction"]);
    expect(results[0]?.level).toBe("warning");
    expect(results[0]?.message.text).toBe("emptyCatch rose from 1 to 2 (baseline .guardrails-baseline.json).");
    expect(results[0]?.locations[0]?.physicalLocation?.artifactLocation.uri).toBe(".guardrails-baseline.json");
    expect(results[0]?.locations[0]?.physicalLocation?.region).toBeUndefined();
  });

  it("names a custom baseline relative to the root", () => {
    const dir = regressed();
    const result = cli(["ratchet", "--root", dir, "--baseline", path.join(dir, ".guardrails-baseline.json"), "--format", "sarif"]);
    const log = JSON.parse(result.out) as SarifLog;
    expect(runOf(log).invocations[0]?.arguments).toEqual(["ratchet"]);
    expect(result.code).toBe(ExitCode.Ok);
  });

  it("sends the baseline-written note to stderr so stdout stays valid SARIF", () => {
    const dir = makeProject({ "src/a.ts": smelly });
    const result = cli(["ratchet", "--root", dir, "--update", "--format", "sarif"]);
    expect(result.code).toBe(ExitCode.Ok);
    expectValid(JSON.parse(result.out), "update");
    expect(result.err).toContain("Baseline written");
    // Text and JSON keep the note on stdout.
    const other = makeProject({ "src/a.ts": smelly });
    expect(cli(["ratchet", "--root", other, "--update"]).out).toContain("Baseline written");
  });

  it("still fails with exit 2 and no output when there is no baseline", () => {
    const dir = makeProject({ "src/a.ts": smelly });
    const result = cli(["ratchet", "--root", dir, "--format", "sarif"]);
    expect(result.code).toBe(ExitCode.Failure);
    expect(result.out).toBe("");
  });

  it("reports improvements in the invocation properties", () => {
    const log = ratchetToSarif({
      totals: { emptyCatch: 1, requireInFunction: 0, longFunction: 0, dangerousCall: 0 },
      regressions: [],
      improvements: [{ rule: "emptyCatch", baseline: 2, current: 1 }],
      baselineFile: ".guardrails-baseline.json",
    }, { root });
    expect(runOf(log).invocations[0]?.properties["improvements"]).toEqual([{ rule: "emptyCatch", baseline: 2, current: 1 }]);
  });

  it("uses a logical location when the baseline is outside the root", () => {
    const log = ratchetToSarif({
      totals: { emptyCatch: 1, requireInFunction: 0, longFunction: 0, dangerousCall: 0 },
      regressions: [{ rule: "emptyCatch", baseline: 0, current: 1 }],
      improvements: [],
      baselineFile: "../shared/base.json",
    }, { root });
    expect(runOf(log).results[0]?.locations[0]?.logicalLocations).toEqual([{ name: "../shared/base.json" }]);
  });
});

describe("red team: hostile paths and text", () => {
  const one = (file: string): SarifLog => secretsToSarif(scan([{ file, line: 1, kind: "provider-key" }]), { root });
  const location = (file: string): Result["locations"][0] | undefined => runOf(one(file)).results[0]?.locations[0];

  it.each([
    ["../secret.txt"],
    ["src/../../etc/passwd"],
    [".."],
    ["/etc/passwd"],
    [""],
    ["a\0b"],
    ["../../../../root/.ssh/id_rsa"],
  ])("never emits a URI that leaves the root: %j", (file) => {
    const loc = location(file);
    expect(loc?.physicalLocation).toBeUndefined();
    expect(loc?.logicalLocations).toHaveLength(1);
    expectValid(one(file), file);
  });

  it("treats Windows drive and UNC paths as outside a POSIX root", () => {
    expect(relativeUri("C:\\Windows\\x.ts", "/repo", path.posix)).toBeUndefined();
    expect(relativeUri("\\\\server\\share\\x.ts", "/repo", path.posix)).toBeUndefined();
    expect(relativeUri("C:\\repo\\src\\a.ts", "C:\\repo", path.win32)).toBe("src/a.ts");
    expect(relativeUri("D:\\repo\\a.ts", "C:\\repo", path.win32)).toBeUndefined();
    expect(relativeUri("src\\a.ts", "C:\\repo", path.win32)).toBe("src/a.ts");
  });

  it("normalises . segments and percent-encodes reserved and non-ASCII characters", () => {
    expect(relativeUri("./src//a.ts", root)).toBe("src/a.ts");
    expect(relativeUri("a b/c#d?e%f.ts", root)).toBe("a%20b/c%23d%3Fe%25f.ts");
    expect(relativeUri("it's (x)*.ts", root)).toBe("it%27s%20%28x%29%2A.ts");
    expect(relativeUri("ünï/日本.ts", root)).toBe("%C3%BCn%C3%AF/%E6%97%A5%E6%9C%AC.ts");
    expect(relativeUri(path.join(root, "src", "x.ts"), root)).toBe("src/x.ts");
    expect(relativeUri(root, root)).toBeUndefined();
  });

  it("replaces lone surrogates instead of throwing", () => {
    const file = "bad\uD800name\uDC00.ts";
    expect(() => one(file)).not.toThrow();
    const text = JSON.stringify(one(file));
    expect(text).not.toMatch(/\\ud800|\\udc00/i);
    expect(relativeUri(file, root)).toContain("%EF%BF%BD");
    expectValid(one(file), "surrogates");
  });

  it("shows control, ANSI, bidi and invisible characters as markers in messages and logical names", () => {
    const file = "../\u001b[31mred\u202Eevil\u200B\u{E0041}.ts";
    const result = runOf(one(file)).results[0];
    const text = JSON.stringify(one(file));
    expect(result?.message.text).toContain("<U+001B>");
    expect(result?.message.text).toContain("<U+202E>");
    expect(result?.message.text).toContain("<U+200B>");
    expect(result?.message.text).toContain("<U+E0041>");
    // eslint-disable-next-line no-control-regex -- asserting the raw characters are gone.
    expect(text).not.toMatch(/[\u001b\u202e\u200b]/);
    expect(text).not.toContain("\u{E0041}");
  });

  it("percent-encodes hidden characters inside a URI rather than showing them", () => {
    expect(relativeUri("src/\u202Etxt.ts", root)).toBe("src/%E2%80%AEtxt.ts");
    expect(relativeUri("src/\u001b.ts", root)).toBe("src/%1B.ts");
  });

  it("escapes brackets and backslashes so a file name cannot forge a SARIF message link", () => {
    const result = runOf(one("src/[click](1)\\x.ts")).results[0];
    expect(result?.message.text).toContain("src/\\[click\\](1)\\\\x.ts");
  });

  it("cuts very long paths in messages", () => {
    const long = "d/".repeat(2000) + "a.ts";
    const message = runOf(one(long)).results[0]?.message.text ?? "";
    expect(message.length).toBeLessThan(400);
    expect(message).toContain("...");
    expect(cleanText("abc", 10)).toBe("abc");
  });

  it("cleans hostile command arguments recorded in the invocation", () => {
    const log = secretsToSarif(scan([]), { root, args: ["secrets", "--root", "\u001b[2J"] });
    expect(runOf(log).invocations[0]?.arguments[2]).toBe("<U+001B>[2J");
  });

  it("handles a huge finding list in linear time", () => {
    const findings: SecretFinding[] = Array.from({ length: 50000 }, (_, i) => ({ file: "src/f" + String(i % 500) + ".ts", line: (i % 900) + 1, kind: "provider-key" }));
    const start = performance.now();
    const text = JSON.stringify(secretsToSarif(scan(findings), { root }));
    const elapsed = performance.now() - start;
    expect((JSON.parse(text) as SarifLog).runs).toHaveLength(1);
    expect(elapsed).toBeLessThan(5000);
  });
});

describe("red team: the secret never reaches SARIF through the CLI", () => {
  it("keeps synthetic tokens out of every SARIF field, even when the file name or a waiver is hostile", () => {
    const token = fakeSecrets.githubToken();
    const stripe = fakeSecrets.stripeLive();
    const dir = makeProject({
      "src/leak.ts": "const t = \"" + token + "\";\n",
      "src/[x](1) \u202Ename.ts": "const s = \"" + stripe + "\";\n",
      ".env": "DB_PASSWORD=" + fakeSecrets.npmToken() + "\nexport TOKEN=\"" + token + "\"\n",
    });
    trackAll(dir);
    for (const args of [[], ["--all"]]) {
      const out = cli(["secrets", "--root", dir, ...args, "--format", "sarif"]).out;
      expect(JSON.parse(out)).toBeTruthy();
      for (const secret of [token, stripe, fakeSecrets.npmToken()]) {
        expect(out).not.toContain(secret);
        expect(out).not.toContain(secret.slice(8));
      }
    }
  });
});

describe("relativeUri edge cases", () => {
  it("has no URI for a path made only of . segments", () => {
    expect(relativeUri(".", root)).toBeUndefined();
    expect(relativeUri(".//.", root)).toBeUndefined();
  });
});

describe("--sarif-root", () => {
  const uriOf = (out: string): string | undefined => (JSON.parse(out) as { runs: Run[] }).runs[0]?.results[0]?.locations[0]?.physicalLocation?.artifactLocation.uri;

  it("makes locations relative to the repository root when --root is a sub-folder", () => {
    const dir = makeProject({ "packages/app/src/leak.ts": "const k = \"" + fakeSecrets.githubToken() + "\";\n" });
    const sub = path.join(dir, "packages", "app");
    const plain = cli(["secrets", "--root", sub, "--all", "--format", "sarif"]);
    expect(uriOf(plain.out)).toBe("src/leak.ts");
    const based = cli(["secrets", "--root", sub, "--all", "--format", "sarif", "--sarif-root", dir]);
    expect(based.code).toBe(ExitCode.Findings);
    expect(uriOf(based.out)).toBe("packages/app/src/leak.ts");
    expectValid(JSON.parse(based.out), "based");
  });

  it("accepts a --sarif-root equal to --root", () => {
    const dir = makeProject({ "src/leak.ts": "const k = \"" + fakeSecrets.githubToken() + "\";\n" });
    expect(uriOf(cli(["secrets", "--root", dir, "--all", "--format", "sarif", "--sarif-root", dir]).out)).toBe("src/leak.ts");
  });

  it("uses a logical location when --root is outside --sarif-root, never a ../ path", () => {
    const dir = makeProject({ "src/leak.ts": "const k = \"" + fakeSecrets.githubToken() + "\";\n" });
    const other = makeProject({ "x.ts": "export {};\n" });
    const out = cli(["secrets", "--root", dir, "--all", "--format", "sarif", "--sarif-root", other]).out;
    const result = (JSON.parse(out) as { runs: Run[] }).runs[0]?.results[0];
    expect(result?.locations[0]?.physicalLocation).toBeUndefined();
    expect(result?.locations[0]?.logicalLocations).toHaveLength(1);
    expect(out).not.toContain(fakeSecrets.githubToken());
  });

  it("prefixes ratchet locations too", () => {
    const dir = makeProject({ "packages/app/src/a.ts": "try { f(); } catch {}\n" });
    const sub = path.join(dir, "packages", "app");
    cli(["ratchet", "--root", sub, "--update"]);
    writeFileSync(path.join(sub, "src/b.ts"), "try { f(); } catch {}\n");
    const out = cli(["ratchet", "--root", sub, "--format", "sarif", "--sarif-root", dir]).out;
    expect(uriOf(out)).toBe("packages/app/.guardrails-baseline.json");
  });

  it("rejects --sarif-root without --format sarif", () => {
    const dir = makeProject({ "a.ts": "export {};\n" });
    expect(cli(["secrets", "--root", dir, "--sarif-root", dir])).toEqual({ code: ExitCode.Failure, out: "", err: "--sarif-root only applies with --format sarif.\n" });
  });
});
