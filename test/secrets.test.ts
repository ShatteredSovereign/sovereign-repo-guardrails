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
    ["private key block", fakeSecrets.privateKeyBlock, "private-key"],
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
    ["PGP private key block", fakeSecrets.pgpBlock, "private-key"],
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

describe("scanText: stand-ins that are not credentials", () => {
  it.each([
    ["a run of x after a GitHub prefix", "const t = 'ghp_" + "x".repeat(36) + "';"],
    ["a run of X after a GitHub prefix", "GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_" + "X".repeat(30) + "'"],
    ["a Slack token written as words", "bot_token = 'xoxb-test-bot-token'"],
    ["a Slack token that ends in a counter", "token: 'xoxb-test-token-2'"],
    ["a Stripe-shaped key of x", "sk_live_" + "x".repeat(24)],
    ["a Google-shaped key of x", "AIzaSy" + "x".repeat(33)],
    ["a bearer value of lowercase words", "expect(h).toBe('Bearer expired-access-token')"],
    ["a bearer value of words and an underscore", "Authorization: Bearer con_your_api_key_here"],
    ["a bearer value that is an upper-case constant", "headers.set('x', 'Bearer SECRET_SENTINEL_HEADER_TOKEN')"],
    ["a bearer value of words ending in a number", "Bearer synthetic-wire-token-1"],
  ])("does not flag %s", (_label, text) => {
    expect(scanText("test/a.test.ts", text)).toEqual([]);
  });

  it.each([
    ["a bearer value with digits and mixed case", "Bearer " + "a1B2".repeat(8)],
    ["a bearer value of lowercase letters with no separator", "Bearer " + "abcdefghij".repeat(3)],
    ["a bearer value of words and a long number", "Bearer synthetic-key-" + "123456"],
    ["a mixed-case words value", "Bearer Synthetic-Token-" + "Value-Here"],
    ["an upper-case constant after a provider-key shape", "xoxb-" + "AB".repeat(8)],
    ["a real-shaped key next to a placeholder", "a='ghp_" + "x".repeat(36) + "' b='ghp_" + "a1B2".repeat(9) + "'"],
  ])("still flags %s", (_label, text) => {
    expect(scanText("src/a.ts", text)).toHaveLength(1);
  });

  it("keeps the AWS documented example key flagged (the README demo depends on it)", () => {
    expect(scanText("a.ts", "AKIA" + "IOSFODNN7EXAMPLE")).toHaveLength(1);
  });

  it("compares only the matched text, so a placeholder elsewhere on the line does not hide a key", () => {
    const line = "Bearer expired-access-token and Bearer " + "a1B2".repeat(8);
    expect(scanText("a.ts", line)).toEqual([{ file: "a.ts", line: 1, kind: "bearer-token" }]);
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

  it.each([
    ["ACCESS_TOKEN_EXPIRE_MINUTES", "60"],
    ["KEY_PROVIDER_TYPE", "local"],
    ["GITLAB_ACCESS_TOKEN_TYPE", "personal"],
    ["FACTORY_CREDENTIAL_ENCRYPTION_KEY_ID", "a1B2c3D4e5F6"],
    ["PRIVATE_KEY_PATH", "/etc/ssl/a1B2c3D4e5F6.pem"],
    ["SESSION_SECRET_FILE", "a1B2c3D4e5F6"],
  ])("does not read %s as a secret: its last word says it describes one", (name, text) => {
    expect(scanText(".env", name + "=" + text)).toEqual([]);
    expect(isPlaceholder(name, text)).toBe(true);
  });

  it.each([
    ["ADD_YOURS_HERE"],
    ["insert-key-here"],
    ["enter_token"],
    ["phc_xxxxxxxxxxxxxxxxxxxx"],
    ["ak-..."],
    ["********"],
    ["secret"],
    ["Password"],
    ["null"],
  ])("treats the value %s as a placeholder", (text) => {
    expect(isPlaceholder("API_KEY", text)).toBe(true);
  });

  it("still flags a weak but real-looking committed secret", () => {
    expect(isPlaceholder("NEXTAUTH_SECRET", "supersecret")).toBe(false);
    expect(isPlaceholder("API_KEY_VALUE", "a1B2c3D4e5F6")).toBe(false);
  });

  it("recognises placeholders", () => {
    expect(isPlaceholder("API_KEY", "  ")).toBe(true);
    expect(isPlaceholder("API_KEY", "xxxxxxxx")).toBe(true);
    expect(isPlaceholder("API_KEY", "real0value")).toBe(false);
  });
});

describe("scanSecrets", () => {
  const secretLine = (): string => `const key = "${fakeSecrets.anthropic()}";\n`;

  it("scans git-tracked files and untracked files that are not gitignored by default", () => {
    const root = makeProject({ "tracked.ts": secretLine(), "clean.ts": "export const a = 1;\n" });
    trackAll(root);
    writeFileSync(path.join(root, "untracked.ts"), secretLine());
    const result = scanSecrets(root);
    expect(result.findings.map((finding) => finding.file).sort()).toEqual(["tracked.ts", "untracked.ts"]);
    expect(result.filesScanned).toBe(3);
  });

  it("still excludes a gitignored untracked file such as .env", () => {
    const root = makeProject({
      "tracked.ts": "export const a = 1;\n",
      ".gitignore": ".env\n",
    });
    trackAll(root);
    writeFileSync(path.join(root, ".env"), `API_KEY=${fakeSecrets.anthropic()}\n`);
    writeFileSync(path.join(root, "local.ts"), secretLine());
    const result = scanSecrets(root);
    expect(result.findings.map((finding) => finding.file)).toEqual(["local.ts"]);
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
      incompleteFiles: [],
      complete: true,
    });
  });
});

