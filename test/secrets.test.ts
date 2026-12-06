import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOW_MARKER, scanSecrets, scanText } from "../src/index.js";
import { isEnvFile, isPlaceholder } from "../src/secrets/patterns.js";
import { fakeSecrets } from "./helpers/secrets.js";
import { makeProject, trackAll } from "./helpers/project.js";

describe("scanText: provider keys and tokens", () => {
  const cases: [string, () => string, string][] = [
    ["Anthropic key", fakeSecrets.anthropic, "provider-key"],
    ["OpenAI project key", fakeSecrets.openaiProject, "provider-key"],
    ["OpenAI legacy key", fakeSecrets.openaiLegacy, "provider-key"],
    ["xAI key", fakeSecrets.xai, "provider-key"],
    ["GitHub token", fakeSecrets.githubToken, "provider-key"],
    ["GitHub fine-grained token", fakeSecrets.githubFineGrained, "provider-key"],
    ["Google key", fakeSecrets.google, "provider-key"],
    ["AWS access key id", fakeSecrets.aws, "provider-key"],
    ["Slack token", fakeSecrets.slack, "provider-key"],
    ["bearer token", fakeSecrets.bearer, "bearer-token"],
    ["private key header", fakeSecrets.privateKeyHeader, "private-key"],
    ["GitHub OAuth token", fakeSecrets.githubOauth, "provider-key"],
    ["GitHub server token", fakeSecrets.githubServer, "provider-key"],
    ["GitHub refresh token", fakeSecrets.githubRefresh, "provider-key"],
    ["GitLab token", fakeSecrets.gitlab, "provider-key"],
    ["OpenAI service-account key", fakeSecrets.openaiServiceAccount, "provider-key"],
    ["Stripe live key", fakeSecrets.stripeLive, "provider-key"],
    ["Stripe restricted key", fakeSecrets.stripeRestricted, "provider-key"],
    ["npm token", fakeSecrets.npmToken, "provider-key"],
    ["Hugging Face token", fakeSecrets.huggingFace, "provider-key"],
    ["SendGrid key", fakeSecrets.sendgrid, "provider-key"],
    ["PyPI token", fakeSecrets.pypi, "provider-key"],
    ["DigitalOcean token", fakeSecrets.digitalOcean, "provider-key"],
    ["Slack webhook", fakeSecrets.slackWebhook, "provider-key"],
    ["AWS secret access key assignment", fakeSecrets.awsSecretAssignment, "provider-key"],
    ["PGP private key block", fakeSecrets.pgpHeader, "private-key"],
  ];

  it.each(cases)("flags a %s", (_label, build, kind) => {
    expect(scanText("src/a.ts", `const value = "${build()}";`)).toEqual([{ file: "src/a.ts", line: 1, kind }]);
  });

  it("never includes the matched text in a finding", () => {
    const secret = fakeSecrets.anthropic();
    const findings = scanText("a.txt", `token=${secret}`);
    expect(findings).toHaveLength(1);
    expect(JSON.stringify(findings)).not.toContain(secret);
  });

  it("reports the right line number, including after CRLF line endings", () => {
    const text = `one\r\ntwo\r\n${fakeSecrets.xai()}\r\n`;
    expect(scanText("a.txt", text).map((finding) => finding.line)).toEqual([3]);
  });

  it("reports two different kinds on one line, once each", () => {
    const line = `${fakeSecrets.bearer()} ${fakeSecrets.githubToken()} ${fakeSecrets.githubToken()}`;
    expect(scanText("a.txt", line).map((finding) => finding.kind).sort()).toEqual(["bearer-token", "provider-key"]);
  });

  it("does not flag text that only resembles a key prefix", () => {
    const text = ["sk-short", "the task-list-item-with-a-very-long-name-xxxxxxxxxxxxxxxxxxxxxxxx", "Bearer token"].join("\n");
    expect(scanText("a.txt", text)).toEqual([]);
  });

  it.each([
    ["lower case", "bearer"],
    ["upper case", "BEARER"],
    ["mixed case", "BeArEr"],
  ])("flags a bearer token whatever the scheme's letter case (%s)", (_label, scheme) => {
    expect(scanText("a.sh", `curl -H "Authorization: ${scheme} ${"a1B2".repeat(8)}"`)).toEqual([
      { file: "a.sh", line: 1, kind: "bearer-token" },
    ]);
  });

  it("does not read the end of a longer word as the bearer scheme", () => {
    expect(scanText("a.txt", `cupbearer ${"a1B2".repeat(8)}`)).toEqual([]);
  });

  it("skips lines that carry the allow marker", () => {
    expect(scanText("a.txt", `${fakeSecrets.githubToken()} // ${ALLOW_MARKER}`)).toEqual([]);
  });
});