describe("scanText: dotenv parsing reads lines exactly as the former assignment pattern did", () => {
  const former = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
  const pieces = [
    "A", "_", "1", "=", " ", "\t", "\n", "\r", "\u2028", "\u2029", "\u00a0", "\ufeff", "export", "API_KEY",
    "v1X", "'", '"', "#", "export ", "SECRET", "-", ".",
  ];

  function* lines(depth: number, prefix: string): Generator<string> {
    yield prefix;
    if (depth === 0) return;
    for (const piece of pieces) yield* lines(depth - 1, prefix + piece);
  }

  it("agrees with the pattern on every short combination of names, spaces, exports and line breaks", () => {
    let checked = 0;
    let flagged = 0;
    for (const line of lines(4, "")) {
      if (/\r?\n/.test(line)) continue;
      const match = former.exec(line);
      const expected = match !== null && !isPlaceholder(match[1] as string, match[2] as string);
      const actual = scanText(".env", line).some((finding) => finding.kind === "env-assignment");
      expect(actual, JSON.stringify(line)).toBe(expected);
      checked += 1;
      if (expected) flagged += 1;
    }
    expect(checked).toBeGreaterThan(10_000);
    expect(flagged).toBeGreaterThan(100);
  });

  it("stays linear on the hostile shapes CodeQL and fuzzing point at", () => {
    // Load-tolerant: each hostile input is timed against the same shape at a quarter of the size.
    // A linear scan takes about 4 times as long; a polynomial one about 16 times or more.
    const shapes: [string, (n: number) => string][] = [
      ["spaces before a carriage return", (n: number): string => "A=" + " ".repeat(n) + "x\r"],
      ["spaces then a newline", (n: number): string => "A=" + " ".repeat(n) + "\n"],
      ["export and spaces around =", (n: number): string => "export" + " ".repeat(n) + "=" + " ".repeat(n)],
      ["spaces before =", (n: number): string => "A" + " ".repeat(n) + "="],
      ["export and newlines", (n: number): string => "export" + "\n".repeat(n) + "A=x"],
      ["a long name and a line separator", (n: number): string => "_" + "_".repeat(n) + "=" + "\u2028"],
    ];
    const time = (text: string): number => {
      const started = performance.now();
      scanText(".env", text);
      return performance.now() - started;
    };
    for (const [label, make] of shapes) {
      const small = Math.min(...[0, 1, 2].map(() => time(make(100_000))));
      const large = Math.min(...[0, 1, 2].map(() => time(make(400_000))));
      expect(large, `${label}: ${large.toFixed(1)} ms vs ${small.toFixed(1)} ms`).toBeLessThan(Math.max(small, 5) * 8 + 50);
    }
  });
});

describe("scanText: bearer placeholder values with base64 padding", () => {
  it.each([["="], ["=="]])("ignores a lowercase placeholder bearer value padded with %s", (padding) => {
    expect(scanText("a.sh", `Authorization: Bearer synthetic-placeholder-token${padding}`)).toEqual([]);
  });

  it("still flags a random-looking bearer value with padding", () => {
    expect(scanText("a.sh", `Authorization: Bearer ${"a1B2".repeat(8)}==`)).toEqual([
      { file: "a.sh", line: 1, kind: "bearer-token" },
    ]);
  });

  it("trims a long run of trailing = in linear time", () => {
    const started = performance.now();
    scanText("a.sh", "Bearer " + "=".repeat(1_000_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