describe("scanText: what is not a key", () => {
  it.each([
    ["a Stripe test key", `sk_test_${"a1B2".repeat(8)}`],
    ["a too-short npm token", `npm_${"a1B2".repeat(8)}`],
    ["a word that merely ends like a prefix", `task_live_${"a1B2".repeat(8)}`],
    ["an AWS secret name with a short value", "aws_secret_access_key = abc123"],
    ["an AWS secret name with no value", "aws_secret_access_key ="],
    ["a 41-character value after the AWS secret name", `aws_secret_access_key = ${"a1B2".repeat(11)}`],
  ])("does not flag %s", (_label, text) => {
    expect(scanText("a.ts", text)).toEqual([]);
  });
});

describe("scanText: invisible and look-alike characters", () => {
  const key = fakeSecrets.anthropic();
  const half = Math.floor(key.length / 2);
  const hidden = (character: string): string => `${key.slice(0, half)}${character}${key.slice(half)}`;

  it.each([
    ["a zero-width space", "\u200B"],
    ["a zero-width joiner", "\u200D"],
    ["a soft hyphen", "\u00AD"],
    ["a right-to-left override", "\u202E"],
    ["a Unicode tag character", "\u{E0041}"],
    ["a byte-order mark", "\uFEFF"],
  ])("still finds a key with %s inside it", (_label, character) => {
    expect(scanText("a.ts", `const k = "${hidden(character)}";`)).toHaveLength(1);
  });

  it("finds a key written with full-width letters", () => {
    const fullWidth = Array.from(key).map((c) => (/[a-z]/.test(c) ? String.fromCodePoint(c.codePointAt(0) as number + 0xfee0) : c)).join("");
    expect(scanText("a.ts", fullWidth)).toHaveLength(1);
  });

  it("finds a key that follows a character which folds to a digit", () => {
    expect(scanText("a.ts", `²${key}`)).toHaveLength(1);
  });

  it("does not report a line twice for the raw and the folded form", () => {
    expect(scanText("a.ts", `${key} \u200B${key}`)).toHaveLength(1);
  });
});

describe("scanText: known evasions (documented in the README; this test fails if one starts being caught, so the README is updated)", () => {
  const key = fakeSecrets.anthropic();
  it.each([
    ["a Cyrillic look-alike for a letter of the prefix", `\u0455k-ant-${key.slice(7)}`],
    ["base64", Buffer.from(key).toString("base64")],
    ["hex", Buffer.from(key).toString("hex")],
    ["a string split by concatenation", `"${key.slice(0, 10)}" + "${key.slice(10)}"`],
    ["a key split over two lines", `${key.slice(0, 10)}\n${key.slice(10)}`],
    ["a key with a space in it", `${key.slice(0, 10)} ${key.slice(10)}`],
    ["URL encoding of a character in the prefix", `sk%2Dant-${key.slice(7)}`],
    ["a JSON or JavaScript escape for a character in the prefix", `sk\\u002dant-${key.slice(7)}`],
  ])("misses %s", (_label, text) => {
    expect(scanText("a.ts", text)).toEqual([]);
  });

  it("misses a secret on a line marked guardrails:allow, whoever put the marker there", () => {
    expect(scanText("a.ts", `${key} // ${ALLOW_MARKER}`)).toEqual([]);
  });
});

describe("scanText: pattern cost stays linear", () => {
  const big = 1_000_000;
  it.each([
    ["a prefix followed by a million key characters", `sk_live_${"a".repeat(big)}`],
    ["a million repeated near-prefixes", "sk-".repeat(big / 3)],
    ["the AWS name followed by a million blanks", `aws_secret_access_key${" ".repeat(big)}`],
    ["a SendGrid prefix with an endless first part", `SG.${"a".repeat(big)}`],
    ["a million characters that fold under NFKC", "ｓ".repeat(big)],
    ["a million invisible characters", "\u200B".repeat(big)],
    ["a webhook prefix with endless segments", `hooks.slack.com/services/T${"A".repeat(big)}`],
  ])("scans %s in well under a second", (_label, text) => {
    const started = performance.now();
    scanText("a.ts", text);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("scanText: dotenv files", () => {
  const value = "a1B2c3D4e5F6";

  it.each([
    [`API_KEY=${value}`],
    [`export SESSION_SECRET="${value}"`],
    [`DB_PASSWORD = '${value}'`],
  ])("flags a real-looking assignment: %s", (line) => {
    expect(scanText(".env", line)).toEqual([{ file: ".env", line: 1, kind: "env-assignment" }]);
  });

  it.each([
    ["API_KEY="],
    ["API_KEY="+'""'],
    ["API_KEY=your-api-key-here"],
    ["API_KEY=<paste here>"],
    ["API_KEY=${FROM_ENV}"],
    ["API_KEY=changeme"],
    ["DATABASE_TOKEN_URL=https://example.com/path"],
    ["PORT=3000"],
    ["# TOKEN=abcdefghijklmnop"],
    ["not an assignment"],
  ])("ignores %s", (line) => {
    expect(scanText(".env.local", line)).toEqual([]);
  });

  it("applies assignment rules only to dotenv files", () => {
    expect(scanText("config.ts", `API_KEY=${value}`)).toEqual([]);
  });

  it.each([
    [".env"],
    ["config/.env.production"],
    [".ENV"],
    [".Env.Local"],
    ["C:\\work\\app\\.env"],
    ["config\\.ENV.production"],
    [".env."],
    [".env "],
    [".env. ."],
  ])("recognises %s as a dotenv file (any case, either separator, Windows trailing dots)", (file) => {
    expect(isEnvFile(file)).toBe(true);
  });

  it.each([["environment.ts"], [".envrc"], ["env"], ["src\\.env\\notes.txt"], ["a.env"], [""], ["..."]])(
    "does not take %s for a dotenv file",
    (file) => {
      expect(isEnvFile(file)).toBe(false);
    },
  );

  it("applies the dotenv rules to a differently-cased file name and to a Windows-style path", () => {
    expect(scanText(".ENV", `API_KEY=${value}`)).toEqual([{ file: ".ENV", line: 1, kind: "env-assignment" }]);
    expect(scanText("cfg\\.Env.Local", `API_KEY=${value}`)).toHaveLength(1);
  });

  it("stays linear on a name made only of trailing dots and spaces", () => {
    const start = Date.now();
    expect(isEnvFile(`${". ".repeat(200_000)}x`)).toBe(false);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("recognises placeholders", () => {
    expect(isPlaceholder("API_KEY", "  ")).toBe(true);
    expect(isPlaceholder("API_KEY", "xxxxxxxx")).toBe(true);
    expect(isPlaceholder("API_KEY", "real0value")).toBe(false);
  });
});

describe("scanSecrets", () => {
  const secretLine = (): string => `const key = "${fakeSecrets.anthropic()}";\n`;

  it("scans only git-tracked files by default", () => {
    const root = makeProject({ "tracked.ts": secretLine(), "clean.ts": "export const a = 1;\n" });
    trackAll(root);
    writeFileSync(path.join(root, "untracked.ts"), secretLine());
    const result = scanSecrets(root);
    expect(result.findings).toEqual([{ file: "tracked.ts", line: 1, kind: "provider-key" }]);
    expect(result.filesScanned).toBe(2);
  });

  it("scans untracked files too with `all`", () => {
    const root = makeProject({ "tracked.ts": "export const a = 1;\n" });
    trackAll(root);
    writeFileSync(path.join(root, "untracked.ts"), secretLine());
    expect(scanSecrets(root, { all: true }).findings.map((finding) => finding.file)).toEqual(["untracked.ts"]);
  });

  it("walks the directory when it is not a git repository, ignoring node_modules", () => {
    const root = makeProject({ "src/a.ts": secretLine(), "node_modules/dep/index.js": secretLine() });
    expect(scanSecrets(root).findings.map((finding) => finding.file)).toEqual(["src/a.ts"]);
  });

  it("skips NUL-containing files and oversized files, and counts them; a name says nothing about the contents", () => {
    const root = makeProject({
      "image.png": secretLine(),
      "big.txt": secretLine().repeat(20),
      "ok.txt": "fine\n",
    });
    writeFileSync(path.join(root, "blob.dat"), Buffer.concat([Buffer.from([0]), Buffer.from(secretLine())]));
    writeFileSync(path.join(root, "real.png"), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), Buffer.from(secretLine())]));
    const result = scanSecrets(root, { maxFileBytes: 200 });
    expect(result.findings).toEqual([{ file: "image.png", line: 1, kind: "provider-key" }]);
    expect(result).toMatchObject({ filesScanned: 2, filesSkipped: 3, skippedByReason: { binary: 2, "too-large": 1 } });
  });

  it("counts a tracked file that was deleted from disk as skipped instead of failing", () => {
    const root = makeProject({ "gone.ts": secretLine(), "kept.ts": "x\n" });
    trackAll(root);
    rmSync(path.join(root, "gone.ts"));
    expect(scanSecrets(root)).toMatchObject({ findings: [], filesScanned: 1, filesSkipped: 1, skippedByReason: { unreadable: 1 } });
  });

  it("skips a tracked path that is a directory (a submodule or replaced file)", () => {
    const root = makeProject({ "swap.ts": "x\n" });
    trackAll(root);
    rmSync(path.join(root, "swap.ts"));
    mkdirSync(path.join(root, "swap.ts"));
    expect(scanSecrets(root)).toMatchObject({ findings: [], filesScanned: 0, filesSkipped: 1, skippedByReason: { "not-a-file": 1 } });
  });

  it("scans an empty project", () => {
    expect(scanSecrets(makeProject({}))).toEqual({
      findings: [],
      filesScanned: 0,
      filesSkipped: 0,
      skippedByReason: { symlink: 0, "not-a-file": 0, "too-large": 0, binary: 0, unreadable: 0 },
    });
  });
});
